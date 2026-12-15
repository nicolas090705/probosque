from rest_framework import serializers

from .models import Ministracion, Reintegro, Sancion, SoporteMinistracion


def url_absoluta(contexto, archivo):
    """URL completa del archivo (http://localhost:8000/media/...) o None si no hay archivo."""
    if not archivo:
        return None
    request = contexto.get('request')
    return request.build_absolute_uri(archivo.url) if request else archivo.url


class SoporteMinistracionSerializer(serializers.ModelSerializer):
    tipo_texto = serializers.CharField(source='get_tipo_display', read_only=True)

    class Meta:
        model = SoporteMinistracion
        fields = ['id', 'tipo', 'tipo_texto', 'archivo', 'cargado_el']


class MinistracionSerializer(serializers.ModelSerializer):
    """HU-4.1-01 a 4.1-04: una ministración con sus soportes y lo que falta para turnarla a Finanzas."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    folio_proyecto = serializers.CharField(source='solicitud.folio_proyecto', read_only=True)
    estado_texto = serializers.CharField(source='get_estado_display', read_only=True)
    forma_pago_texto = serializers.CharField(source='get_forma_pago_display', read_only=True)
    soportes = SoporteMinistracionSerializer(many=True, read_only=True)
    pendientes = serializers.SerializerMethodField()  # motivos que impiden turnarla (vacío = lista)

    class Meta:
        model = Ministracion
        fields = [
            'id', 'solicitud', 'folio', 'folio_proyecto', 'numero', 'de_total', 'esquema', 'monto', 'estado',
            'estado_texto', 'asignada_el', 'turnada_el', 'forma_pago', 'forma_pago_texto', 'importe', 'referencia',
            'pagada_el', 'comprobante', 'notificada_el', 'soportes', 'pendientes', 'justificacion_cheque', 'visto_bueno_cheque',
            'recibida', 'recibida_el', 'nota_recepcion',
        ]

    def get_pendientes(self, ministracion):
        return ministracion.revisar_turno() if ministracion.estado == Ministracion.Estado.PROGRAMADA else []


class AsignarEsquemaSerializer(serializers.Serializer):
    """Cuerpo de POST /api/ministraciones/asignar/"""
    solicitud = serializers.IntegerField()
    esquema = serializers.CharField(help_text='Clave del esquema, de /api/ministraciones/esquemas/?solicitud=<id>.')


class SubirSoporteSerializer(serializers.Serializer):
    """Cuerpo de POST /api/ministraciones/<id>/soportes/ (multipart)"""
    tipo = serializers.ChoiceField(choices=SoporteMinistracion.Tipo.choices)
    archivo = serializers.FileField(help_text='PDF, JPG o PNG.')


class RegistrarPagoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/ministraciones/<id>/pagar/ (multipart)"""
    forma_pago = serializers.ChoiceField(choices=Ministracion.FormaPago.choices)
    importe = serializers.DecimalField(max_digits=12, decimal_places=2)
    referencia = serializers.CharField(help_text='Número de cheque o clave de rastreo de la transferencia.')
    pagada_el = serializers.DateField()
    comprobante = serializers.FileField(help_text='Copia del cheque o comprobante del depósito (PDF).')
    justificacion_cheque = serializers.CharField(required=False, allow_blank=True, help_text='Plantaciones, solo con cheque.')
    visto_bueno_cheque = serializers.FileField(required=False, help_text='Plantaciones, solo con cheque (PDF).')


class ConfirmarPagoSerializer(serializers.Serializer):
    """Cuerpo de POST /api/ministraciones/<id>/confirmar/ (con el token de la persona beneficiaria)"""
    recibida = serializers.BooleanField()
    nota = serializers.CharField(required=False, allow_blank=True, help_text='Obligatoria si contesta que no lo recibió.')


