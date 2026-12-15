import json
import logging
import re
from decimal import Decimal

from django.contrib.gis.gdal.error import GDALException
from django.contrib.gis.geos import GEOSException, GEOSGeometry
from django.core.exceptions import ObjectDoesNotExist, ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from registro.apoyos import SOBREVIVENCIA_MINIMA_PS
from registro.models import Convocatoria, Solicitud, folios_de_proyecto
from registro.serializers import SolicitudSerializer
from registro.views import aplicar_regla

from . import comite, criterios_mfs, criterios_ps, criterios_rhf, priorizacion
from .models import (
    Contrato, CuentaBancaria, DiagnosticoTecnico, Dictamen, FirmaContrato, Formalizacion, Listado, Priorizacion,
    Sustitucion, VisitaProgramada, criterios_de, dictamenes_requeridos, en_area_elegible, es_ps, es_rhf, fecha_envio_contrato, hectareas,
    hectareas_pedidas, motivo_ptrfi, motivo_sin_diagnostico, nombre_concepto, registrar_diagnostico,
    sobreposiciones_de, zonas_de,
)
from .notificaciones import avisar_alta_beneficiario, avisar_faltantes, avisar_no_factible, avisar_visita, compromisos_del_contrato, enviar_contrato
from .serializers import (
    AprobarListadoSerializer, BorradorListadoSerializer, FirmarActaSerializer, ContratoSerializer, CuentaBancariaSerializer,
    ContratoFirmadoSerializer, DiagnosticoTecnicoSerializer, FirmaContratoSerializer, FirmarContratoSerializer, RegistrarDiagnosticoSerializer,
    DatosBancariosSerializer, DictamenSerializer, FormalizacionSerializer, RegistrarFormalizacionSerializer,
    EnvioContratoSerializer, EvaluarPrioridadSerializer, FaltantesSerializer, GenerarContratoSerializer, ImportarListadoSerializer,
    ListadoSerializer, ReabrirListadoSerializer, SustitucionSerializer, ValidarContratoSerializer, VisitaProgramadaSerializer,
)

logger = logging.getLogger(__name__)


