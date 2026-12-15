from django.core.exceptions import ObjectDoesNotExist, ValidationError as DjangoValidationError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from registro.models import Solicitud

from .models import (
    Ministracion, Reintegro, Sancion, SoporteMinistracion, SoporteReintegro, ajustar_segunda_ps, asignar_esquema, esquemas_de,
)
from .notificaciones import avisar_pago_disponible, avisar_pago_realizado, avisar_reintegro
from .serializers import (
    AsignarEsquemaSerializer, ConfirmarPagoSerializer, DevolucionSerializer, LevantarSancionSerializer, MinistracionSerializer, RegistrarPagoSerializer,
    RegistrarReintegroSerializer, ReintegroSerializer, ResolverExclusionSerializer, SancionSerializer,
    SolicitarExclusionSerializer, SubirSoporteSerializer,
)


def validar(objeto):
    """full_clean() = campos obligatorios + clean() del modelo. Un error de Django se vuelve un 400 de la API."""
    try:
        objeto.full_clean()
    except DjangoValidationError as error:
        raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))


def error_400(mensaje):
    return ValidationError({'non_field_errors': [mensaje] if isinstance(mensaje, str) else mensaje})


class MinistracionViewSet(viewsets.ReadOnlyModelViewSet):
    """Módulo 4.1 · Ministraciones (cada acción la hace un rol distinto).
      GET  /api/ministraciones/?solicitud=&estado=         → consulta (todos los roles)
      GET  /api/ministraciones/esquemas/?solicitud=<id>    → HU-4.1-01 esquemas que permiten las RO
      POST /api/ministraciones/asignar/ {solicitud, esquema} → HU-4.1-01 el Comité asigna el esquema
      POST /api/ministraciones/<id>/soportes/ multipart     → HU-4.1-02 el Área Responsable del Programa adjunta un soporte
      POST /api/ministraciones/<id>/turnar/                 → HU-4.1-02 turna la solicitud de cheque a Finanzas
      POST /api/ministraciones/<id>/pagar/ multipart        → HU-4.1-03 Finanzas registra el cheque o depósito
      POST /api/ministraciones/<id>/notificar/              → HU-4.1-04 la Ventanilla avisa a la persona
      GET  /api/ministraciones/mias/  (con token)           → la persona beneficiaria consulta sus pagos
      POST /api/ministraciones/<id>/confirmar/ (con token)  → la persona dice si recibió el pago"""

    queryset = Ministracion.objects.select_related('solicitud__convocatoria__programa').prefetch_related('soportes')
    serializer_class = MinistracionSerializer
    filterset_fields = ['solicitud', 'estado']

    def respuesta(self, ministracion):
        ministracion.refresh_from_db()
        return Response(self.get_serializer(ministracion).data)

    # ---------- HU-4.1-01 ----------

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def esquemas(self, request):
        solicitud = get_object_or_404(Solicitud, pk=request.query_params.get('solicitud'))
        return Response([
            {'clave': e['clave'], 'nombre': e['nombre'], 'montos': [str(m) for m in e['montos']]}
            for e in esquemas_de(solicitud)
        ])

    @extend_schema(request=AsignarEsquemaSerializer, responses=MinistracionSerializer(many=True))
    @action(detail=False, methods=['post'])
    def asignar(self, request):
        datos = AsignarEsquemaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        solicitud = get_object_or_404(Solicitud, pk=datos.validated_data['solicitud'])
        try:
            with transaction.atomic():  # se borran las anteriores y se crean las nuevas, o nada
                ministraciones = asignar_esquema(solicitud, datos.validated_data['esquema'])
                montos = ', '.join(f'${m.monto:,.2f}' for m in ministraciones)
                solicitud.anotar(
                    f'El Comité asignó el esquema de pago "{ministraciones[0].esquema}": {montos}.',
                    evento='MINISTRACIONES_ASIGNADAS',
                )
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        return Response(self.get_serializer(ministraciones, many=True).data, status=status.HTTP_201_CREATED)

    # ---------- HU-4.1-02 ----------

    @extend_schema(request={'multipart/form-data': SubirSoporteSerializer}, responses=MinistracionSerializer)
    @action(detail=True, methods=['post'])
    def soportes(self, request, pk=None):
        ministracion = self.get_object()
        datos = SubirSoporteSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        soporte = SoporteMinistracion(ministracion=ministracion, **datos.validated_data)
        validar(soporte)
        with transaction.atomic():
            soporte.save()
            if soporte.tipo == SoporteMinistracion.Tipo.OFICIO_DELEGACION:
                # La Delegación lo genera desde su pantalla "Oficios de pago"; el Área Responsable lo ve en sus soportes
                ministracion.solicitud.anotar(
                    f'La Delegación Regional Forestal {ministracion.solicitud.delegacion} emitió el oficio de solicitud '
                    f'de pago de la ministración {ministracion.numero} (${ministracion.monto:,.2f}).',
                    evento='OFICIO_PAGO_EMITIDO',
                )
        return self.respuesta(ministracion)

    @extend_schema(request=None, responses=MinistracionSerializer)
    @action(detail=True, methods=['post'])
    def turnar(self, request, pk=None):
        ministracion = self.get_object()
        motivos = ministracion.revisar_turno()
        if motivos:
            raise error_400(motivos)
        with transaction.atomic():
            ajuste = ajustar_segunda_ps(ministracion)  # Plantaciones: parte proporcional a lo ejecutado (RO PS 7.2)
            ministracion.estado = Ministracion.Estado.EN_TRAMITE
            ministracion.turnada_el = timezone.localdate()
            ministracion.save(update_fields=['estado', 'turnada_el'])
            ministracion.solicitud.anotar(
                f'El Área Responsable del Programa integró los soportes de la solicitud de cheque de la ministración '
                f'{ministracion.numero} (${ministracion.monto:,.2f}) y la turnó a la Dirección de Administración y Finanzas.'
                f'{ajuste}',
                evento='SOLICITUD_CHEQUE_TURNADA',
            )
        return self.respuesta(ministracion)

    # ---------- HU-4.1-03 ----------

    @extend_schema(request={'multipart/form-data': RegistrarPagoSerializer}, responses=MinistracionSerializer)
    @action(detail=True, methods=['post'])
    def pagar(self, request, pk=None):
        ministracion = self.get_object()
        if ministracion.estado != Ministracion.Estado.EN_TRAMITE:
            raise error_400('Solo se paga una ministración cuya solicitud de cheque ya se turnó a Finanzas.')
        datos = RegistrarPagoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        for campo, valor in datos.validated_data.items():
            setattr(ministracion, campo, valor)
        ministracion.estado = Ministracion.Estado.PAGADA
        validar(ministracion)
        with transaction.atomic():
            ministracion.save()
            ministracion.solicitud.anotar(
                f'Finanzas registró el pago de la ministración {ministracion.numero}: '
                f'{ministracion.get_forma_pago_display().lower()} por ${ministracion.importe:,.2f} '
                f'el {ministracion.pagada_el:%d/%m/%Y} (referencia {ministracion.referencia}).',
                evento='PAGO_REGISTRADO',
            )
        # Fuera del atomic: el correo sale solo si el pago ya quedó guardado, y si falla no lo deshace
        enviado = avisar_pago_realizado(ministracion)
        if enviado:
            ministracion.solicitud.anotar('Se avisó por correo a la persona beneficiaria que su pago se realizó.',
                                          evento='PAGO_AVISADO')
        respuesta = self.respuesta(ministracion).data
        respuesta['correo_enviado'] = enviado
        return Response(respuesta)

    # ---------- Beneficiario: sus pagos ----------

    @extend_schema(responses=MinistracionSerializer(many=True))
    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def mias(self, request):
        """GET /api/ministraciones/mias/ (con token): las ministraciones de la persona, con el comprobante del pago
        y los documentos de la solicitud de cheque. Igual que /api/reintegros/mios/."""
        try:
            solicitud = request.user.beneficiario
        except ObjectDoesNotExist:
            raise PermissionDenied('Esta cuenta no está ligada a una solicitud aprobada.')
        return Response(self.get_serializer(self.get_queryset().filter(solicitud=solicitud), many=True).data)

    @extend_schema(request=ConfirmarPagoSerializer, responses=MinistracionSerializer)
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def confirmar(self, request, pk=None):
        """POST /api/ministraciones/<id>/confirmar/ (con token): la persona beneficiaria dice si recibió el pago."""
        ministracion = self.get_object()
        if getattr(request.user, 'beneficiario', None) != ministracion.solicitud:
            raise PermissionDenied('Ese pago es de otra solicitud.')
        datos = ConfirmarPagoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                ministracion.confirmar_recepcion(datos.validated_data['recibida'], datos.validated_data.get('nota', ''))
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        return self.respuesta(ministracion)

    # ---------- HU-4.1-04 ----------

    @extend_schema(request=None, responses=MinistracionSerializer)
    @action(detail=True, methods=['post'])
    def notificar(self, request, pk=None):
        ministracion = self.get_object()
        if ministracion.estado != Ministracion.Estado.PAGADA:
            raise error_400('Solo se notifican pagos ya registrados por Finanzas.')
        if not avisar_pago_disponible(ministracion):
            raise error_400('No se pudo enviar el correo. Intenta de nuevo o avisa por teléfono a la persona.')
        with transaction.atomic():
            ministracion.notificada_el = timezone.localdate()
            ministracion.save(update_fields=['notificada_el'])
            ministracion.solicitud.anotar(
                f'La Delegación Regional Forestal avisó a la persona que la ministración {ministracion.numero} '
                f'(${ministracion.importe:,.2f}) está disponible.',
                evento='PAGO_NOTIFICADO',
            )
        return self.respuesta(ministracion)


