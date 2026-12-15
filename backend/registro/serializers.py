# Un serializer traduce entre JSON (lo que viaja por la API) y los modelos de Django.
# Es como el paso de validar req.body y armar la respuesta res.json() en Express, pero declarativo.
import json
import os

from django.core.exceptions import ObjectDoesNotExist, ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import Convocatoria, Documento, Programa, Solicitud, solicitud_en_tramite


class ReglasDelModeloMixin:
    """DRF no ejecuta Model.clean(). Este mixin lo llama para que las reglas vivan
    en un solo lugar (models.py) y apliquen igual en la API y en el admin."""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        instancia = self.instance or self.Meta.model()  # objeto existente (PATCH) o uno nuevo (POST)
        for campo, valor in attrs.items():
            setattr(instancia, campo, valor)
        try:
            instancia.clean()
        except DjangoValidationError as error:
            # Se convierte el error de Django en un error 400 de la API
            raise serializers.ValidationError(
                getattr(error, 'message_dict', {'non_field_errors': error.messages})
            )
        return attrs


class ProgramaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Programa
        fields = ['id', 'clave', 'siglas', 'nombre']


class ConvocatoriaSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    # El frontend manda el programa por su clave ("guardabosques"), no por su id
    programa = serializers.SlugRelatedField(slug_field='clave', queryset=Programa.objects.all())
    programa_nombre = serializers.CharField(source='programa.nombre', read_only=True)
    ejercicio = serializers.IntegerField(read_only=True)
    estado = serializers.CharField(read_only=True)  # proxima / abierta / cerrada (servicio 1.1)
    total_solicitudes = serializers.IntegerField(source='solicitudes.count', read_only=True)

    class Meta:
        model = Convocatoria
        fields = [
            'id', 'programa', 'programa_nombre', 'ejercicio', 'fecha_apertura', 'fecha_clausura',
            'texto', 'archivo_convocatoria', 'reglas_operacion', 'fecha_publicacion', 'estado', 'total_solicitudes',
        ]
        read_only_fields = ['fecha_publicacion']

    def validate(self, attrs):
        if self.instance is None and not attrs.get('archivo_convocatoria'):
            raise serializers.ValidationError(
                {'archivo_convocatoria': 'Debes subir el archivo de la convocatoria.'}
            )
        return super().validate(attrs)


class DocumentoSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    # El mixin ejecuta Documento.clean(): ahí se valida que el polígono SIG se pueda leer
    nombre = serializers.SerializerMethodField()

    class Meta:
        model = Documento
        fields = ['id', 'solicitud', 'tipo', 'archivo', 'nombre', 'fecha_carga']

    def get_nombre(self, documento) -> str:
        """Solo el nombre del archivo, sin la carpeta: 'curp.pdf'."""
        return os.path.basename(documento.archivo.name)


