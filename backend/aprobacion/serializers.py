import json
from decimal import Decimal, InvalidOperation

from rest_framework import serializers

from registro.apoyos import CONCEPTOS_PS
from registro.models import Solicitud
from registro.serializers import ReglasDelModeloMixin

from .models import (
    Concepto, Contrato, CuentaBancaria, DiagnosticoTecnico, Dictamen, EvidenciaDiagnostico, FirmaContrato, Formalizacion,
    Listado, SuperficieConcepto, Sustitucion, VisitaProgramada, ZonaClimatica, nombre_concepto,
)


class AprobadaSerializer(serializers.Serializer):
    solicitud = serializers.IntegerField()
    # Lo asigna Django al aprobar (registro.models.folios_de_proyecto); si el navegador lo manda, se ignora
    folio_proyecto = serializers.CharField(max_length=30, required=False)
    monto = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)


class ListadoSerializer(serializers.ModelSerializer):
    """Lo que regresa GET /api/listados/: el listado de cada convocatoria."""
    class Meta:
        model = Listado
        fields = ['convocatoria', 'techo', 'montos', 'aprobado_el', 'comprometido', 'disponible', 'filas', 'sesion']


class BorradorListadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/listados/guardar/: lo que se va capturando antes de aprobar."""
    convocatoria = serializers.IntegerField()
    techo = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, allow_null=True, required=False)
    montos = serializers.DictField(child=serializers.CharField(allow_blank=True), required=False)


class AprobarListadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/listados/aprobar/ (HU-2.5-01): la foto del listado definitivo y las solicitudes
    que el Comité aprobó (pueden ser cero si el techo no alcanza para ninguna)."""
    convocatoria = serializers.IntegerField()
    techo = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)
    comprometido = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)
    disponible = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)
    filas = serializers.ListField(child=serializers.DictField())
    aprobadas = AprobadaSerializer(many=True)
    # RO 9.4.2: el listado lo aprueba el Comité en sesión con quórum (aprobacion/comite.py)
    sesion = serializers.DictField()


class ImportarListadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/listados/importar/: un listado que estaba guardado en el navegador."""
    convocatoria = serializers.IntegerField()
    techo = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, allow_null=True, required=False)
    montos = serializers.DictField(child=serializers.CharField(allow_blank=True), required=False)
    aprobado_el = serializers.DateField(allow_null=True, required=False)
    comprometido = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True, required=False)
    disponible = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True, required=False)
    filas = serializers.ListField(child=serializers.DictField(), required=False)


class ReabrirListadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/listados/reabrir/."""
    convocatoria = serializers.IntegerField()


class ContratoSerializer(serializers.ModelSerializer):
    """HU-2.7-01: lo que regresa GET /api/contratos/."""
    class Meta:
        model = Contrato
        fields = ['solicitud', 'superficie', 'fundamento', 'generado_el', 'validado_el']


