from rest_framework import serializers

from .models import Certificado, Cierre, VerificacionFinal


class VerificacionFinalSerializer(serializers.ModelSerializer):
    """HU-5.2-01: lo que regresa /api/verificaciones-finales/ (acta es la URL del PDF)."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    resultado_texto = serializers.CharField(read_only=True)  # en Restauración dice si hubo ajuste y el porcentaje
    sello_valido = serializers.BooleanField(read_only=True)
    # Restauración (RO RHF 7.2 y 10.1 u): null en los demás programas
    con_ajuste = serializers.BooleanField(read_only=True)
    segunda_ministracion = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True, allow_null=True)

    class Meta:
        model = VerificacionFinal
        fields = ['solicitud', 'folio', 'fecha', 'compromisos', 'resultado', 'resultado_texto', 'observaciones',
                  'acta', 'firmante', 'cargo', 'firmada_el', 'sello', 'sello_valido',
                  'superficie_trabajada', 'superficie_asignada', 'porcentaje', 'monto_final', 'con_ajuste',
                  'segunda_ministracion']


class FirmarVerificacionSerializer(serializers.Serializer):
    """Cuerpo de POST /api/verificaciones-finales/firmar/ (multipart). compromisos va como texto JSON."""
    solicitud = serializers.IntegerField()
    fecha = serializers.DateField()
    compromisos = serializers.JSONField(help_text='[{"texto": "...", "cumplido": true}]')
    resultado = serializers.ChoiceField(choices=VerificacionFinal.Resultado.choices)
    observaciones = serializers.CharField(required=False, allow_blank=True)
    firmante = serializers.CharField(max_length=200)
    cargo = serializers.CharField(max_length=150)
    acta = serializers.FileField(required=False, help_text='Acta o evidencia de la visita (PDF).')
    superficie_trabajada = serializers.DecimalField(
        max_digits=10, decimal_places=2, required=False, allow_null=True,
        help_text='Solo Restauración: hectáreas trabajadas que midió la Delegación (RO RHF 10.1 n y u).')


class CierreSerializer(serializers.ModelSerializer):
    """HU-5.1-01 y HU-5.3-01: lo que regresa /api/cierres/."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    resultado_texto = serializers.CharField(source='get_resultado_display', read_only=True)

    class Meta:
        model = Cierre
        fields = ['solicitud', 'folio', 'resultado', 'resultado_texto', 'observaciones', 'cerrado_el', 'padron_enviado_el']


class CerrarSerializer(serializers.Serializer):
    """Cuerpo de POST /api/cierres/cerrar/."""
    solicitud = serializers.IntegerField()
    resultado = serializers.ChoiceField(choices=Cierre.Resultado.choices)
    observaciones = serializers.CharField(required=False, allow_blank=True)


class EnviarPadronSerializer(serializers.Serializer):
    """Cuerpo de POST /api/cierres/padron/: las solicitudes que se exportaron al Padrón Único."""
    solicitudes = serializers.ListField(child=serializers.IntegerField(), allow_empty=False)


class CertificadoSerializer(serializers.ModelSerializer):
    """HU-5.4-01 y HU-5.5-01: lo que regresa /api/certificados/ (archivo_firmado es la URL del PDF)."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    fecha_limite_entrega = serializers.DateField(read_only=True)
    estado = serializers.CharField(read_only=True)  # GENERADO, FORMALIZADO, ENTREGADO o VENCIDO

    class Meta:
        model = Certificado
        fields = ['solicitud', 'folio', 'numero', 'generado_el', 'firmantes', 'firmado_el', 'archivo_firmado',
                  'fecha_limite_entrega', 'enviado_el', 'estado']


class SolicitudIdSerializer(serializers.Serializer):
    """Cuerpo de POST /api/certificados/generar/ y /enviar/."""
    solicitud = serializers.IntegerField()


class FormalizarCertificadoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/certificados/formalizar/ (multipart). Al corregir, el PDF es opcional."""
    solicitud = serializers.IntegerField()
    firmantes = serializers.CharField(help_text='Uno por renglón: "Nombre · Cargo".')
    firmado_el = serializers.DateField()
    archivo_firmado = serializers.FileField(required=False, help_text='Certificado firmado (PDF).')
