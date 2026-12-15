from django.core.exceptions import ObjectDoesNotExist, ValidationError as DjangoValidationError
from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import (
    ExistenciaPlanta, Inspeccion, Reporte, SoporteReporte, ValePlanta, formalizacion_de, tipos_de_reporte,
)
from .serializers import (
    EntregaPlantaSerializer, EnviarReporteSerializer, ExistenciaPlantaSerializer, InspeccionSerializer,
    MovimientoPlantaSerializer, ReporteSerializer, ValePlantaSerializer,
)


def validar(objeto):
    """full_clean() = campos obligatorios + clean() del modelo. Un error de Django se vuelve un 400 de la API."""
    try:
        objeto.full_clean()
    except DjangoValidationError as error:
        raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))


class ReporteViewSet(viewsets.GenericViewSet, mixins.ListModelMixin):
    """HU-3.1-01 · Reportes de cumplimiento.
      GET  /api/reportes/?solicitud=<id>  → bitácora de reportes de una solicitud (la consulta el área técnica)
      GET  /api/reportes/mios/            → {firmado_el, fecha_limite_obligaciones, reportes} de la persona
                                            beneficiaria (con su token)
      POST /api/reportes/mios/            → multipart {tipo, periodo, actividades, archivo, soportes...}"""

    queryset = Reporte.objects.select_related('solicitud').prefetch_related('soportes')
    serializer_class = ReporteSerializer
    filterset_fields = ['solicitud', 'tipo']

    @extend_schema(methods=['GET'], request=None, responses=None)
    @extend_schema(methods=['POST'], request={'multipart/form-data': EnviarReporteSerializer}, responses=ReporteSerializer)
    @action(detail=False, methods=['get', 'post'], permission_classes=[IsAuthenticated])
    def mios(self, request):
        try:
            solicitud = request.user.beneficiario  # como en /api/cuentas-bancarias/mia/
        except ObjectDoesNotExist:
            raise PermissionDenied('Esta cuenta no está ligada a una solicitud aprobada.')
        if request.method == 'GET':
            # Con las fechas del contrato, React sabe qué meses puede reportar (de la firma a la fecha límite)
            formalizacion = formalizacion_de(solicitud)
            return Response({
                'firmado_el': formalizacion and formalizacion.firmado_el,
                'fecha_limite_obligaciones': formalizacion and formalizacion.fecha_limite_obligaciones,
                'tipos': tipos_de_reporte(solicitud),  # MFS: entregable e informe final; los demás: periódico y final
                'reportes': self.get_serializer(self.get_queryset().filter(solicitud=solicitud), many=True).data,
            })

        datos = EnviarReporteSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        reporte = Reporte(
            solicitud=solicitud, tipo=d['tipo'], periodo=d.get('periodo', '').strip(),
            actividades=d['actividades'].strip(), archivo=d['archivo'],
        )
        validar(reporte)
        soportes = [SoporteReporte(archivo=archivo) for archivo in d.get('soportes', [])]
        for soporte in soportes:
            try:
                soporte.clean()
            except DjangoValidationError:
                raise ValidationError({'soportes': [f'{soporte.archivo.name}: los soportes deben ser PDF, JPG o PNG.']})

        with transaction.atomic():  # el reporte, sus soportes y la nota del historial se guardan juntos
            reporte.save()
            for soporte in soportes:
                soporte.reporte = reporte
                soporte.save()
            cual = (f'su reporte del periodo {reporte.periodo}' if reporte.tipo == Reporte.Tipo.PERIODICO
                    else f'su {reporte.get_tipo_display().lower()}')
            solicitud.anotar(f'La persona beneficiaria envió {cual} con {len(soportes)} soporte(s).', evento='REPORTE_ENVIADO')
        return Response(self.get_serializer(reporte).data)


class InspeccionViewSet(viewsets.ModelViewSet):
    """HU-3.2-01 · Evaluaciones de campo o de gabinete del área técnica.
      GET  /api/inspecciones/?solicitud=<id>
      POST /api/inspecciones/  multipart {solicitud, reporte, modalidad, obligacion, fecha, resultado, observaciones, formato}
    reporte: el mes (o entregable) que se evalúa; en la evaluación final no se manda, es el informe final."""

    queryset = Inspeccion.objects.select_related('solicitud')
    serializer_class = InspeccionSerializer
    filterset_fields = ['solicitud', 'obligacion', 'resultado']
    http_method_names = ['get', 'post', 'head', 'options']  # una evaluación registrada no se edita

    def perform_create(self, serializer):
        with transaction.atomic():
            inspeccion = serializer.save()
            inspeccion.solicitud.anotar(
                f'El área técnica registró una evaluación {inspeccion.get_modalidad_display().lower()} de las '
                f'{inspeccion.get_obligacion_display().lower()}'
                + (f' ({inspeccion.reporte.texto})' if inspeccion.reporte_id else '')
                + f' el {inspeccion.fecha:%d/%m/%Y}: '
                f'{inspeccion.get_resultado_display().lower()}.'
                + (f' Observaciones: {inspeccion.observaciones.strip()}' if inspeccion.observaciones.strip() else '')
                + self.fuera_de_plazo(inspeccion),
                evento='INSPECCION_REGISTRADA',
            )
            if inspeccion.es_verificacion_ps:
                # La segunda ministración queda desde ahora con lo que corresponde: así el oficio y la solicitud de
                # cheque salen con el monto correcto. Import aquí adentro porque finanzas importa seguimiento.
                from finanzas.models import ajustar_segunda_ps
                segunda = inspeccion.solicitud.ministraciones.filter(numero__gt=1, estado='PROGRAMADA').last()
                texto = ajustar_segunda_ps(segunda) if segunda else ''
                if texto:
                    inspeccion.solicitud.anotar(f'Segunda ministración:{texto}', evento='MINISTRACION_AJUSTADA')

    @staticmethod
    def fuera_de_plazo(inspeccion):
        limite = inspeccion.limite_envio_ps()
        if limite is None or inspeccion.fecha <= limite:
            return ''
        return (f' La verificación se hizo después del plazo de 30 días hábiles posteriores al último día hábil de '
                f'septiembre (venció el {limite:%d/%m/%Y}; RO PS 7.2, criterio general 6).')