class CuentaBancariaSerializer(serializers.ModelSerializer):
    """HU-2.9-01: lo que regresa /api/cuentas-bancarias/mia/ (estado_cuenta es la URL del archivo)."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)

    class Meta:
        model = CuentaBancaria
        fields = ['folio', 'clabe', 'titular', 'banco', 'estado_cuenta', 'contrato_mancomunado', 'fecha_registro']


class DatosBancariosSerializer(serializers.Serializer):
    """Cuerpo de POST /api/cuentas-bancarias/mia/ (multipart). El estado de cuenta solo es obligatorio la
    primera vez: al corregir la CLABE o el titular se puede conservar el archivo anterior."""
    clabe = serializers.CharField(max_length=30, help_text='18 dígitos; se ignoran los espacios.')
    titular = serializers.CharField(max_length=200)
    banco = serializers.CharField(max_length=100, required=False, allow_blank=True)
    estado_cuenta = serializers.FileField(required=False, help_text='Carátula del estado de cuenta (PDF, JPG o PNG).')
    contrato_mancomunado = serializers.FileField(
        required=False, help_text='Núcleos agrarios de MFS: contrato de la cuenta mancomunada entre sus autoridades.')


class FormalizacionSerializer(serializers.ModelSerializer):
    """HU-2.8-01: lo que regresa GET /api/formalizaciones/ (contrato_firmado es la URL del PDF)."""
    class Meta:
        model = Formalizacion
        fields = ['solicitud', 'firmado_el', 'contrato_firmado', 'fecha_limite_obligaciones', 'registrada_el',
                  'causa_firma_tardia']


class RegistrarFormalizacionSerializer(serializers.Serializer):
    """Cuerpo de POST /api/formalizaciones/registrar/ (multipart). Al corregir una formalización ya
    registrada, el PDF es opcional: si no se manda, se conserva el anterior."""
    solicitud = serializers.IntegerField()
    firmado_el = serializers.DateField(help_text='Fecha en que se firmó el contrato en papel (RO RHF 10.1 k).')
    fecha_limite_obligaciones = serializers.DateField(help_text='Fecha límite para cumplir las obligaciones.')
    contrato_firmado = serializers.FileField(required=False, help_text='Contrato firmado escaneado (PDF).')
    causa_firma_tardia = serializers.CharField(required=False, allow_blank=True,
                                               help_text='Solo si se firmó después de los 10 días hábiles.')


class GenerarContratoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/contratos/generar/ (y de /importar/, que además trae las fechas)."""
    solicitud = serializers.IntegerField()
    superficie = serializers.DecimalField(max_digits=10, decimal_places=2)
    fundamento = serializers.CharField(allow_blank=True, trim_whitespace=True)
    generado_el = serializers.DateField(required=False)
    validado_el = serializers.DateField(required=False, allow_null=True)


class ValidarContratoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/contratos/validar/: validado=true lo valida, false le quita la validación."""
    solicitud = serializers.IntegerField()
    validado = serializers.BooleanField()


class FirmarActaSerializer(serializers.Serializer):
    """Cuerpo de POST /api/listados/firmar-acta/ (RO 9.4.2: el acta la firman quienes asistieron)."""
    convocatoria = serializers.IntegerField()
    claves = serializers.ListField(child=serializers.CharField(), allow_empty=False,
                                   help_text='Claves de las personas asistentes que firman (PRESIDENCIA, VOCAL_1...).')


class EnvioContratoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/expedientes/<id>/enviar-contrato/ (HU-2.7-01, multipart)."""
    contrato = serializers.FileField(help_text='Contrato de adhesión en PDF, generado con la plantilla del sistema.')
    numero = serializers.CharField(max_length=40, help_text='Número de contrato, por ejemplo CA-MFS-2026-P001.')
    folio_proyecto = serializers.CharField(max_length=40, help_text='Folio de proyecto que asignó el Comité.')
    # binary=True: en multipart llega como texto JSON y DRF lo convierte en dict
    modelo = serializers.JSONField(required=False, binary=True,
                                   help_text='Modelo del documento con el que se generó el PDF (para volver a generarlo firmado).')

    def validate_contrato(self, archivo):
        if not archivo.name.lower().endswith('.pdf'):
            raise serializers.ValidationError('El contrato debe ser un archivo PDF.')
        if archivo.size > 5 * 1024 * 1024:
            raise serializers.ValidationError('El PDF no puede pesar más de 5 MB.')
        return archivo


class FaltantesSerializer(serializers.Serializer):
    """Cuerpo de POST /api/expedientes/<id>/rechazar/ (HU-2.1-01: aviso de faltantes)."""
    faltantes = serializers.CharField(help_text='Qué documentos faltan o qué hay que corregir.')
    notificar = serializers.BooleanField(
        default=False, help_text='Si es true, se manda por correo la lista de faltantes al solicitante.'
    )


class DictamenSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    desglose = serializers.SerializerMethodField()  # puntos por criterio de priorización (listado del Comité)

    def get_desglose(self, dictamen):
        return dictamen.desglose() if dictamen.pk else []

    class Meta:
        model = Dictamen
        fields = [
            'id', 'solicitud', 'folio', 'tipo', 'resultado', 'observaciones', 'fecha',
            # HU-2.3-01: solo el dictamen técnico. Superficie total, sobreposiciones y puntaje los calcula el sistema.
            'superficie_arbolada', 'evaluacion', 'superficie_total', 'sobreposiciones', 'puntaje', 'desglose',
            'area_trazada',  # GeoJSON Polygon dibujado en el mapa (opcional); rest_framework_gis lo traduce
        ]
        read_only_fields = ['superficie_total', 'sobreposiciones', 'puntaje']


