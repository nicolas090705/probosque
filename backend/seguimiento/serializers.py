from rest_framework import serializers

from registro.serializers import ReglasDelModeloMixin

from .models import Inspeccion, Reporte, ValePlanta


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
            'fecha_limite', 'estado', 'carta_compromiso', 'entregado_el',
        ]
        read_only_fields = ['numero', 'emitido_el', 'entregado_el']


class EntregaPlantaSerializer(serializers.Serializer):
    """Cuerpo de POST /api/vales-planta/<id>/entregar/ (multipart)."""
    entregado_el = serializers.DateField()
    carta_compromiso = serializers.FileField(required=False, help_text='Obligatoria si el contrato no está formalizado.')