class SolicitudSerializer(ReglasDelModeloMixin, serializers.ModelSerializer):
    programa = serializers.CharField(source='convocatoria.programa.clave', read_only=True)
    documentos = DocumentoSerializer(many=True, read_only=True)  # los archivos ya cargados
    limite_aviso_faltantes = serializers.DateField(read_only=True)  # propiedades del modelo (plazos)
    fecha_limite_dictamen = serializers.DateField(read_only=True)
    fecha_limite_firma = serializers.DateField(read_only=True)  # 10 días hábiles tras la aprobación del Comité
    # Monto del apoyo calculado con las RO (por ahora solo Manejo Forestal Sustentable). No se captura.
    apoyo = serializers.JSONField(read_only=True)
    # Plantaciones: piezas de planta que corresponden según la tabla del 7.2 de sus RO (tope de los vales)
    planta = serializers.JSONField(read_only=True)
    # Dictámenes ya emitidos (técnico y jurídico), para saber cuál falta y mostrar el puntaje técnico
    dictamenes = serializers.SerializerMethodField()
    # Hectáreas que mide el polígono que subió el solicitante. Sirve para compararlas con las declaradas
    # (ventanilla y visita de campo): el polígono oficial lo levanta la Delegación en campo (RO RHF 10.1 c y f).
    superficie_poligono = serializers.SerializerMethodField()
    # HU-2.5-01: puntaje que ordena el listado (RO 8.1.2) y de dónde sale
    prioridad = serializers.SerializerMethodField()
    # RO RHF 8.1.1.2: PTRFI actualizado que debe entregar la persona beneficiaria (null si no aplica)
    ptrfi_actualizado = serializers.SerializerMethodField()

    class Meta:
        model = Solicitud
        fields = [
            'id', 'folio', 'convocatoria', 'programa',
            'tipo_persona', 'nombres', 'primer_apellido', 'segundo_apellido',
            'telefono', 'correo', 'delegacion', 'municipio', 'poligono', 'ubicacion',
            'datos_programa', 'origen', 'estado', 'fecha_registro', 'limite_subsanacion',
            'limite_aviso_faltantes', 'fecha_limite_dictamen', 'fecha_limite_firma', 'historial', 'documentos', 'apoyo',
            'folio_proyecto', 'monto_aprobado', 'fecha_aprobacion_comite', 'dictamenes', 'prioridad',
            'superficie_poligono', 'ptrfi_actualizado', 'planta',
        ]
        # El estado solo cambia con las acciones (aceptar, rechazar, dictaminar...), nunca editándolo directo.
        # El polígono se llena al subir el archivo SIG.
        read_only_fields = ['estado', 'limite_subsanacion', 'poligono']

    def get_superficie_poligono(self, solicitud) -> float | None:
        if not solicitud.poligono:
            return None
        # Las coordenadas GPS están en grados: se pasan a la proyección oficial de México en metros (EPSG 6372)
        return round(solicitud.poligono.transform(6372, clone=True).area / 10_000, 2)

    def get_dictamenes(self, solicitud) -> list:
        """[{tipo, resultado, puntaje, fecha, area_trazada, area_trazada_ha}] · related_name='dictamenes'.
        area_trazada: el área que dibujó el área técnica al revisar (GeoJSON), para mostrarla sobre el predio."""
        from aprobacion.models import hectareas  # aquí adentro: aprobacion importa registro
        return [
            {'tipo': d.tipo, 'resultado': d.resultado, 'fecha': d.fecha,
             'puntaje': float(d.puntaje) if d.puntaje is not None else None,
             'desglose': d.desglose(),  # puntos por criterio: el Comité ve cómo se suma el puntaje
             'area_trazada': json.loads(d.area_trazada.geojson) if d.area_trazada else None,
             'area_trazada_ha': float(hectareas(d.area_trazada)) if d.area_trazada else None}
            for d in solicitud.dictamenes.all()
        ]

    def get_ptrfi_actualizado(self, solicitud) -> dict | None:
        """{solicitadas, asignadas, fecha_limite, entregado} o None (ver aprobacion.models.ptrfi_actualizado)."""
        from aprobacion.models import ptrfi_actualizado  # aquí adentro: aprobacion importa registro
        return ptrfi_actualizado(solicitud)

    def get_prioridad(self, solicitud) -> dict:
        """{regla, puntaje}: regla DICTAMEN_TECNICO (MFS), CRITERIOS o FECHA (ver aprobacion/priorizacion.py).
        puntaje es null mientras no se evalúa (o siempre, si la regla es FECHA)."""
        from aprobacion.priorizacion import regla_de  # aquí adentro: aprobacion importa registro
        regla = regla_de(solicitud.convocatoria.programa.clave)
        puntaje = None
        if regla == 'DICTAMEN_TECNICO':
            puntaje = next((d.puntaje for d in solicitud.dictamenes.all() if d.tipo == 'TECNICO'), None)
        elif regla == 'CRITERIOS':
            try:
                puntaje = solicitud.priorizacion.puntaje
            except ObjectDoesNotExist:
                pass
        return {'regla': regla, 'puntaje': float(puntaje) if puntaje is not None else None}

    def validate(self, attrs):
        """Al registrar (en línea o en ventanilla) una persona no puede tener otra solicitud en trámite en el mismo
        ejercicio: ni en la misma convocatoria ni en otra."""
        attrs = super().validate(attrs)
        activa = solicitud_en_tramite(Solicitud(**attrs)) if self.instance is None else None
        if activa:
            # Sin folio ni programa: quien escribe el nombre o el correo de otra persona no debe enterarse de su trámite
            raise serializers.ValidationError(
                'Ya hay una solicitud en trámite con tus datos en este ejercicio: no se puede aplicar a dos convocatorias. '
                'Consulta cómo va con el folio de tu acuse en "Consultar mi solicitud".')
        return attrs

    def validate_datos_programa(self, datos):
        if not isinstance(datos, dict):
            raise serializers.ValidationError('Debe ser un objeto JSON, por ejemplo {"superficie": 12}.')
        # La CLABE de la persona se acepta con cualquier número (ya no se revisa el dígito de control)
        return datos