# ---------- HU-2.2-01 · Diagnóstico Técnico (Restauración) ----------

class SuperficieConceptoSerializer(serializers.ModelSerializer):
    nombre = serializers.SerializerMethodField()

    class Meta:
        model = SuperficieConcepto
        fields = ['concepto', 'nombre', 'hectareas']

    def get_nombre(self, superficie):
        return nombre_concepto(superficie.concepto)  # conceptos de Restauración o de Plantaciones


class EvidenciaDiagnosticoSerializer(serializers.ModelSerializer):
    class Meta:
        model = EvidenciaDiagnostico
        fields = ['id', 'foto', 'descripcion']


class DiagnosticoTecnicoSerializer(serializers.ModelSerializer):
    """Lo que regresa GET /api/diagnosticos/: el diagnóstico con sus superficies, fotos y planta calculada."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    superficies = SuperficieConceptoSerializer(many=True, read_only=True)
    evidencias = EvidenciaDiagnosticoSerializer(many=True, read_only=True)
    superficie_verificada = serializers.SerializerMethodField()
    plantas = serializers.SerializerMethodField()
    # Las dos capas del mapa en GeoJSON y qué tanto se enciman
    poligono = serializers.SerializerMethodField()
    poligono_declarado = serializers.SerializerMethodField()
    coincidencia = serializers.FloatField(read_only=True)

    class Meta:
        model = DiagnosticoTecnico
        fields = [
            'solicitud', 'folio', 'fecha_visita', 'tecnico', 'zona_climatica', 'tipo_vegetacion', 'cobertura_arborea',
            'sobrevivencia', 'archivo_poligono', 'superficie_poligono', 'respuestas', 'observaciones', 'resultado',
            'motivos', 'registrado_el', 'superficies', 'evidencias', 'superficie_verificada', 'plantas',
            'desviaciones', 'poligono', 'poligono_declarado', 'coincidencia', 'acuerdo_sobrevivencia',
        ]

    def get_poligono(self, diagnostico):
        return json.loads(diagnostico.poligono.geojson) if diagnostico.poligono else None

    def get_poligono_declarado(self, diagnostico):
        return json.loads(diagnostico.poligono_declarado.geojson) if diagnostico.poligono_declarado else None

    def get_superficie_verificada(self, diagnostico):
        return diagnostico.superficie_verificada()

    def get_plantas(self, diagnostico):
        plantas = diagnostico.plantas()
        if plantas is None:
            return None
        return {'minimo_por_ha': plantas['por_ha'][0], 'maximo_por_ha': plantas['por_ha'][1],
                'hectareas': plantas['hectareas'], 'minimo': plantas['minimo'], 'maximo': plantas['maximo']}


class VisitaProgramadaSerializer(serializers.ModelSerializer):
    """Plantaciones · Cita de la visita técnica. POST /api/diagnosticos/programar/"""
    solicitud = serializers.PrimaryKeyRelatedField(queryset=Solicitud.objects.all())  # sin "ya existe": se reprograma

    class Meta:
        model = VisitaProgramada
        fields = ['solicitud', 'fecha', 'hora', 'lugar', 'tecnico', 'programada_el']


class RegistrarDiagnosticoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/diagnosticos/registrar/ (multipart). respuestas y superficies llegan como texto JSON
    porque un formulario multipart no manda objetos."""
    solicitud = serializers.IntegerField()
    fecha_visita = serializers.DateField()
    tecnico = serializers.CharField(max_length=150)
    zona_climatica = serializers.ChoiceField(choices=ZonaClimatica.choices)
    tipo_vegetacion = serializers.CharField(max_length=100)
    cobertura_arborea = serializers.DecimalField(max_digits=5, decimal_places=2)
    sobrevivencia = serializers.DecimalField(max_digits=5, decimal_places=2, required=False, allow_null=True)
    acuerdo_sobrevivencia = serializers.FileField(
        required=False, help_text='Plantaciones, concepto II con menos del 50%: acuerdo del Comité (PDF, RO PS 9.4.3).')
    observaciones = serializers.CharField(required=False, allow_blank=True)
    desviaciones = serializers.CharField(required=False, allow_blank=True)
    respuestas = serializers.JSONField(help_text='{"SELECCION": {"b": true, "e": true}, "PRIORIZACION": {"a": false}}')
    superficies = serializers.JSONField(help_text='{"BOSQUES_AGUA": 3.5, "PRESERVACION": 2}')
    archivo_poligono = serializers.FileField(required=False, help_text='Poligonal levantada en campo.')
    fotos = serializers.ListField(child=serializers.FileField(), required=False)

    def validate_superficies(self, valor):
        if not isinstance(valor, dict):
            raise serializers.ValidationError('Manda un objeto {concepto: hectáreas}.')
        limpio = {}
        for concepto, ha in valor.items():
            if concepto not in Concepto.values and concepto not in CONCEPTOS_PS:
                raise serializers.ValidationError(f'"{concepto}" no es un concepto de Restauración ni de Plantaciones.')
            try:
                limpio[concepto] = Decimal(str(ha or 0)).quantize(Decimal('0.01'))
            except InvalidOperation:
                raise serializers.ValidationError(f'{concepto}: escribe las hectáreas con número.')
        return limpio

    def validate_respuestas(self, valor):
        if not isinstance(valor, dict):
            raise serializers.ValidationError('Manda un objeto {tabla: {inciso: true/false}}.')
        return valor


