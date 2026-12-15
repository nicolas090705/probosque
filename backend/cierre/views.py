from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from registro.models import Solicitud

from .documentos import documentos_de
from .models import (
    Certificado, Cierre, VerificacionFinal, aplicar_ajuste_rhf, expediente_de, fecha_limite_verificacion, guia_verificacion,
    informe_estadistico,
)
from .notificaciones import enviar_certificado
from .serializers import (
    CerrarSerializer, CertificadoSerializer, CierreSerializer, EnviarPadronSerializer, FirmarVerificacionSerializer,
    FormalizarCertificadoSerializer, SolicitudIdSerializer, VerificacionFinalSerializer,
)


def validar(objeto):
    """full_clean() = campos obligatorios + clean() del modelo. Un error de Django se vuelve un 400 de la API."""
    try:
        objeto.full_clean()
    except DjangoValidationError as error:
        raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))


def datos_de(serializer_class, request):
    datos = serializer_class(data=request.data)
    datos.is_valid(raise_exception=True)
    return datos.validated_data


class VerificacionFinalViewSet(viewsets.ViewSet):
    """HU-5.2-01 · Verificación técnica final (Delegación Regional).
      GET  /api/verificaciones-finales/                      → todas
      GET  /api/verificaciones-finales/guia/?solicitud=<id>  → qué falta para verificar y, en Restauración, los
                                                              compromisos, la superficie asignada y los plazos
      POST /api/verificaciones-finales/firmar/   → multipart {solicitud, fecha, compromisos (JSON), resultado,
                                                    observaciones, firmante, cargo, acta?, superficie_trabajada?}:
                                                    la registra y la firma (superficie_trabajada: solo Restauración)"""

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def guia(self, request):
        solicitud = get_object_or_404(Solicitud, pk=request.query_params.get('solicitud'))
        return Response(guia_verificacion(solicitud))

    @extend_schema(responses=VerificacionFinalSerializer(many=True))
    def list(self, request):
        verificaciones = VerificacionFinal.objects.select_related('solicitud')
        return Response(VerificacionFinalSerializer(verificaciones, many=True, context={'request': request}).data)

    @extend_schema(request={'multipart/form-data': FirmarVerificacionSerializer}, responses=VerificacionFinalSerializer)
    @action(detail=False, methods=['post'])
    def firmar(self, request):
        d = datos_de(FirmarVerificacionSerializer, request)
        solicitud = get_object_or_404(Solicitud, pk=d['solicitud'])
        # Si la anterior no cumplió, la nueva visita la reemplaza (clean() lo impide si ya cumplió)
        verificacion = VerificacionFinal.objects.filter(solicitud=solicitud).first() or VerificacionFinal(solicitud=solicitud)
        verificacion.fecha = d['fecha']
        verificacion.compromisos = d['compromisos']
        verificacion.resultado = d['resultado']
        verificacion.observaciones = d.get('observaciones', '').strip()
        verificacion.firmante = d['firmante'].strip()
        verificacion.cargo = d['cargo'].strip()
        verificacion.superficie_trabajada = d.get('superficie_trabajada')  # solo Restauración
        if d.get('acta'):
            verificacion.acta = d['acta']
        validar(verificacion)
        verificacion.firmar()
        with transaction.atomic():
            verificacion.save()
            nota = (f'La Delegación Regional firmó la verificación técnica final (visita del {verificacion.fecha:%d/%m/%Y}): '
                    f'{verificacion.resultado_texto.lower()}. Firma: {verificacion.firmante}, {verificacion.cargo}.')
            if verificacion.porcentaje is not None:
                # Restauración: el formato se entrega 10 días hábiles después de la fecha límite (RO RHF 10.1 t)
                limite = fecha_limite_verificacion(solicitud)
                if timezone.localdate() > limite:
                    nota += f' Se entregó fuera del plazo de la RO RHF 10.1 t (vencía el {limite:%d/%m/%Y}).'
                if not solicitud.reportes.filter(tipo='FINAL').exists():
                    nota += (' La persona beneficiaria no dio aviso de término: se verificó al vencer la fecha límite de '
                             'las actividades (RO RHF 10.1 n y t).')
            solicitud.anotar(nota, evento='VERIFICACION_FINAL')
            ajuste = aplicar_ajuste_rhf(verificacion)  # RO RHF 7.2: segunda ministración proporcional
            if ajuste:
                solicitud.anotar(ajuste, evento='MINISTRACION_AJUSTADA')
        return Response(VerificacionFinalSerializer(verificacion, context={'request': request}).data)


