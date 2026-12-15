from rest_framework import serializers

from registro.serializers import ReglasDelModeloMixin

from .models import Inspeccion, Reporte, ValePlanta, ExistenciaPlanta


class ReporteSerializer(serializers.ModelSerializer):
    """HU-3.1-01: lo que regresan /api/reportes/mios/ y /api/reportes/ (archivo y soportes son URLs)."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    tipo_texto = serializers.CharField(source='get_tipo_display', read_only=True)
    soportes = serializers.SerializerMethodField()

    class Meta:
        model = Reporte
        fields = ['id', 'solicitud', 'folio', 'tipo', 'tipo_texto', 'periodo', 'actividades', 'archivo', 'soportes', 'enviado_el']

    def get_soportes(self, reporte):
        request = self.context.get('request')
        urls = [s.archivo.url for s in reporte.soportes.all()]
        return [request.build_absolute_uri(u) for u in urls] if request else urls


class EnviarReporteSerializer(serializers.Serializer):
    """Cuerpo de POST /api/reportes/mios/ (multipart). "soportes" se repite una vez por archivo."""
    tipo = serializers.ChoiceField(choices=Reporte.Tipo.choices, default=Reporte.Tipo.PERIODICO)
    periodo = serializers.CharField(required=False, allow_blank=True, help_text='AAAA-MM; vacío en el informe final.')
    actividades = serializers.CharField()
    archivo = serializers.FileField(help_text='Reporte en el formato establecido (PDF).')
    soportes = serializers.ListField(child=serializers.FileField(), required=False, help_text='Fotos o documentos (PDF, JPG o PNG).')


class InspeccionSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    """HU-3.2-01: el área técnica registra (POST multipart) y consulta (GET) las evaluaciones."""
    modalidad_texto = serializers.CharField(source='get_modalidad_display', read_only=True)
    obligacion_texto = serializers.CharField(source='get_obligacion_display', read_only=True)
    reporte_texto = serializers.CharField(source='reporte.texto', read_only=True, default='')  # "Diciembre 2026"

    class Meta:
        model = Inspeccion
        fields = [
            'id', 'solicitud', 'reporte', 'reporte_texto', 'modalidad', 'modalidad_texto', 'obligacion', 'obligacion_texto',
            'fecha', 'resultado', 'observaciones', 'formato', 'registrada_el',
            'porcentaje_ejecutado', 'planta_distribuida',
        ]
        read_only_fields = ['registrada_el']


class ValePlantaSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    """HU-3.3-01: emitir (POST multipart) y consultar (GET) los vales de salida de planta."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    fecha_limite = serializers.DateField(read_only=True)
    estado = serializers.CharField(read_only=True)  # VIGENTE, ENTREGADO o VENCIDO

    class Meta:
        model = ValePlanta
        fields = [
            'id', 'solicitud', 'folio', 'numero', 'vivero', 'especies', 'cantidad', 'emitido_el',
            'fecha_limite', 'estado', 'carta_compromiso', 'entregado_el', 'existencia',
        ]
        read_only_fields = ['numero', 'emitido_el', 'entregado_el']
        # Con existencia (Plantaciones) el vivero y la especie salen del inventario; sin ella son obligatorios
        extra_kwargs = {'vivero': {'required': False}, 'especies': {'required': False}}

    def validate(self, attrs):
        attrs = super().validate(attrs)
        faltan = {c: ['Este campo es requerido.'] for c in ('vivero', 'especies')
                  if not attrs.get('existencia') and not attrs.get(c)}
        if faltan:
            raise serializers.ValidationError(faltan)
        return attrs


class ExistenciaPlantaSerializer(serializers.ModelSerializer):
    """Plantaciones · Inventario del vivero: lo que entró y lo que queda disponible para vales."""
    disponible = serializers.IntegerField(read_only=True)

    class Meta:
        model = ExistenciaPlanta
        fields = ['id', 'vivero', 'especie', 'cantidad', 'disponible', 'actualizada_el']


class MovimientoPlantaSerializer(serializers.Serializer):
    """Cuerpo de POST /api/existencias-planta/. Una cantidad negativa es una merma."""
    vivero = serializers.CharField(max_length=150)
    especie = serializers.CharField(max_length=150)
    cantidad = serializers.IntegerField(min_value=-1_000_000, max_value=1_000_000)

    def validate_cantidad(self, valor):
        if valor == 0:
            raise serializers.ValidationError('Escribe cuántas piezas entran (o salen por merma, con signo menos).')
        return valor


class EntregaPlantaSerializer(serializers.Serializer):
    """Cuerpo de POST /api/vales-planta/<id>/entregar/ (multipart)."""
    entregado_el = serializers.DateField()
    carta_compromiso = serializers.FileField(required=False, help_text='Obligatoria si el contrato no está formalizado.')