# ---------- HU-2.5-01 · Priorización (RO 8.1.2) y N21 · Sustituciones (RO 10.2) ----------

class EvaluarPrioridadSerializer(serializers.Serializer):
    """Cuerpo de POST /api/priorizaciones/evaluar/: {solicitud, respuestas: {"a": "SI", "1": "TEMPLADO", ...}}."""
    solicitud = serializers.IntegerField()
    respuestas = serializers.DictField(child=serializers.CharField())


class SustitucionSerializer(serializers.ModelSerializer):
    """N21 · RO 10.2. acuerdo es la URL de la carta poder notariada (a) o del acuerdo del Comité (b)."""
    folio_sale = serializers.CharField(source='sale.folio', read_only=True)
    folio_entra = serializers.CharField(source='entra.folio', read_only=True, default=None)

    class Meta:
        model = Sustitucion
        fields = ['id', 'tipo', 'sale', 'folio_sale', 'entra', 'folio_entra', 'nueva_titular', 'monto', 'acuerdo', 'fecha']
        read_only_fields = ['fecha']


class FirmaContratoSerializer(serializers.ModelSerializer):
    """HU-2.8-01 · Contrato de adhesión que firma la persona beneficiaria. contrato = URL del PDF enviado."""
    folio_proyecto = serializers.CharField(source='solicitud.folio_proyecto', read_only=True)
    fecha_limite_firma = serializers.DateField(source='solicitud.fecha_limite_firma', read_only=True)
    segunda_persona = serializers.CharField(source='solicitud.segunda_persona', read_only=True)  # '' si no hay

    class Meta:
        model = FirmaContrato
        fields = ['numero', 'folio_proyecto', 'contrato', 'enviado_el', 'firmado_comite_el', 'firmado_el', 'huella',
                  'segunda_persona', 'firmado_segunda_el', 'huella_segunda', 'fecha_limite_firma',
                  'modelo', 'contrato_firmado']


class ContratoFirmadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/firma-contrato/pdf/ (multipart): el contrato con las firmas electrónicas."""
    archivo = serializers.FileField()

    def validate_archivo(self, archivo):
        if not archivo.name.lower().endswith('.pdf'):
            raise serializers.ValidationError('El contrato firmado debe ser un PDF.')
        if archivo.size > 5 * 1024 * 1024:
            raise serializers.ValidationError('El PDF no puede pesar más de 5 MB.')
        return archivo


class FirmarContratoSerializer(serializers.Serializer):
    acepto = serializers.BooleanField(help_text='La persona marcó "Leí el contrato y acepto sus términos".')
    como = serializers.ChoiceField(choices=['TITULAR', 'SEGUNDA'], default='TITULAR',
                                   help_text='TITULAR: la persona beneficiaria · SEGUNDA: la segunda persona beneficiaria.')

    def validate_acepto(self, valor):
        if not valor:
            raise serializers.ValidationError('Marca que leíste el contrato y aceptas sus términos.')
        return valor