class CierreViewSet(viewsets.ViewSet):
    """HU-5.1-01 y HU-5.3-01 · Cierre del expediente, informe estadístico y Padrón Único (Instancia Ejecutora).
      GET  /api/cierres/                          → todos los cierres
      GET  /api/cierres/expediente/?solicitud=<id> → documentos del expediente comprobatorio y si están listos
      GET  /api/cierres/documentos/?solicitud=<id> → todos los archivos asociados (cierre/documentos.py)
      POST /api/cierres/cerrar/                    → {solicitud, resultado, observaciones}
      GET  /api/cierres/informe/                   → informe de cumplimiento por programa y ejercicio fiscal
      POST /api/cierres/padron/                    → {solicitudes: [id]} registra su envío al Padrón Único"""

    @extend_schema(responses=CierreSerializer(many=True))
    def list(self, request):
        return Response(CierreSerializer(Cierre.objects.select_related('solicitud'), many=True).data)

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def expediente(self, request):
        solicitud = get_object_or_404(Solicitud, pk=request.query_params.get('solicitud'))
        return Response(expediente_de(solicitud))

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def documentos(self, request):
        """GET /api/cierres/documentos/?solicitud=<id> → todos los archivos de la persona, de la solicitud al cierre."""
        solicitud = get_object_or_404(Solicitud, pk=request.query_params.get('solicitud'))
        return Response(documentos_de(solicitud, request.build_absolute_uri))

    @extend_schema(request=CerrarSerializer, responses=CierreSerializer)
    @action(detail=False, methods=['post'])
    def cerrar(self, request):
        d = datos_de(CerrarSerializer, request)
        solicitud = get_object_or_404(Solicitud, pk=d['solicitud'])
        if Cierre.objects.filter(solicitud=solicitud).exists():
            raise ValidationError({'non_field_errors': ['El expediente ya está cerrado.']})
        cierre = Cierre(solicitud=solicitud, resultado=d['resultado'], observaciones=d.get('observaciones', '').strip())
        validar(cierre)
        with transaction.atomic():
            cierre.save()
            solicitud.anotar(
                f'La Instancia Ejecutora cerró el expediente: {cierre.get_resultado_display().lower()}.'
                + (f' {cierre.observaciones}' if cierre.observaciones else ''),
                evento='EXPEDIENTE_CERRADO',
            )
        return Response(CierreSerializer(cierre).data)

    @extend_schema(responses=None)
    @action(detail=False, methods=['get'])
    def informe(self, request):
        return Response(informe_estadistico())

    @extend_schema(request=EnviarPadronSerializer, responses=CierreSerializer(many=True))
    @action(detail=False, methods=['post'])
    def padron(self, request):
        ids = datos_de(EnviarPadronSerializer, request)['solicitudes']
        cierres = list(Cierre.objects.filter(solicitud_id__in=ids).select_related('solicitud'))
        malos = [c.solicitud.folio for c in cierres if c.resultado != Cierre.Resultado.CONCLUIDO]
        if len(cierres) != len(set(ids)) or malos:
            raise ValidationError({'solicitudes': ['Solo se envían al Padrón Único los expedientes concluidos satisfactoriamente.']})
        hoy = timezone.localdate()
        with transaction.atomic():
            for cierre in cierres:
                if cierre.padron_enviado_el is None:
                    cierre.padron_enviado_el = hoy
                    cierre.save(update_fields=['padron_enviado_el'])
                    cierre.solicitud.anotar('Los datos finales se enviaron al Padrón Único del Gobierno del Estado de México.',
                                            evento='PADRON_ENVIADO')
        return Response(CierreSerializer(cierres, many=True).data)