class ReintegroViewSet(viewsets.GenericViewSet, mixins.ListModelMixin):
    """Módulo 4.2 · Reintegros.
      GET  /api/reintegros/?solicitud=<id>   → HU-4.2-01 consulta de la Unidad Jurídica
      POST /api/reintegros/  multipart        → HU-4.2-01 registra el reintegro y notifica a la persona
      GET  /api/reintegros/mios/              → HU-4.2-02 la persona beneficiaria consulta (con su token)"""

    queryset = Reintegro.objects.select_related('solicitud').prefetch_related('soportes')
    serializer_class = ReintegroSerializer
    filterset_fields = ['solicitud', 'bloqueo']

    @extend_schema(request={'multipart/form-data': RegistrarReintegroSerializer}, responses=ReintegroSerializer)
    def create(self, request):
        datos = RegistrarReintegroSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = dict(datos.validated_data)
        soportes = [SoporteReintegro(archivo=archivo) for archivo in d.pop('soportes', [])]
        solicitud = get_object_or_404(Solicitud, pk=d.pop('solicitud'))
        reintegro = Reintegro(solicitud=solicitud, **d)
        reintegro.motivo = reintegro.motivo.strip()
        reintegro.clabe = reintegro.clabe.strip()
        if reintegro.causa == Reintegro.Causa.PLANTA_SIN_PLANTAR:
            reintegro.importe = reintegro.importe_por_planta()
        validar(reintegro)
        if not soportes:
            raise ValidationError({'soportes': ['Adjunta al menos un soporte (por ejemplo, el acuerdo del Comité).']})
        for soporte in soportes:
            try:
                soporte.clean()
            except DjangoValidationError:
                raise ValidationError({'soportes': [f'{soporte.archivo.name}: los soportes deben ser PDF, JPG o PNG.']})

        with transaction.atomic():
            reintegro.save()
            for soporte in soportes:
                soporte.reintegro = reintegro
                soporte.save()
            solicitud.anotar(
                f'La Unidad Jurídica requirió el reintegro de ${reintegro.importe:,.2f} '
                f'({reintegro.get_causa_display().lower()}).'
                + (' Se registró el bloqueo para nuevas postulaciones.' if reintegro.bloqueo else ''),
                evento='REINTEGRO_NOTIFICADO',
            )
        respuesta = self.get_serializer(reintegro).data
        respuesta['correo_enviado'] = avisar_reintegro(reintegro)
        return Response(respuesta, status=status.HTTP_201_CREATED)

    def _paso(self, request, serializer, accion):
        """Un paso de la devolución o de la salida del Listado de Incumplidas: valida, ejecuta y regresa el reintegro."""
        reintegro = self.get_object()
        datos = serializer(data=request.data)
        datos.is_valid(raise_exception=True)
        try:
            accion(reintegro, datos.validated_data)
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        return Response(self.get_serializer(reintegro).data)

    @extend_schema(request={'multipart/form-data': DevolucionSerializer}, responses=ReintegroSerializer)
    @action(detail=True, methods=['post'])
    def devolucion(self, request, pk=None):
        """HU-4.2-01 · Registra que la persona ya devolvió el dinero (fecha y comprobante del depósito)."""
        return self._paso(request, DevolucionSerializer,
                          lambda r, d: r.registrar_devolucion(d['devuelto_el'], d['comprobante']))

    @extend_schema(request={'multipart/form-data': SolicitarExclusionSerializer}, responses=ReintegroSerializer)
    @action(detail=True, methods=['post'], url_path='solicitar-exclusion')
    def solicitar_exclusion(self, request, pk=None):
        """RO PS 8.1.9 · La persona pide salir del Listado de Personas Beneficiarias Incumplidas (escrito libre)."""
        return self._paso(request, SolicitarExclusionSerializer, lambda r, d: r.solicitar_exclusion(d['escrito']))

    @extend_schema(request={'multipart/form-data': ResolverExclusionSerializer}, responses=ReintegroSerializer)
    @action(detail=True, methods=['post'], url_path='resolver-exclusion')
    def resolver_exclusion(self, request, pk=None):
        """RO PS 8.1.9 · El Comité aprueba o niega la salida, con su acuerdo en PDF."""
        return self._paso(request, ResolverExclusionSerializer,
                          lambda r, d: r.resolver_exclusion(d['aprobada'], d['acuerdo']))

    @extend_schema(responses=ReintegroSerializer(many=True))
    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated])
    def mios(self, request):
        try:
            solicitud = request.user.beneficiario  # como en /api/reportes/mios/
        except ObjectDoesNotExist:
            raise PermissionDenied('Esta cuenta no está ligada a una solicitud aprobada.')
        return Response(self.get_serializer(self.get_queryset().filter(solicitud=solicitud), many=True).data)