class ExpedienteViewSet(viewsets.GenericViewSet):
    """HU-2.1-01: la Delegación Regional coteja el expediente.
    No tiene lista propia: solo las dos acciones sobre una solicitud."""
    queryset = Solicitud.objects.select_related('convocatoria__programa').prefetch_related('documentos', 'dictamenes')
    serializer_class = SolicitudSerializer

    @extend_schema(request=None, responses=SolicitudSerializer)
    @action(detail=True, methods=['post'])
    def aceptar(self, request, pk=None):
        """POST /api/expedientes/<id>/aceptar/ · expediente completo: pasa a dictamen."""
        solicitud = self.get_object()
        return aplicar_regla(request, solicitud, solicitud.aceptar_expediente)

    @extend_schema(request=FaltantesSerializer, responses=SolicitudSerializer)
    @action(detail=True, methods=['post'])
    def rechazar(self, request, pk=None):
        """POST /api/expedientes/<id>/rechazar/ · con faltantes: el solicitante tiene plazo para subsanar."""
        datos = FaltantesSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        solicitud = self.get_object()
        faltantes = datos.validated_data['faltantes'].strip()
        respuesta = aplicar_regla(request, solicitud, solicitud.pedir_subsanacion, faltantes)
        # Si la ventanilla marcó documentos incorrectos, se avisa por correo (ya con el plazo calculado)
        if datos.validated_data['notificar']:
            respuesta.data['correo_enviado'] = avisar_faltantes(solicitud, faltantes)
        return respuesta

    @extend_schema(request=None, responses=SolicitudSerializer)
    @action(detail=True, methods=['post'])
    def desechar(self, request, pk=None):
        """POST /api/expedientes/<id>/desechar/ · venció la subsanación sin respuesta: pasa a no factible."""
        solicitud = self.get_object()
        return aplicar_regla(request, solicitud, solicitud.desechar_por_plazo_vencido)

    @extend_schema(request={'multipart/form-data': EnvioContratoSerializer}, responses=SolicitudSerializer)
    @action(detail=True, methods=['post'], url_path='enviar-contrato')
    def enviar_contrato(self, request, pk=None):
        """POST /api/expedientes/<id>/enviar-contrato/ · HU-2.7-01: el Comité manda el contrato de adhesión
        (PDF) al correo del beneficiario junto con la notificación de que ya forma parte del programa."""
        datos = EnvioContratoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        solicitud = self.get_object()
        # BENEFICIARIO solo se alcanza con ventanilla aceptada → dictamen favorable → listado definitivo
        if solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError({'non_field_errors': [
                'Solo se envía el contrato a personas beneficiarias: solicitudes aprobadas por el Comité en el listado definitivo.'
            ]})
        if datos.validated_data['folio_proyecto'] != solicitud.folio_proyecto:
            raise ValidationError({'folio_proyecto': [f'El folio de proyecto de esta solicitud es {solicitud.folio_proyecto}.']})
        ptrfi = motivo_ptrfi(solicitud)  # RO RHF 8.1.1.2: el contrato se elabora con el PTRFI actualizado
        if ptrfi:
            raise ValidationError({'non_field_errors': [ptrfi]})
        # HU-2.7-01: el Comité solo envía el contrato que la Unidad Jurídica estructuró y validó
        contrato = Contrato.objects.filter(solicitud=solicitud).first()
        if contrato is None or not contrato.validado_el:
            raise ValidationError({'non_field_errors': [
                'La Unidad Jurídica todavía no ' + ('genera' if contrato is None else 'valida')
                + ' el contrato de adhesión (pantalla "Contratos", HU-2.7-01). Se envía cuando esté validado.'
            ]})
        numero = datos.validated_data['numero']
        try:
            enviar_contrato(solicitud, datos.validated_data['contrato'], numero, datos.validated_data['folio_proyecto'],
                            compromisos_del_contrato(datos.validated_data.get('modelo')))
        except Exception:
            logger.exception('No se pudo enviar el contrato de %s', solicitud.folio)
            return Response(
                {'non_field_errors': ['No se pudo enviar el correo. Revisa la configuración del correo e inténtalo de nuevo.']},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        # Copia del PDF enviado: la persona lo lee y lo firma desde su cuenta. Si ya lo firmó, no se reemplaza.
        firma = FirmaContrato.objects.filter(solicitud=solicitud).first() or FirmaContrato(solicitud=solicitud)
        if firma.firmado_el is None:
            archivo = datos.validated_data['contrato']
            archivo.seek(0)  # el correo ya lo leyó hasta el final
            # El PDF ya trae el sello de firma electrónica del Comité (Contratos de adhesión → "Generar contrato firmado")
            firma.numero, firma.enviado_el = numero, timezone.now()
            firma.firmado_comite_el = firma.enviado_el
            firma.modelo = datos.validated_data.get('modelo')
            firma.contrato.save(f'{numero}.pdf', archivo, save=False)
            firma.save()
        solicitud.anotar(
            f'Contrato de adhesión {numero} firmado por el Comité y enviado a {solicitud.correo}. '
            f'La persona ya forma parte del programa (folio de proyecto {datos.validated_data["folio_proyecto"]}).',
            evento='CONTRATO_ENVIADO',
        )
        solicitud = Solicitud.objects.prefetch_related('documentos', 'dictamenes').get(pk=solicitud.pk)
        return Response(SolicitudSerializer(solicitud, context={'request': request}).data)


class DictamenViewSet(viewsets.ModelViewSet):
    """HU-2.3-01 y HU-2.4-01: el área técnica y la Unidad Jurídica emiten su dictamen (POST)
    y consultan los emitidos (GET)."""
    queryset = Dictamen.objects.select_related('solicitud')
    serializer_class = DictamenSerializer
    filterset_fields = ['solicitud', 'tipo', 'resultado']
    http_method_names = ['get', 'post', 'head', 'options']  # un dictamen emitido no se edita ni se borra

    def perform_create(self, serializer):
        dictamen = serializer.save()
        solicitud = dictamen.solicitud
        solicitud.refresh_from_db()
        if dictamen.resultado == Dictamen.Resultado.DESFAVORABLE and solicitud.estado == Solicitud.Estado.NO_FACTIBLE:
            # HU-2.6-01: quien no resulta factible también recibe su resultado, con el motivo
            enviado = avisar_no_factible(solicitud, dictamen.observaciones.strip())
            solicitud.anotar(
                'Se avisó por correo a la persona solicitante que su solicitud no resultó factible.' if enviado else
                'No se pudo enviar el correo del resultado no factible: la Delegación avisa por otro medio.',
                evento='NO_FACTIBLE_NOTIFICADO',
            )

    @extend_schema(
        parameters=[OpenApiParameter('solicitud', int, required=True, description='id de la solicitud')],
        responses=None,
    )
    @extend_schema(request=None, responses=None)
    @action(detail=False, methods=['post'], url_path='medir-area')
    def medir_area(self, request):
        """POST /api/dictamenes/medir-area/ {solicitud, area} · HU-2.3-01: el área técnica dibuja un área en el mapa
        (por ejemplo, la parte arbolada) y PostGIS calcula sus hectáreas en EPSG 6372, igual que la superficie del
        polígono. `area` es una geometría GeoJSON Polygon en coordenadas GPS. No guarda nada."""
        try:
            solicitud = Solicitud.objects.get(pk=request.data.get('solicitud'))
        except (Solicitud.DoesNotExist, ValueError, TypeError):
            raise ValidationError({'solicitud': ['No existe esa solicitud.']})
        try:
            area = GEOSGeometry(json.dumps(request.data.get('area')), srid=4326)
        except (GEOSException, GDALException, ValueError, TypeError):
            raise ValidationError({'area': ['Dibuja un área con al menos 3 puntos.']})
        if area.geom_type != 'Polygon' or area.num_coords < 4:  # el primer punto se repite al final: 3 puntos = 4
            raise ValidationError({'area': ['Dibuja un área con al menos 3 puntos.']})
        if not area.valid:
            raise ValidationError({'area': ['Las orillas del área se cruzan entre sí. Bórrala y dibújala sin cruzar líneas.']})
        dentro = None
        if solicitud.poligono:
            comun = area.intersection(solicitud.poligono)
            dentro = hectareas(comun) if not comun.empty else Decimal('0')
        return Response({'hectareas': hectareas(area), 'dentro_del_predio': dentro})

    @action(detail=False, methods=['get'], url_path='evaluacion-tecnica')
    def evaluacion_tecnica(self, request):
        """GET /api/dictamenes/evaluacion-tecnica/?solicitud=<id> · HU-2.3-01: lo que necesita la pantalla
        del dictamen técnico (RO MFS 8.1.1.3): tablas de criterios que aplican, superficie del polígono,
        sobreposiciones y sugerencias. No guarda nada."""
        try:
            solicitud = Solicitud.objects.select_related('convocatoria__programa').get(pk=request.query_params.get('solicitud'))
        except (Solicitud.DoesNotExist, ValueError, TypeError):
            raise ValidationError({'solicitud': ['No existe esa solicitud.']})
        if Dictamen.Tipo.TECNICO not in dictamenes_requeridos(solicitud):
            raise ValidationError({'solicitud': ['Este programa todavía no tiene dictamen técnico en el sistema.']})
        if es_rhf(solicitud):
            return Response(evaluacion_tecnica_rhf(solicitud))
        if es_ps(solicitud):
            return Response(evaluacion_tecnica_ps(solicitud))

        datos = solicitud.datos_programa or {}
        sobreposiciones = sobreposiciones_de(solicitud)
        sugeridos = criterios_mfs.sugerencias(datos)
        tabla_auto, numero_auto = criterios_mfs.CRITERIO_SOBREPOSICION
        tablas = []
        for clave in criterios_mfs.tablas_de(datos):
            criterios = []
            for numero, texto, si, no in criterios_mfs.TABLAS[clave]['criterios']:
                automatico = solicitud.poligono is not None and (clave, numero) == (tabla_auto, numero_auto)
                criterios.append({
                    'numero': numero, 'texto': texto, 'si': si, 'no': no,
                    'automatico': automatico,  # lo contesta PostGIS: la pantalla no deja cambiarlo
                    'valor': (not sobreposiciones) if automatico else None,
                    'sugerido': sugeridos.get(clave, {}).get(numero, False),
                })
            tablas.append({'clave': clave, 'titulo': criterios_mfs.TABLAS[clave]['titulo'], 'criterios': criterios})

        minima = criterios_mfs.superficie_minima(datos)
        return Response({
            'solicitud': solicitud.id,
            'superficie_total': hectareas(solicitud.poligono) if solicitud.poligono else None,
            'superficie_declarada': datos.get('superficiePredio'),
            'superficie_minima': minima,
            'pide_superficie_arbolada': criterios_mfs.pide_estudio_tecnico(datos),
            'sobreposiciones': sobreposiciones,
            'tablas': tablas,
        })


    @extend_schema(
        parameters=[OpenApiParameter('solicitud', int, required=True, description='id de la solicitud')],
        responses=None,
    )
    @action(detail=False, methods=['get'], url_path='evaluacion-juridica')
    def evaluacion_juridica(self, request):
        """GET /api/dictamenes/evaluacion-juridica/?solicitud=<id> · HU-2.4-01: lista de requisitos legales que
        contesta la Unidad Jurídica. Por ahora solo Restauración (RO RHF 8.1.1.2); los demás programas regresan
        tablas vacías y su dictamen jurídico sigue igual."""
        solicitud = _solicitud_de(request)
        criterios = criterios_de(solicitud)  # Restauración y Plantaciones (RO PS 8.1.1.2 y causales del 8.1.2)
        if criterios is None:
            return Response({'solicitud': solicitud.id, 'tablas': []})
        from finanzas.models import bloqueo_de
        bloqueo = bloqueo_de(solicitud.correo, solicitud.nombres, solicitud.primer_apellido, solicitud.segundo_apellido)
        automaticos = {getattr(criterios, 'CRITERIO_BLOQUEO', 'f'): bloqueo is None}
        return Response({
            'solicitud': solicitud.id,
            'bloqueo': bloqueo and f'Reintegro con bloqueo de la solicitud {bloqueo.solicitud.folio}',
            'tablas': [tabla_rhf('JURIDICA', list(hectareas_pedidas(solicitud)), automaticos, criterios=criterios)],
        })


def _solicitud_de(request):
    try:
        return Solicitud.objects.select_related('convocatoria__programa').get(pk=request.query_params.get('solicitud'))
    except (Solicitud.DoesNotExist, ValueError, TypeError):
        raise ValidationError({'solicitud': ['No existe esa solicitud.']})


def tabla_rhf(clave, conceptos, automaticos, sugeridos=None, criterios=criterios_rhf):
    """Una tabla de criterios de Restauración (o de Plantaciones, con criterios=criterios_ps) con la forma que usa
    la pantalla del dictamen (la misma de MFS).
    automaticos = {inciso: bool} ya contestados por el sistema o por la visita de campo."""
    sugeridos = sugeridos or {}
    filas = []
    for inciso, texto, quien, _ in criterios.criterios_que_aplican(clave, conceptos):
        automatico = inciso in automaticos and isinstance(automaticos[inciso], bool)
        filas.append({
            'numero': inciso, 'texto': texto, 'si': 0, 'no': 0,
            'automatico': automatico, 'valor': automaticos.get(inciso) if automatico else None,
            'sugerido': sugeridos.get(inciso, False),
            'origen': criterios.ORIGEN[quien],
        })
    return {'clave': clave, 'titulo': criterios.TABLAS[clave]['titulo'],
            'tipo': criterios.TABLAS[clave]['tipo'], 'criterios': filas}


def _poligono_vigente(solicitud):
    """El de la visita de campo si ya existe (es el definitivo); si no, el que se declaró al registrar."""
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    return (diagnostico.poligono if diagnostico and diagnostico.poligono else None) or solicitud.poligono


def evaluacion_tecnica_rhf(solicitud):
    """Lo que necesita la pantalla del dictamen técnico de Restauración: el diagnóstico de campo, la superficie
    medida, las sobreposiciones y las dos listas (selección y priorización) con lo automático ya contestado."""
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    datos = solicitud.datos_programa or {}
    if diagnostico is None:
        return {'solicitud': solicitud.id, 'programa': 'restauracion', 'diagnostico': None, 'tablas': [],
                'falta': 'La Delegación Regional todavía no registra el Diagnóstico Técnico de la visita de campo '
                         '(HU-2.2-01). Sin él no se puede emitir el dictamen técnico.'}
    conceptos = list(diagnostico.hectareas_por_concepto())
    automaticos = diagnostico.respuestas_automaticas()
    sobreposiciones = sobreposiciones_de(solicitud)
    automaticos['SELECCION']['s'] = not sobreposiciones
    automaticos.setdefault('PRIORIZACION', {})['i'] = en_area_elegible(diagnostico.poligono)  # capa SIG
    grupos = [g for g in (datos.get('gruposPrioritarios') or []) if g != 'Ninguno']
    sugeridos = {'PRIORIZACION': {'n': bool(grupos)}}
    return {
        'solicitud': solicitud.id,
        'programa': 'restauracion',
        'superficie_total': diagnostico.superficie_poligono,
        'superficie_declarada': datos.get('superficieTotal'),
        'superficie_minima': None,
        'pide_superficie_arbolada': False,
        'sobreposiciones': sobreposiciones,
        'zonas': zonas_de(diagnostico.poligono),  # HU-2.2-01: cruce con las capas (ANP, Bosque de Agua...)
        'diagnostico': DiagnosticoTecnicoSerializer(diagnostico).data,
        'apoyo': solicitud.apoyo,
        'tablas': [tabla_rhf(clave, conceptos, automaticos.get(clave, {}), sugeridos.get(clave))
                   for clave in criterios_rhf.TABLAS_TECNICAS],
    }


def evaluacion_tecnica_ps(solicitud):
    """Lo que necesita la pantalla del dictamen técnico de Plantaciones (RO PS 10.1 f): el diagnóstico de campo,
    la superficie medida, las sobreposiciones (informativas) y las dos listas con lo automático ya contestado."""
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    if diagnostico is None:
        raise ValidationError({'solicitud': [
            'La Delegación Regional todavía no registra el Diagnóstico Técnico de la visita de campo (HU-2.2-02). '
            'El dictamen técnico se emite con base en él.'
        ]})
    datos = solicitud.datos_programa or {}
    conceptos = list(diagnostico.hectareas_por_concepto())
    automaticos = diagnostico.respuestas_automaticas()
    grupos = [g for g in (datos.get('gruposPrioritarios') or []) if g != 'Ninguno']
    tabla_grupos, inciso_grupos = criterios_ps.CRITERIO_GRUPOS
    sugeridos = {tabla_grupos: {inciso_grupos: bool(grupos)}}
    return {
        'solicitud': solicitud.id,
        'programa': 'plantaciones',
        'superficie_total': diagnostico.superficie_poligono,
        'superficie_declarada': datos.get('superficie'),
        'superficie_minima': None,
        'pide_superficie_arbolada': False,
        'sobreposiciones': sobreposiciones_de(solicitud),
        'sobreposiciones_informativas': True,  # no bloquean: un mantenimiento coincide con la plantación anterior
        'zonas': zonas_de(diagnostico.poligono),
        'diagnostico': DiagnosticoTecnicoSerializer(diagnostico).data,
        'apoyo': solicitud.apoyo,
        'planta': solicitud.planta,
        'tablas': [tabla_rhf(clave, conceptos, automaticos.get(clave, {}), sugeridos.get(clave), criterios=criterios_ps)
                   for clave in criterios_ps.TABLAS_TECNICAS],
    }


class DiagnosticoViewSet(viewsets.ViewSet):
    """HU-2.2-01 · Visita técnica y evaluación espacial (Delegación Regional; Restauración y Plantaciones).
      GET  /api/diagnosticos/?solicitud=<id>           → diagnósticos registrados
      GET  /api/diagnosticos/guia/?solicitud=<id>      → lo que pidió y la lista de campo que le aplica
      POST /api/diagnosticos/registrar/  (multipart)   → crea o corrige el diagnóstico"""

    def list(self, request):
        diagnosticos = DiagnosticoTecnico.objects.select_related('solicitud').prefetch_related('superficies', 'evidencias')
        if request.query_params.get('solicitud'):
            diagnosticos = diagnosticos.filter(solicitud_id=request.query_params['solicitud'])
        return Response(DiagnosticoTecnicoSerializer(diagnosticos, many=True, context={'request': request}).data)

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def guia(self, request):
        solicitud = _solicitud_de(request)
        criterios = criterios_de(solicitud)
        if criterios is None:
            raise ValidationError({'solicitud': [
                'El Diagnóstico Técnico en el sistema es, por ahora, de Restauración y de Plantaciones Sustentables.']})
        from registro.apoyos import TARIFAS_RHF
        plantaciones = es_ps(solicitud)
        pedidas = hectareas_pedidas(solicitud)
        conceptos = list(pedidas)
        campo = criterios.de_campo()
        listas = []
        for clave in criterios.TABLAS_TECNICAS:
            tabla = tabla_rhf(clave, conceptos, {}, criterios=criterios)
            tabla['criterios'] = [c for c in tabla['criterios'] if c['numero'] in campo[clave]]
            listas.append(tabla)
        return Response({
            'solicitud': solicitud.id,
            'programa': solicitud.convocatoria.programa.clave,
            'bloqueo': motivo_sin_diagnostico(solicitud),
            # HU-2.2-01: capas que toca el predio (con su geometría para el mapa)
            'zonas': zonas_de(_poligono_vigente(solicitud), con_geometria=True),
            # En Plantaciones la planta no depende de la cobertura (sale de la tabla del 7.2): lleva_planta = False
            'conceptos': [{'concepto': c, 'nombre': nombre_concepto(c), 'pedidas': ha,
                           'lleva_planta': False if plantaciones else TARIFAS_RHF[c][3]}
                          for c, ha in pedidas.items()],
            'listas': listas,
            'plantas_por_hectarea': [] if plantaciones else [
                {'cobertura_hasta': tope, 'minimo': minimos, 'maximo': maximo}
                for tope, minimos, maximo in criterios_rhf.PLANTAS_POR_HECTAREA
            ],
            'sobrevivencia_minima': criterios_rhf.SOBREVIVENCIA_MINIMA,
            'sobrevivencia_minima_ps': SOBREVIVENCIA_MINIMA_PS,  # concepto II de Plantaciones (RO PS 7.2)
            # RO PS 7.2, criterio general 2: máximo de polígonos de la poligonal (None = sin límite)
            'maximo_poligonos': (criterios_ps.maximo_de_poligonos(sum(pedidas.values(), 0), solicitud.tipo_persona)
                                 if plantaciones and pedidas else None),
        })

    @extend_schema(responses=VisitaProgramadaSerializer(many=True))
    @action(detail=False, methods=['get'])
    def visitas(self, request):
        """Agenda de visitas de Plantaciones (necesidad 11)."""
        return Response(VisitaProgramadaSerializer(VisitaProgramada.objects.all(), many=True).data)

    @extend_schema(request=VisitaProgramadaSerializer, responses=VisitaProgramadaSerializer)
    @action(detail=False, methods=['post'])
    def programar(self, request):
        """Programa o reprograma la visita y avisa por correo a la persona solicitante."""
        datos = VisitaProgramadaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        visita = VisitaProgramada.objects.filter(solicitud=d['solicitud']).first()
        nueva = visita is None
        visita = visita or VisitaProgramada()
        for campo, valor in d.items():
            setattr(visita, campo, valor)
        visita.programada_el = timezone.localdate()
        try:
            visita.clean()
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        with transaction.atomic():
            visita.save()
            visita.solicitud.anotar(
                f'La Delegación Regional {"programó" if nueva else "reprogramó"} la visita técnica al predio para el '
                f'{visita.fecha:%d/%m/%Y} a las {visita.hora:%H:%M}. Punto de encuentro: {visita.lugar}.',
                evento='VISITA_PROGRAMADA',
            )
        respuesta = VisitaProgramadaSerializer(visita).data
        respuesta['correo_enviado'] = avisar_visita(visita)
        return Response(respuesta)

    @extend_schema(request={'multipart/form-data': RegistrarDiagnosticoSerializer}, responses=DiagnosticoTecnicoSerializer)
    @action(detail=False, methods=['post'])
    def registrar(self, request):
        datos = RegistrarDiagnosticoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = dict(datos.validated_data)
        try:
            solicitud = Solicitud.objects.select_related('convocatoria__programa').get(pk=d.pop('solicitud'))
        except Solicitud.DoesNotExist:
            raise ValidationError({'solicitud': ['No existe esa solicitud.']})
        superficies = d.pop('superficies')
        fotos = request.FILES.getlist('fotos')
        d.pop('fotos', None)
        archivo = d.pop('archivo_poligono', None)
        d.setdefault('sobrevivencia', None)
        d.setdefault('observaciones', '')
        d.setdefault('desviaciones', '')
        try:
            diagnostico = registrar_diagnostico(solicitud, d, superficies, fotos, archivo)
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        return Response(DiagnosticoTecnicoSerializer(diagnostico, context={'request': request}).data)


class ListadoViewSet(viewsets.ViewSet):
    """HU-2.5-01 · Listado de cada convocatoria, guardado en la base de datos.
      GET  /api/listados/           → los listados de todas las convocatorias
      POST /api/listados/guardar/   → techo y montos capturados (borrador)
      GET  /api/listados/comite/?programa=<clave> → integración del Comité y quórum (RO 9.4)
      POST /api/listados/aprobar/   → foto del listado definitivo y sesión del Comité; las aprobadas pasan a BENEFICIARIO
      POST /api/listados/reabrir/   → regresa el listado a borrador y las beneficiarias a JURIDICO_FAVORABLE
      POST /api/listados/importar/  → sube una sola vez un listado que estaba en el navegador
    Aprobar y reabrir son todo o nada (transaction.atomic): si una solicitud falla, nada cambia."""

    def _solicitudes(self, request, ids):
        solicitudes = Solicitud.objects.filter(pk__in=ids).prefetch_related('documentos', 'dictamenes').select_related('convocatoria__programa')
        return SolicitudSerializer(solicitudes, many=True, context={'request': request}).data

    @staticmethod
    def _convocatoria(pk):
        try:
            return Convocatoria.objects.get(pk=pk)
        except Convocatoria.DoesNotExist:
            raise ValidationError({'convocatoria': [f'No existe la convocatoria {pk}.']})

    @staticmethod
    def _guardar(listado):
        try:
            listado.full_clean()
        except DjangoValidationError as error:
            raise ValidationError(error.message_dict)
        listado.save()

    @extend_schema(responses=ListadoSerializer(many=True))
    def list(self, request):
        return Response(ListadoSerializer(Listado.objects.all(), many=True).data)

    @extend_schema(parameters=[OpenApiParameter('programa', str, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def comite(self, request):
        """Quiénes integran el Comité del programa y cuántos dan quórum: la pantalla arma la lista de asistencia."""
        try:
            return Response(comite.comite_de(request.query_params.get('programa', '')))
        except DjangoValidationError as error:
            raise ValidationError({'programa': error.messages})

    @extend_schema(request=BorradorListadoSerializer, responses=ListadoSerializer)
    @action(detail=False, methods=['post'])
    def guardar(self, request):
        datos = BorradorListadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        listado, _ = Listado.objects.get_or_create(convocatoria=self._convocatoria(datos.validated_data['convocatoria']))
        if listado.aprobado:
            raise ValidationError({'non_field_errors': ['El listado ya está aprobado: reábrelo para cambiarlo.']})
        if 'techo' in datos.validated_data:
            listado.techo = datos.validated_data['techo']
        if 'montos' in datos.validated_data:
            listado.montos = datos.validated_data['montos']
        self._guardar(listado)
        return Response(ListadoSerializer(listado).data)

    @extend_schema(request=AprobarListadoSerializer, responses=None)
    @action(detail=False, methods=['post'])
    def aprobar(self, request):
        """{convocatoria, techo, comprometido, disponible, filas, aprobadas: [{solicitud, folio_proyecto, monto}]}"""
        datos = AprobarListadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        convocatoria = self._convocatoria(d['convocatoria'])
        aprobadas = d['aprobadas']
        try:  # RO 9.4.2: sin sesión válida (quórum, convocatoria a tiempo) no hay listado definitivo
            sesion = comite.revisar_sesion(convocatoria.programa.clave, d['sesion'])
        except DjangoValidationError as error:
            raise ValidationError({'sesion': error.message_dict if hasattr(error, 'error_dict') else error.messages})
        if sum(a['monto'] for a in aprobadas) != d['comprometido']:
            raise ValidationError({'comprometido': ['No coincide con la suma de los montos aprobados.']})
        ids = [a['solicitud'] for a in aprobadas]
        encontradas = {s.pk: s for s in Solicitud.objects.filter(pk__in=ids, convocatoria=convocatoria)}
        faltan = [i for i in ids if i not in encontradas]
        if faltan:
            raise ValidationError({'aprobadas': [f'Las solicitudes {faltan} no son de la convocatoria {convocatoria.pk}.']})
        try:
            with transaction.atomic():
                listado, _ = Listado.objects.select_for_update().get_or_create(convocatoria=convocatoria)
                if listado.aprobado:
                    raise ValidationError({'non_field_errors': ['El listado ya estaba aprobado.']})
                # Folios de proyecto en el orden del listado (prioridad), siguiendo al más alto del programa y año
                folios = dict(zip(ids, folios_de_proyecto(convocatoria, len(ids))))
                filas = [{**f, 'folioProyecto': folios.get(f.get('id'), '')} for f in d['filas']]
                listado.techo, listado.comprometido, listado.disponible = d['techo'], d['comprometido'], d['disponible']
                listado.filas, listado.aprobado_el, listado.sesion = filas, timezone.localdate(), sesion
                # Levanta el acta la Secretaría Técnica (o la Presidencia, si en Guardabosques sesionó sin ella)
                presentes = [a['clave'] for a in sesion['asistentes']]
                comite.firmar_acta(sesion, [c for c in (comite.SECRETARIA, comite.PRESIDENCIA) if c in presentes][:1])
                self._guardar(listado)
                for a in aprobadas:
                    encontradas[a['solicitud']].aprobar_por_comite(folios[a['solicitud']], a['monto'])
        except DjangoValidationError as error:
            raise ValidationError({'non_field_errors': error.messages})
        except IntegrityError:
            # Otra convocatoria del mismo programa se aprobó en el mismo instante y tomó esos folios
            raise ValidationError({'non_field_errors': ['Otro listado del programa se aprobó al mismo tiempo. Vuelve a aprobar.']})
        # Los correos van después de guardar: si uno falla, la aprobación no se deshace
        sin_correo = [s.folio for s in encontradas.values() if not avisar_alta_beneficiario(s)]
        return Response({
            'listado': ListadoSerializer(listado).data,
            'solicitudes': self._solicitudes(request, ids),
            'sin_correo': sin_correo,
        })

    @extend_schema(request=FirmarActaSerializer, responses=ListadoSerializer)
    @action(detail=False, methods=['post'], url_path='firmar-acta')
    def firmar_acta(self, request):
        """{convocatoria, claves: ['VOCAL_1', ...]} · Registra quién firmó el acta de la sesión (RO 9.4.2)."""
        datos = FirmarActaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        convocatoria = self._convocatoria(datos.validated_data['convocatoria'])
        with transaction.atomic():
            listado = Listado.objects.select_for_update().filter(convocatoria=convocatoria).first()
            if listado is None or not listado.aprobado or not listado.sesion:
                raise ValidationError({'non_field_errors': ['Primero se aprueba el listado en la sesión del Comité.']})
            try:
                comite.firmar_acta(listado.sesion, datos.validated_data['claves'])
            except DjangoValidationError as error:
                raise ValidationError({'non_field_errors': error.messages})
            listado.save(update_fields=['sesion'])
        return Response(ListadoSerializer(listado).data)

    @extend_schema(request=ReabrirListadoSerializer, responses=None)
    @action(detail=False, methods=['post'])
    def reabrir(self, request):
        datos = ReabrirListadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        convocatoria = self._convocatoria(datos.validated_data['convocatoria'])
        beneficiarias = list(Solicitud.objects.filter(convocatoria=convocatoria, estado=Solicitud.Estado.BENEFICIARIO))
        try:
            with transaction.atomic():
                for solicitud in beneficiarias:
                    solicitud.quitar_del_listado()
                listado, _ = Listado.objects.get_or_create(convocatoria=convocatoria)
                listado.aprobado_el = listado.comprometido = listado.disponible = None
                listado.filas, listado.sesion = [], {}  # al volver a aprobar se registra la nueva sesión
                listado.save()
        except DjangoValidationError as error:
            raise ValidationError({'non_field_errors': error.messages})
        return Response({
            'listado': ListadoSerializer(listado).data,
            'solicitudes': self._solicitudes(request, [s.pk for s in beneficiarias]),
        })

    @extend_schema(request=ImportarListadoSerializer, responses=ListadoSerializer)
    @action(detail=False, methods=['post'])
    def importar(self, request):
        """Migración de una sola vez desde el navegador. Si la base ya tiene listado de esa convocatoria, no hace
        nada. Un listado aprobado solo se importa como aprobado si cuadra con la base (cada aprobada ya es
        BENEFICIARIO con el mismo folio de proyecto); si no, se importa como borrador para volver a aprobarlo."""
        datos = ImportarListadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        convocatoria = self._convocatoria(d['convocatoria'])
        if Listado.objects.filter(convocatoria=convocatoria).exists():
            return Response(ListadoSerializer(convocatoria.listado).data)
        listado = Listado(convocatoria=convocatoria, techo=d.get('techo'), montos=d.get('montos') or {})
        filas = d.get('filas') or []
        aprobadas = {f.get('id'): f.get('folioProyecto') for f in filas if f.get('resultado') == 'APROBADA'}
        beneficiarias = dict(Solicitud.objects.filter(
            convocatoria=convocatoria, estado=Solicitud.Estado.BENEFICIARIO,
        ).values_list('pk', 'folio_proyecto'))
        if d.get('aprobado_el') and aprobadas == beneficiarias:
            listado.aprobado_el, listado.filas = d['aprobado_el'], filas
            listado.comprometido, listado.disponible = d.get('comprometido'), d.get('disponible')
        self._guardar(listado)
        return Response(ListadoSerializer(listado).data)


class ContratoViewSet(viewsets.ViewSet):
    """HU-2.7-01 · Contratos de adhesión de la Unidad Jurídica, guardados en la base de datos.
      GET  /api/contratos/           → todos los contratos
      POST /api/contratos/generar/   → {solicitud, superficie, fundamento}: lo crea o lo vuelve a generar
      POST /api/contratos/validar/   → {solicitud, validado}: lo valida o le quita la validación
      POST /api/contratos/importar/  → sube una sola vez un contrato que estaba en el navegador"""

    @staticmethod
    def _solicitud(pk):
        try:
            return Solicitud.objects.get(pk=pk)
        except Solicitud.DoesNotExist:
            raise ValidationError({'solicitud': [f'No existe la solicitud {pk}.']})

    @staticmethod
    def _guardar(contrato):
        try:
            contrato.full_clean()
        except DjangoValidationError as error:
            raise ValidationError(error.message_dict)
        contrato.save()
        return Response(ContratoSerializer(contrato).data)

    @extend_schema(responses=ContratoSerializer(many=True))
    def list(self, request):
        return Response(ContratoSerializer(Contrato.objects.all(), many=True).data)

    @extend_schema(request=GenerarContratoSerializer, responses=ContratoSerializer)
    @action(detail=False, methods=['post'])
    def generar(self, request):
        datos = GenerarContratoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        solicitud = self._solicitud(d['solicitud'])
        contrato = Contrato.objects.filter(solicitud=solicitud).first() or Contrato(solicitud=solicitud)
        if contrato.validado_el:
            raise ValidationError({'non_field_errors': ['El contrato ya está validado: quítale la validación para corregirlo.']})
        contrato.superficie, contrato.fundamento = d['superficie'], d['fundamento']
        contrato.generado_el = timezone.localdate()
        return self._guardar(contrato)

    @extend_schema(request=ValidarContratoSerializer, responses=ContratoSerializer)
    @action(detail=False, methods=['post'])
    def validar(self, request):
        datos = ValidarContratoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        contrato = Contrato.objects.filter(solicitud_id=datos.validated_data['solicitud']).first()
        if contrato is None:
            raise ValidationError({'non_field_errors': ['Primero genera el contrato con la plantilla.']})
        if not datos.validated_data['validado'] and any(
                h.get('evento') == 'CONTRATO_ENVIADO' for h in contrato.solicitud.historial or []):
            raise ValidationError({'non_field_errors': [
                'El Comité ya envió este contrato a la persona beneficiaria: ya no se le quita la validación.']})
        contrato.validado_el = timezone.localdate() if datos.validated_data['validado'] else None
        return self._guardar(contrato)

    @extend_schema(request=GenerarContratoSerializer, responses=ContratoSerializer)
    @action(detail=False, methods=['post'])
    def importar(self, request):
        """Migración de una sola vez desde el navegador: no pisa un contrato que ya esté en la base y, si el del
        navegador ya no cumple las reglas (p. ej. la solicitud dejó de ser beneficiaria), lo descarta con 200
        y contrato null para que el frontend siga con los demás."""
        datos = GenerarContratoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        solicitud = self._solicitud(d['solicitud'])
        existente = Contrato.objects.filter(solicitud=solicitud).first()
        if existente:
            return Response(ContratoSerializer(existente).data)
        contrato = Contrato(
            solicitud=solicitud, superficie=d['superficie'], fundamento=d['fundamento'],
            generado_el=d.get('generado_el') or timezone.localdate(), validado_el=d.get('validado_el'),
        )
        try:
            contrato.full_clean()
        except DjangoValidationError:
            return Response(None)
        contrato.save()
        return Response(ContratoSerializer(contrato).data)


class CuentaBancariaViewSet(viewsets.ViewSet):
    """HU-2.9-01 · La persona beneficiaria captura y consulta sus datos bancarios desde su cuenta.
      GET  /api/cuentas-bancarias/mia/ → sus datos (204 sin contenido si todavía no los captura)
      POST /api/cuentas-bancarias/mia/ → multipart {clabe, titular, banco, estado_cuenta}: los guarda o corrige
    A diferencia del resto de la API, pide el token de la cuenta de beneficiario
    (encabezado "Authorization: Token ..."): así cada quien solo ve y cambia SU cuenta."""

    permission_classes = [IsAuthenticated]  # como un middleware de Express que exige sesión

    @staticmethod
    def _solicitud_de(usuario):
        try:
            return usuario.beneficiario  # OneToOne Solicitud.usuario (related_name='beneficiario')
        except ObjectDoesNotExist:
            raise PermissionDenied('Esta cuenta no está ligada a una solicitud aprobada.')

    @extend_schema(methods=['GET'], request=None, responses={200: CuentaBancariaSerializer, 204: None})
    @extend_schema(methods=['POST'], request=DatosBancariosSerializer, responses=CuentaBancariaSerializer)
    @action(detail=False, methods=['get', 'post'])
    def mia(self, request):
        solicitud = self._solicitud_de(request.user)
        cuenta = CuentaBancaria.objects.filter(solicitud=solicitud).first()
        if request.method == 'GET':
            if cuenta is None:
                return Response(status=status.HTTP_204_NO_CONTENT)
            return Response(CuentaBancariaSerializer(cuenta, context={'request': request}).data)

        datos = DatosBancariosSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        cuenta = cuenta or CuentaBancaria(solicitud=solicitud)
        cuenta.clabe = ''.join(d['clabe'].split())  # "0121 8000 ..." → "012180000..."
        cuenta.titular = d['titular'].strip()
        cuenta.banco = d.get('banco', '').strip()
        if d.get('estado_cuenta'):
            cuenta.estado_cuenta = d['estado_cuenta']  # si no manda archivo nuevo, se conserva el anterior
        if d.get('contrato_mancomunado'):
            cuenta.contrato_mancomunado = d['contrato_mancomunado']
        cuenta.fecha_registro = timezone.localdate()
        try:
            cuenta.full_clean()  # campos obligatorios + CuentaBancaria.clean() (BENEFICIARIO, CLABE, formato)
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        cuenta.save()
        return Response(CuentaBancariaSerializer(cuenta, context={'request': request}).data)


class FormalizacionViewSet(viewsets.ViewSet):
    """HU-2.8-01 · La Instancia Ejecutora registra la formalización del contrato de adhesión.
      GET  /api/formalizaciones/                          → todas las formalizaciones registradas
      GET  /api/formalizaciones/soportes/?solicitud=<id>  → datos bancarios que capturó el beneficiario (o null)
      POST /api/formalizaciones/registrar/                → multipart {solicitud, firmado_el,
                                                             fecha_limite_obligaciones, contrato_firmado}"""

    @extend_schema(responses=FormalizacionSerializer(many=True))
    def list(self, request):
        formalizaciones = Formalizacion.objects.all()
        return Response(FormalizacionSerializer(formalizaciones, many=True, context={'request': request}).data)

    @extend_schema(
        parameters=[OpenApiParameter('solicitud', int, required=True)],
        responses={200: CuentaBancariaSerializer},
    )
    @action(detail=False, methods=['get'])
    def soportes(self, request):
        id_solicitud = request.query_params.get('solicitud')
        cuenta = CuentaBancaria.objects.filter(solicitud_id=id_solicitud).first()
        datos = CuentaBancariaSerializer(cuenta, context={'request': request}).data if cuenta else None
        firma = FirmaContrato.objects.filter(solicitud_id=id_solicitud).first()
        return Response({
            'cuenta_bancaria': datos,
            'firma_contrato': FirmaContratoSerializer(firma, context={'request': request}).data if firma else None,
        })

    @extend_schema(request=RegistrarFormalizacionSerializer, responses=FormalizacionSerializer)
    @action(detail=False, methods=['post'])
    def registrar(self, request):
        datos = RegistrarFormalizacionSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        d = datos.validated_data
        solicitud = Solicitud.objects.filter(pk=d['solicitud']).first()
        if solicitud is None:
            raise ValidationError({'solicitud': [f'No existe la solicitud {d["solicitud"]}.']})

        formalizacion = Formalizacion.objects.filter(solicitud=solicitud).first()
        correccion = formalizacion is not None
        formalizacion = formalizacion or Formalizacion(solicitud=solicitud)
        # RO RHF 10.1 k: el contrato se firma y sella en papel a través de la Delegación Regional;
        # aquí se registra la fecha de esa firma y se adjunta el contrato firmado escaneado (HU-2.8-01)
        formalizacion.firmado_el = d['firmado_el']
        formalizacion.fecha_limite_obligaciones = d['fecha_limite_obligaciones']
        formalizacion.causa_firma_tardia = d.get('causa_firma_tardia', '').strip()
        if d.get('contrato_firmado'):
            formalizacion.contrato_firmado = d['contrato_firmado']
        elif not formalizacion.contrato_firmado:
            # La persona lo firmó en su cuenta: el contrato firmado es el PDF que se le envió
            # (el que lleva su sello electrónico si existe; si no, el PDF que se le envió)
            firma = FirmaContrato.objects.filter(solicitud=solicitud, firmado_el__isnull=False).exclude(contrato='').first()
            if firma:
                formalizacion.contrato_firmado = (firma.contrato_firmado or firma.contrato).name
        formalizacion.registrada_el = timezone.localdate()
        try:
            formalizacion.full_clean()  # campos obligatorios + Formalizacion.clean()
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))

        with transaction.atomic():  # la formalización y su nota en el historial se guardan juntas
            formalizacion.save()
            solicitud.anotar(
                f'{"Se corrigió la formalización" if correccion else "Contrato de adhesión formalizado"}: '
                f'firmado el {formalizacion.firmado_el:%d/%m/%Y}. Fecha límite para cumplir las obligaciones: '
                f'{formalizacion.fecha_limite_obligaciones:%d/%m/%Y}.',
                evento='CONTRATO_FORMALIZADO',
            )
        return Response(FormalizacionSerializer(formalizacion, context={'request': request}).data)


# ---------- HU-2.6-01 · Lista oficial pública (sin datos personales) ----------

class PublicoViewSet(viewsets.ViewSet):
    """GET /api/publico/resultados/ · Lista oficial de solicitudes aprobadas (RO 9.4.3 b: se publica en las
    Delegaciones y en la página de PROBOSQUE). Solo datos públicos: folio de proyecto, programa, municipio y
    monto. Sin nombres, CURP, correo, teléfono ni CLABE (distinción entre información pública y privada)."""

    @action(detail=False, methods=['get'])
    def resultados(self, request):
        aprobadas = (Solicitud.objects.filter(estado=Solicitud.Estado.BENEFICIARIO)
                     .select_related('convocatoria__programa').order_by('convocatoria__programa__nombre', 'folio_proyecto'))
        return Response([
            {'folio_proyecto': s.folio_proyecto, 'programa': s.convocatoria.programa.nombre,
             'clave': s.convocatoria.programa.clave, 'ejercicio': s.convocatoria.ejercicio,
             'municipio': s.municipio, 'delegacion': s.delegacion, 'monto': float(s.monto_aprobado or 0)}
            for s in aprobadas
        ])


# ---------- HU-2.5-01 · Priorización (RO 8.1.2) y N21 · Sustituciones (RO 10.2) ----------

class PriorizacionViewSet(viewsets.ViewSet):
    """HU-2.5-01 · Criterios de priorización del listado (RO 8.1.2). Ver priorizacion.py.
      GET  /api/priorizaciones/criterios/?solicitud=<id> → {regla, explicacion, criterios, respuestas, sugeridas,
                                                            puntaje, maximo}
      POST /api/priorizaciones/evaluar/                  → {solicitud, respuestas}: guarda y calcula el puntaje"""

    @staticmethod
    def _detalle(solicitud):
        programa = solicitud.convocatoria.programa.clave
        regla = priorizacion.regla_de(programa)
        guardada = Priorizacion.objects.filter(solicitud=solicitud).first()
        return {
            'regla': regla,
            'explicacion': priorizacion.EXPLICACION[regla],
            'criterios': [
                {'clave': clave, 'texto': texto, 'opciones': [{'valor': v, 'etiqueta': e, 'puntos': p} for v, e, p in opciones]}
                for clave, texto, opciones, _ in priorizacion.criterios_de(programa)
            ],
            'respuestas': guardada.respuestas if guardada else {},
            'sugeridas': priorizacion.sugerencias(programa, solicitud.datos_programa or {}),
            'puntaje': float(guardada.puntaje) if guardada else None,
            'maximo': priorizacion.maximo(programa),
        }

    @extend_schema(parameters=[OpenApiParameter('solicitud', int, required=True)], responses=None)
    @action(detail=False, methods=['get'])
    def criterios(self, request):
        solicitud = get_object_or_404(Solicitud.objects.select_related('convocatoria__programa'), pk=request.query_params.get('solicitud'))
        return Response(self._detalle(solicitud))

    @extend_schema(request=EvaluarPrioridadSerializer, responses=None)
    @action(detail=False, methods=['post'])
    def evaluar(self, request):
        datos = EvaluarPrioridadSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        solicitud = get_object_or_404(Solicitud, pk=datos.validated_data['solicitud'])
        evaluacion = Priorizacion.objects.filter(solicitud=solicitud).first() or Priorizacion(solicitud=solicitud)
        evaluacion.respuestas = datos.validated_data['respuestas']
        evaluacion.evaluada_el = timezone.localdate()
        try:
            evaluacion.full_clean()
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        evaluacion.save()
        return Response(self._detalle(solicitud))


class SustitucionViewSet(viewsets.GenericViewSet, mixins.ListModelMixin):
    """N21 · RO 10.2 · Sustitución de personas beneficiarias, previa aprobación del Comité.
      GET  /api/sustituciones/            → las registradas
      POST /api/sustituciones/ multipart  → SEGUNDA {sale, nueva_titular, acuerdo}
                                            LISTA_ESPERA {sale (dada de baja), entra, monto, acuerdo}"""

    queryset = Sustitucion.objects.select_related('sale', 'entra')
    serializer_class = SustitucionSerializer
    filterset_fields = ['sale', 'tipo']

    @extend_schema(request={'multipart/form-data': SustitucionSerializer}, responses=SustitucionSerializer)
    def create(self, request):
        datos = SustitucionSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        sustitucion = Sustitucion(**datos.validated_data)
        sustitucion.nueva_titular = sustitucion.nueva_titular.strip()
        try:
            sustitucion.full_clean()
        except DjangoValidationError as error:
            raise ValidationError(getattr(error, 'message_dict', {'non_field_errors': error.messages}))
        sale, entra = sustitucion.sale, sustitucion.entra
        try:
            with transaction.atomic():
                sustitucion.save()
                if sustitucion.tipo == Sustitucion.Tipo.SEGUNDA:
                    sale.anotar(f'Sustitución aprobada (RO 10.2 a): la segunda persona beneficiaria, '
                                f'{sustitucion.nueva_titular}, asume los derechos y obligaciones del programa.',
                                evento='SUSTITUCION')
                else:
                    folio = folios_de_proyecto(sale.convocatoria, 1)[0]
                    entra.aprobar_por_comite(folio, sustitucion.monto)
                    entra.anotar(f'Entra en sustitución de {sale.folio} (RO 10.2 b), por acuerdo del Comité.', evento='SUSTITUCION')
                    sale.anotar(f'Su lugar en el listado se asignó a {entra.folio} (RO 10.2 b).', evento='SUSTITUCION')
                    # La foto del listado aprobado también la registra
                    listado = Listado.objects.filter(convocatoria=sale.convocatoria).first()
                    if listado:
                        listado.filas = [*listado.filas, {
                            'id': entra.id, 'folio': entra.folio, 'resultado': 'APROBADA', 'monto': str(sustitucion.monto),
                            'folioProyecto': folio, 'sustituyeA': sale.folio,
                        }]
                        listado.save(update_fields=['filas'])
        except DjangoValidationError as error:
            raise ValidationError({'non_field_errors': error.messages})
        if entra is not None:
            avisar_alta_beneficiario(entra)  # como al aprobar el listado: su folio para crear la cuenta
        return Response(self.get_serializer(sustitucion).data, status=status.HTTP_201_CREATED)


class FirmaContratoViewSet(viewsets.ViewSet):
    """HU-2.8-01 · La persona beneficiaria consulta y firma su contrato de adhesión (pide su token).
      GET  /api/firma-contrato/mio/    → el contrato enviado y si ya lo firmó (204 si todavía no se le envía)
      POST /api/firma-contrato/firmar/ → {acepto: true, como: TITULAR | SEGUNDA}: lo firma con la fecha y hora de hoy
      POST /api/firma-contrato/pdf/    → multipart {archivo}: el PDF con los sellos de quienes ya firmaron"""

    permission_classes = [IsAuthenticated]

    def _firma_de(self, request):
        solicitud = CuentaBancariaViewSet._solicitud_de(request.user)
        firma = FirmaContrato.objects.filter(solicitud=solicitud).first()
        if firma is None and fecha_envio_contrato(solicitud):
            # Contrato enviado antes de que existiera la firma en línea: se firma sin la copia del PDF
            # La nota del envío dice "Contrato de adhesión CA-MFS-2026-P001 enviado a ..."
            nota = next(h['nota'] for h in solicitud.historial if h.get('evento') == 'CONTRATO_ENVIADO')
            encontrado = re.search(r'Contrato de adhesión (\S+) (?:firmado por el Comité y )?enviado', nota)
            numero = encontrado.group(1) if encontrado else ''
            firma = FirmaContrato.objects.create(solicitud=solicitud, numero=numero)
        return firma

    @extend_schema(request=None, responses={200: FirmaContratoSerializer, 204: None})
    @action(detail=False, methods=['get'])
    def mio(self, request):
        firma = self._firma_de(request)
        if firma is None:
            return Response(status=status.HTTP_204_NO_CONTENT)
        return Response(FirmaContratoSerializer(firma, context={'request': request}).data)

    @extend_schema(request=FirmarContratoSerializer, responses=FirmaContratoSerializer)
    @action(detail=False, methods=['post'])
    def firmar(self, request):
        datos = FirmarContratoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        como = datos.validated_data['como']
        firma = self._firma_de(request)
        if firma is None:
            raise ValidationError({'non_field_errors': ['Todavía no se te envía el contrato de adhesión.']})
        with transaction.atomic():
            try:
                firma.firmar(como)
            except DjangoValidationError as error:
                raise ValidationError({'non_field_errors': error.messages})
            if como == FirmaContrato.SEGUNDA:
                firma.solicitud.anotar(
                    f'La segunda persona beneficiaria ({firma.solicitud.segunda_persona}) firmó en línea el contrato de '
                    f'adhesión {firma.numero} (huella {firma.huella_segunda[:12]}…).',
                    evento='CONTRATO_FIRMADO_SEGUNDA',
                )
            else:
                firma.solicitud.anotar(
                    f'La persona beneficiaria firmó en línea el contrato de adhesión {firma.numero} '
                    f'(huella {firma.huella[:12]}…). Falta que la Instancia Ejecutora registre la formalización.',
                    evento='CONTRATO_FIRMADO_BENEFICIARIO',
                )
        return Response(FirmaContratoSerializer(firma, context={'request': request}).data)

    @extend_schema(request=ContratoFirmadoSerializer, responses=FirmaContratoSerializer)
    @action(detail=False, methods=['post'])
    def pdf(self, request):
        """Después de firmar, React vuelve a generar el contrato (con el modelo que guardó el Comité) con el sello
        electrónico de la persona y lo sube aquí. Cada firma nueva reemplaza al anterior: el último tiene todas."""
        datos = ContratoFirmadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        firma = self._firma_de(request)
        if firma is None or not (firma.firmado_el or firma.firmado_segunda_el):
            raise ValidationError({'non_field_errors': ['Primero firma el contrato de adhesión.']})
        if firma.contrato_firmado:
            firma.contrato_firmado.delete(save=False)
        firma.contrato_firmado.save(f'{firma.numero or firma.solicitud.folio}_firmado.pdf', datos.validated_data['archivo'])
        return Response(FirmaContratoSerializer(firma, context={'request': request}).data)