class ReintegroSerializer(serializers.ModelSerializer):
    """HU-4.2-01 y HU-4.2-02: el requerimiento de reintegro con sus soportes (URLs)."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    folio_proyecto = serializers.CharField(source='solicitud.folio_proyecto', read_only=True)
    causa_texto = serializers.CharField(source='get_causa_display', read_only=True)
    soportes = serializers.SerializerMethodField()
    situacion = serializers.CharField(read_only=True)
    nombre = serializers.SerializerMethodField()

    def get_nombre(self, reintegro):
        s = reintegro.solicitud
        return ' '.join(filter(None, [s.nombres, s.primer_apellido, s.segundo_apellido]))

    class Meta:
        model = Reintegro
        fields = [
            'id', 'solicitud', 'folio', 'folio_proyecto', 'causa', 'causa_texto', 'motivo', 'importe',
            'plantas_no_establecidas', 'precio_planta',
            'banco', 'clabe', 'titular', 'notificado_el', 'bloqueo', 'determinacion', 'soportes',
            # Devolución y salida del Listado de Personas Beneficiarias Incumplidas
            'situacion', 'devuelto_el', 'comprobante_devolucion', 'exclusion_solicitada_el', 'escrito_exclusion',
            'exclusion_resuelta_el', 'exclusion_aprobada', 'acuerdo_exclusion', 'nombre',
        ]

    def get_soportes(self, reintegro):
        return [url_absoluta(self.context, s.archivo) for s in reintegro.soportes.all()]


class DevolucionSerializer(serializers.Serializer):
    """Cuerpo de POST /api/reintegros/<id>/devolucion/ (multipart)."""
    devuelto_el = serializers.DateField()
    comprobante = serializers.FileField(help_text='Comprobante del depósito (PDF, JPG o PNG).')


class SolicitarExclusionSerializer(serializers.Serializer):
    """Cuerpo de POST /api/reintegros/<id>/solicitar-exclusion/ (multipart)."""
    escrito = serializers.FileField(help_text='Escrito libre de la persona (PDF).')


class ResolverExclusionSerializer(serializers.Serializer):
    """Cuerpo de POST /api/reintegros/<id>/resolver-exclusion/ (multipart)."""
    aprobada = serializers.BooleanField()
    acuerdo = serializers.FileField(help_text='Acuerdo del Comité de Admisión y Seguimiento (PDF).')


class RegistrarReintegroSerializer(serializers.Serializer):
    """Cuerpo de POST /api/reintegros/ (multipart). "soportes" se repite una vez por archivo."""
    solicitud = serializers.IntegerField()
    causa = serializers.ChoiceField(choices=Reintegro.Causa.choices)
    motivo = serializers.CharField()
    importe = serializers.DecimalField(max_digits=12, decimal_places=2, required=False,
                                       help_text='No se manda en PLANTA_SIN_PLANTAR: se calcula piezas × precio.')
    plantas_no_establecidas = serializers.IntegerField(required=False, min_value=0)
    precio_planta = serializers.DecimalField(max_digits=8, decimal_places=2, required=False)
    banco = serializers.CharField()
    clabe = serializers.CharField()
    titular = serializers.CharField()
    bloqueo = serializers.BooleanField(default=False)
    determinacion = serializers.FileField(required=False, help_text='Determinación autorizada del bloqueo (PDF).')
    soportes = serializers.ListField(child=serializers.FileField(), required=False, help_text='Acuerdo del Comité, actas, etc. (al menos uno).')


class SancionSerializer(serializers.ModelSerializer):
    """N9 · Suspensión o baja. determinacion es la URL del acuerdo del Comité."""
    folio = serializers.CharField(source='solicitud.folio', read_only=True)
    vigente = serializers.BooleanField(read_only=True)
    bloquea = serializers.BooleanField(read_only=True)  # está en el Listado de Personas Beneficiarias Incumplidas

    class Meta:
        model = Sancion
        fields = ['id', 'solicitud', 'folio', 'tipo', 'causa', 'motivo', 'determinacion', 'fecha', 'hasta',
                  'levantada_el', 'nota_levantamiento', 'vigente', 'bloquea']
        read_only_fields = ['levantada_el', 'nota_levantamiento']


class LevantarSancionSerializer(serializers.Serializer):
    nota = serializers.CharField(help_text='Cómo subsanó la persona o cómo comprobó que cumplió.')