class SancionViewSet(viewsets.GenericViewSet, mixins.ListModelMixin):
    """N9 · RO MFS 8.1.9 · El Comité suspende o da de baja a una persona beneficiaria.
      GET  /api/sanciones/?solicitud=<id>   → sanciones registradas
      POST /api/sanciones/  multipart        → {solicitud, tipo, causa, motivo, determinacion (PDF), fecha, hasta}
      POST /api/sanciones/<id>/levantar/     → {nota}: suspensión subsanada o salida del Listado de Incumplidas"""

    queryset = Sancion.objects.select_related('solicitud')
    serializer_class = SancionSerializer
    filterset_fields = ['solicitud', 'tipo']

    @extend_schema(request={'multipart/form-data': SancionSerializer}, responses=SancionSerializer)
    def create(self, request):
        datos = SancionSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        sancion = Sancion(**datos.validated_data)
        sancion.motivo = sancion.motivo.strip()
        validar(sancion)
        solicitud = sancion.solicitud
        with transaction.atomic():
            sancion.save()
            if sancion.tipo == Sancion.Tipo.BAJA:
                nota = f'El Comité dio de baja a la persona del programa: {sancion.get_causa_display()}. {sancion.motivo}'
                if sancion.bloquea:
                    nota += ' Entra al Listado de Personas Beneficiarias Incumplidas.'
                solicitud.cambiar_estado(Solicitud.Estado.BAJA, nota)
            else:
                solicitud.anotar(
                    f'El Comité suspendió temporalmente el apoyo: {sancion.get_causa_display()}. {sancion.motivo} '
                    f'Plazo para subsanar: {sancion.hasta:%d/%m/%Y}.', evento='APOYO_SUSPENDIDO')
        return Response(self.get_serializer(sancion).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=LevantarSancionSerializer, responses=SancionSerializer)
    @action(detail=True, methods=['post'])
    def levantar(self, request, pk=None):
        sancion = self.get_object()
        datos = LevantarSancionSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        if not sancion.vigente:
            raise ValidationError({'non_field_errors': ['Ya se había levantado.']})
        if sancion.tipo == Sancion.Tipo.BAJA and sancion.causa in Sancion.SIN_BLOQUEO:
            raise ValidationError({'non_field_errors': ['Esta baja no metió a la persona al Listado de Incumplidas.']})
        with transaction.atomic():
            sancion.levantada_el = timezone.localdate()
            sancion.nota_levantamiento = datos.validated_data['nota'].strip()
            sancion.save(update_fields=['levantada_el', 'nota_levantamiento'])
            if sancion.tipo == Sancion.Tipo.SUSPENSION:
                texto = f'El Comité levantó la suspensión: {sancion.nota_levantamiento}'
            else:
                texto = (f'La persona comprobó que cumplió y sale del Listado de Personas Beneficiarias Incumplidas: '
                         f'{sancion.nota_levantamiento}')
            sancion.solicitud.anotar(texto, evento='SANCION_LEVANTADA')
        return Response(self.get_serializer(sancion).data)