class ExistenciaPlantaViewSet(viewsets.ModelViewSet):
    """Plantaciones · Inventario de planta por vivero y especie (necesidad 37).
      GET  /api/existencias-planta/
      POST /api/existencias-planta/   {vivero, especie, cantidad}: entrada (+) o merma (-); si ya existe, se suma"""

    queryset = ExistenciaPlanta.objects.all()
    serializer_class = ExistenciaPlantaSerializer
    http_method_names = ['get', 'post', 'head', 'options']

    @extend_schema(request=MovimientoPlantaSerializer, responses=ExistenciaPlantaSerializer)
    def create(self, request):
        datos = MovimientoPlantaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        with transaction.atomic():
            existencia = (ExistenciaPlanta.objects.select_for_update()
                          .filter(vivero__iexact=d['vivero'], especie__iexact=d['especie']).first()
                          or ExistenciaPlanta(vivero=d['vivero'], especie=d['especie'], cantidad=0))
            comprometida = existencia.comprometida() if existencia.pk else 0
            if existencia.cantidad + d['cantidad'] < comprometida:
                raise ValidationError({'cantidad': [
                    f'No se pueden restar tantas piezas: hay {existencia.cantidad:,} y {comprometida:,} ya están en vales.']})
            existencia.cantidad += d['cantidad']
            existencia.save()
        return Response(self.get_serializer(existencia).data, status=201)


class ValePlantaViewSet(viewsets.ModelViewSet):
    """HU-3.3-01 · Vale de salida y entrega de planta.
      GET  /api/vales-planta/?solicitud=<id>
      POST /api/vales-planta/                  multipart {solicitud, vivero, especies, cantidad, carta_compromiso?}
                                               en Plantaciones, {existencia} en lugar de vivero y especies
      POST /api/vales-planta/<id>/entregar/    multipart {entregado_el, carta_compromiso?}"""

    queryset = ValePlanta.objects.select_related('solicitud__convocatoria__programa')
    serializer_class = ValePlantaSerializer
    filterset_fields = ['solicitud']
    http_method_names = ['get', 'post', 'head', 'options']

    def perform_create(self, serializer):
        with transaction.atomic():
            existencia = serializer.validated_data.get('existencia')
            if existencia is not None:
                # Se aparta la fila: dos vales a la vez no pueden tomar la misma planta
                actual = ExistenciaPlanta.objects.select_for_update().get(pk=existencia.pk)
                if serializer.validated_data['cantidad'] > actual.disponible:
                    raise ValidationError({'cantidad': [f'Solo quedan {actual.disponible:,} piezas disponibles.']})
            vale = serializer.save()
            vale.solicitud.anotar(
                f'Se emitió el vale de salida de planta {vale.numero} ({vale.cantidad} plantas, {vale.vivero}). '
                f'Recoger a más tardar el {vale.fecha_limite:%d/%m/%Y}.',
                evento='VALE_PLANTA_EMITIDO',
            )

    @extend_schema(request={'multipart/form-data': EntregaPlantaSerializer}, responses=ValePlantaSerializer)
    @action(detail=True, methods=['post'])
    def entregar(self, request, pk=None):
        vale = self.get_object()
        if vale.entregado_el:
            raise ValidationError({'non_field_errors': [f'El vale {vale.numero} ya se entregó el {vale.entregado_el:%d/%m/%Y}.']})
        datos = EntregaPlantaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        vale.entregado_el = datos.validated_data['entregado_el']
        if datos.validated_data.get('carta_compromiso'):
            vale.carta_compromiso = datos.validated_data['carta_compromiso']
        validar(vale)
        with transaction.atomic():
            vale.save()
            vale.solicitud.anotar(
                f'Se entregó la planta del vale {vale.numero} el {vale.entregado_el:%d/%m/%Y}.',
                evento='PLANTA_ENTREGADA',
            )
        return Response(self.get_serializer(vale).data)