class CertificadoViewSet(viewsets.ViewSet):
    """HU-5.4-01 y HU-5.5-01 · Certificado de graduación (Instancia Ejecutora).
      GET  /api/certificados/             → todos
      POST /api/certificados/generar/     → {solicitud}: le asigna número (el PDF lo arma la plantilla del frontend)
      POST /api/certificados/formalizar/  → multipart {solicitud, firmantes, firmado_el, archivo_firmado}
      POST /api/certificados/enviar/      → {solicitud}: manda el PDF firmado al correo de la persona"""

    def _respuesta(self, certificado, request):
        return Response(CertificadoSerializer(certificado, context={'request': request}).data)

    @extend_schema(responses=CertificadoSerializer(many=True))
    def list(self, request):
        certificados = Certificado.objects.select_related('solicitud')
        return Response(CertificadoSerializer(certificados, many=True, context={'request': request}).data)

    @extend_schema(request=SolicitudIdSerializer, responses=CertificadoSerializer)
    @action(detail=False, methods=['post'])
    def generar(self, request):
        solicitud = get_object_or_404(Solicitud, pk=datos_de(SolicitudIdSerializer, request)['solicitud'])
        existente = Certificado.objects.filter(solicitud=solicitud).first()
        if existente:
            return self._respuesta(existente, request)  # volver a generarlo solo vuelve a descargar el mismo
        certificado = Certificado(solicitud=solicitud)
        validar(certificado)
        with transaction.atomic():
            certificado.save()
            solicitud.anotar(f'Se generó el certificado de graduación {certificado.numero}.', evento='CERTIFICADO_GENERADO')
        return self._respuesta(certificado, request)

    @extend_schema(request={'multipart/form-data': FormalizarCertificadoSerializer}, responses=CertificadoSerializer)
    @action(detail=False, methods=['post'])
    def formalizar(self, request):
        d = datos_de(FormalizarCertificadoSerializer, request)
        certificado = get_object_or_404(Certificado, solicitud_id=d['solicitud'])
        certificado.firmantes = d['firmantes'].strip()
        certificado.firmado_el = d['firmado_el']
        if d.get('archivo_firmado'):
            certificado.archivo_firmado = d['archivo_firmado']
        validar(certificado)
        with transaction.atomic():
            certificado.save()
            certificado.solicitud.anotar(
                f'Se formalizó el certificado {certificado.numero} (firmado el {certificado.firmado_el:%d/%m/%Y}).',
                evento='CERTIFICADO_FORMALIZADO',
            )
        return self._respuesta(certificado, request)

    @extend_schema(request=SolicitudIdSerializer, responses=CertificadoSerializer)
    @action(detail=False, methods=['post'])
    def enviar(self, request):
        certificado = get_object_or_404(Certificado, solicitud_id=datos_de(SolicitudIdSerializer, request)['solicitud'])
        if not certificado.formalizado:
            raise ValidationError({'non_field_errors': ['Primero formaliza el certificado: firmas, fecha y PDF firmado.']})
        if certificado.enviado_el:
            raise ValidationError({'non_field_errors': [f'El certificado ya se entregó el {certificado.enviado_el:%d/%m/%Y}.']})
        if not enviar_certificado(certificado):
            raise ValidationError({'non_field_errors': ['No se pudo enviar el correo. Revisa la configuración del correo e inténtalo de nuevo.']})
        with transaction.atomic():
            certificado.enviado_el = timezone.localdate()
            certificado.save(update_fields=['enviado_el'])
            certificado.solicitud.anotar(
                f'Se entregó el certificado {certificado.numero} al correo {certificado.solicitud.correo}.',
                evento='CERTIFICADO_ENTREGADO',
            )
        return self._respuesta(certificado, request)
