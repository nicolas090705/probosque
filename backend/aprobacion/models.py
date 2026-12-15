# Módulo 2 · Aprobación (servicios 2.1 a 2.9)
# HU-2.3-01 (dictamen técnico), HU-2.4-01 (dictamen jurídico), HU-2.8-01 (formalización del contrato)
# y HU-2.9-01 (cuenta bancaria).
# La HU-2.1-01 (cotejo) usa los métodos de Solicitud.
import hashlib
import json
from datetime import date
from decimal import Decimal, InvalidOperation

from django.contrib.gis.db.models import PolygonField
from django.core.exceptions import ValidationError
from django.contrib.gis.db import models
from django.db import transaction
from django.utils import timezone

from registro.apoyos import (
    CONCEPTOS_PS, PRESERVACION, PROGRAMA_MFS, PROGRAMA_PS, PROGRAMA_RHF, POLIGONO_MINIMO_RHF, RFI_DOS, RFI_UNO,
    PS_MANTENIMIENTO, SOBREVIVENCIA_MINIMA_PS, SUPERFICIE_MINIMA_RHF, TARIFAS_RHF, concepto_ps, hectareas_rhf_del_formulario,
)
from registro.geo import leer_poligono_subido
from registro.models import Convocatoria, Documento, Solicitud
from registro.plazos import sumar_dias_habiles, ultimo_dia_habil_de_septiembre
from registro.validadores import clabe_valida

from . import criterios_mfs, criterios_ps, criterios_rhf


def pide_cuenta_mancomunada(solicitud):
    """RO MFS 8.1.1.2 VIII: un núcleo agrario de Manejo Forestal cobra en una cuenta mancomunada de sus autoridades."""
    return solicitud.convocatoria.programa.clave == PROGRAMA_MFS and solicitud.tipo_persona == 'Núcleo Agrario'


class CuentaBancaria(models.Model):
    """HU-2.9-01 · Datos bancarios que captura la persona beneficiaria para recibir el apoyo (N22).
    Se piden hasta que el Comité aprueba la solicitud (estado BENEFICIARIO), con la carátula del estado
    de cuenta como soporte. Una por solicitud: si la persona la corrige, se sobrescribe."""

    solicitud = models.OneToOneField(
        Solicitud,
        on_delete=models.PROTECT,
        related_name='cuenta_bancaria',
    )
    clabe = models.CharField(max_length=18)
    titular = models.CharField(max_length=200)
    banco = models.CharField(max_length=100, blank=True)
    estado_cuenta = models.FileField(upload_to='cuentas/%Y/%m/')  # carátula del estado de cuenta
    # RO MFS 8.1.1.2 VIII: los núcleos agrarios entregan además el contrato de la cuenta mancomunada
    contrato_mancomunado = models.FileField(upload_to='cuentas/%Y/%m/', blank=True)
    fecha_registro = models.DateField(default=timezone.localdate)

    FORMATOS_ESTADO_CUENTA = ('.pdf', '.jpg', '.jpeg', '.png')

    class Meta:
        verbose_name = 'cuenta bancaria'
        verbose_name_plural = 'cuentas bancarias'

    def __str__(self):
        return f'Cuenta de {self.solicitud}'

    def clean(self):
        if self.solicitud_id and self.solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError('Los datos bancarios se capturan después de que el Comité aprueba la solicitud.')
        if self.solicitud_id and Formalizacion.objects.filter(solicitud_id=self.solicitud_id).exists():
            # HU-2.8-01: ya forman parte del expediente del contrato formalizado
            raise ValidationError('Tu contrato ya se formalizó con esta cuenta. Para cambiarla acude a tu Delegación Regional.')
        errores = {}
        # Se acepta cualquier número (decisión del equipo): ya no se revisan los 18 dígitos ni el dígito de control
        if not (self.clabe or '').strip().isdigit():
            errores['clabe'] = 'Escribe el número de cuenta (solo números).'
        elif self.solicitud_id and es_ps(self.solicitud) and not clabe_valida(self.clabe.strip()):
            # Plantaciones sí la valida (necesidad 33 del programa: evitar pagos rechazados)
            errores['clabe'] = 'La CLABE debe tener 18 dígitos y un dígito de control válido. Cópiala de tu estado de cuenta.'
        if self.estado_cuenta and not self.estado_cuenta.name.lower().endswith(self.FORMATOS_ESTADO_CUENTA):
            errores['estado_cuenta'] = 'El estado de cuenta debe ser PDF, JPG o PNG.'
        if self.solicitud_id and pide_cuenta_mancomunada(self.solicitud):
            if not self.contrato_mancomunado:
                errores['contrato_mancomunado'] = ('Los núcleos agrarios entregan también el contrato donde la cuenta es '
                                                   'mancomunada entre sus autoridades (RO MFS 8.1.1.2 VIII).')
            elif not self.contrato_mancomunado.name.lower().endswith(self.FORMATOS_ESTADO_CUENTA):
                errores['contrato_mancomunado'] = 'El contrato de la cuenta debe ser PDF, JPG o PNG.'
        if errores:
            raise ValidationError(errores)


def hectareas(geometria):
    """Superficie de un polígono en hectáreas. Las coordenadas GPS (SRID 4326) están en grados,
    así que primero se pasa a la proyección oficial de México en metros (EPSG 6372, INEGI)."""
    metros = geometria.transform(6372, clone=True).area
    return Decimal(str(round(metros / 10_000, 2)))


def sobreposiciones_de(solicitud):
    """Folios de otras solicitudes (de cualquier programa) cuyo polígono se encima con este.
    PostGIS hace el filtro grueso (__intersects); luego se descartan los que solo comparten
    la orilla, que es normal entre predios vecinos (menos de 0.01 ha encimada)."""
    if not solicitud.poligono:
        return []
    candidatas = (
        Solicitud.objects.filter(poligono__intersects=solicitud.poligono)
        .exclude(pk=solicitud.pk)
        .exclude(estado=Solicitud.Estado.NO_FACTIBLE)
        .order_by('id')
    )
    return [
        otra.folio for otra in candidatas
        if hectareas(otra.poligono.intersection(solicitud.poligono)) >= Decimal('0.01')
    ]


# ---------- HU-2.2-01 · Capas geográficas (zonas especiales) ----------

class ZonaEspecial(models.Model):
    """Capa del SIG que PROBOSQUE carga una vez (comando `cargar_zonas`) para cruzarla con los predios.
    RO RHF, glosario: "Áreas elegibles: superficies determinadas por PROBOSQUE para focalizar los conceptos de
    apoyo"; RO RHF 8.1.2 i): Restauración Forestal Integral modalidad uno se prioriza dentro de ellas."""

    class Tipo(models.TextChoices):
        AREA_ELEGIBLE = 'AREA_ELEGIBLE', 'Área elegible del Programa'
        BOSQUE_DE_AGUA = 'BOSQUE_DE_AGUA', 'Bosque de Agua'
        ANP = 'ANP', 'Área Natural Protegida'
        ZONA_CRITICA = 'ZONA_CRITICA', 'Zona crítica'

    nombre = models.CharField(max_length=200)
    tipo = models.CharField(max_length=20, choices=Tipo.choices)
    geometria = models.MultiPolygonField(srid=4326)
    fuente = models.CharField(max_length=200, blank=True)  # de qué archivo salió

    class Meta:
        verbose_name = 'zona especial'
        verbose_name_plural = 'zonas especiales'
        ordering = ['tipo', 'nombre']

    def __str__(self):
        return f'{self.get_tipo_display()}: {self.nombre}'


def zonas_de(geometria, con_geometria=False):
    """Zonas especiales que toca un polígono, con las hectáreas encimadas. PostGIS filtra con __intersects
    y se descartan los roces de orilla (menos de 0.01 ha), igual que en las sobreposiciones."""
    if not geometria:
        return []
    resultado = []
    for zona in ZonaEspecial.objects.filter(geometria__intersects=geometria):
        ha = hectareas(zona.geometria.intersection(geometria))
        if ha >= Decimal('0.01'):
            fila = {'id': zona.id, 'nombre': zona.nombre, 'tipo': zona.tipo,
                    'tipo_texto': zona.get_tipo_display(), 'hectareas': str(ha)}
            if con_geometria:  # GeoJSON para dibujar la capa en el mapa
                fila['geometria'] = json.loads(zona.geometria.geojson)
            resultado.append(fila)
    return resultado


def en_area_elegible(geometria):
    """RO RHF 8.1.2 i): ¿el predio se encima con un área elegible cargada?"""
    return any(z['tipo'] == ZonaEspecial.Tipo.AREA_ELEGIBLE for z in zonas_de(geometria))


def dictamenes_requeridos(solicitud):
    """Qué dictámenes necesita una solicitud para ser factible. RO MFS 8.1.1.3, RO RHF 10.1 f) y RO PS 10.1 f):
    técnico y jurídico. Los demás programas, por ahora, solo el jurídico (su dictamen técnico aún no está en el
    sistema)."""
    if solicitud.convocatoria.programa.clave in (PROGRAMA_MFS, PROGRAMA_RHF, PROGRAMA_PS):
        return [Dictamen.Tipo.TECNICO, Dictamen.Tipo.JURIDICO]
    return [Dictamen.Tipo.JURIDICO]


def es_rhf(solicitud):
    return solicitud.convocatoria.programa.clave == PROGRAMA_RHF


def es_ps(solicitud):
    return solicitud.convocatoria.programa.clave == PROGRAMA_PS


def criterios_de(solicitud):
    """Listas de verificación del programa (visita de campo, dictamen técnico y jurídico): el módulo
    criterios_rhf o criterios_ps, que tienen la misma forma. None si el programa no usa visita de campo."""
    return {PROGRAMA_RHF: criterios_rhf, PROGRAMA_PS: criterios_ps}.get(solicitud.convocatoria.programa.clave)


def hectareas_pedidas(solicitud):
    """{concepto: hectáreas} que pidió en el formulario: lo más que se puede verificar en campo."""
    datos = solicitud.datos_programa or {}
    try:
        if es_ps(solicitud):
            clave, superficie = concepto_ps(datos)
            return {clave: superficie}
        return hectareas_rhf_del_formulario(datos)
    except ValueError:
        return {}  # solicitud anterior a las reglas del concepto


def nombre_concepto(concepto):
    if concepto in CONCEPTOS_PS:
        return f'{CONCEPTOS_PS[concepto][0]}. {CONCEPTOS_PS[concepto][1]}'
    return Concepto(concepto).label


# ---------- HU-2.2-01 · Visita técnica y evaluación espacial (Diagnóstico Técnico) ----------

class ZonaClimatica(models.TextChoices):
    """RO RHF 8.1.1.1 d) y 10.1 s): la zona climática cambia la sobrevivencia mínima y las plantas por hectárea."""
    TEMPLADA = 'TEMPLADA', 'Templada'
    CALIDA = 'CALIDA', 'Cálida'


class Concepto(models.TextChoices):
    """Conceptos de apoyo de Restauración (RO RHF 7.2)."""
    RFI_UNO = 'RFI_UNO', 'Restauración Forestal Integral · Modalidad uno'
    RFI_DOS = 'RFI_DOS', 'Restauración Forestal Integral · Modalidad dos'
    BOSQUES_AGUA = 'BOSQUES_AGUA', 'Bosques de agua'
    PRESERVACION = 'PRESERVACION', 'Preservación de reforestaciones establecidas'


def motivo_sin_diagnostico(s):
    """Por qué no se puede registrar (o corregir) el Diagnóstico Técnico de una solicitud, o '' si sí se puede.
    La pantalla lo muestra antes de que se llene el formulario, y clean() lo usa para rechazar."""
    if criterios_de(s) is None:
        return ('El Diagnóstico Técnico en el sistema es, por ahora, de Restauración Hidrológico-Forestal y de '
                'Plantaciones Sustentables.')
    if s.estado != Solicitud.Estado.EN_DICTAMEN:
        return (f'La visita se registra cuando la Delegación ya cotejó el expediente completo (RO 10.1 c). '
                f'La solicitud {s.folio} está "{s.get_estado_display()}".')
    if s.dictamenes.filter(tipo=Dictamen.Tipo.TECNICO).exists():
        return 'El Área Técnica ya emitió el dictamen técnico con este diagnóstico: ya no se modifica.'
    return ''


class DiagnosticoTecnico(models.Model):
    """HU-2.2-01 · Lo que el personal técnico de la Delegación Regional levanta en la visita al predio
    (RO RHF, glosario "Diagnóstico Técnico"; 8.1.7 b; 10.1 c y f): la poligonal medida en campo, la cobertura
    arbórea, la zona climática, la sobrevivencia (Preservación), las hectáreas que sí son aptas por concepto,
    la lista de criterios que se ven en campo y las fotografías como evidencia.
    Una por solicitud. Se puede corregir mientras el Área Técnica no emita el dictamen técnico.
    El resultado (factible o no) lo calcula el sistema con los criterios: la persona técnica no lo elige."""

    class Resultado(models.TextChoices):
        FACTIBLE = 'FACTIBLE', 'Factible'
        NO_FACTIBLE = 'NO_FACTIBLE', 'No factible'

    solicitud = models.OneToOneField(Solicitud, on_delete=models.PROTECT, primary_key=True, related_name='diagnostico')
    fecha_visita = models.DateField()
    tecnico = models.CharField(max_length=150, help_text='Nombre de la persona técnica que hizo la visita.')
    zona_climatica = models.CharField(max_length=10, choices=ZonaClimatica.choices)
    tipo_vegetacion = models.CharField(max_length=100)  # RO 7.2.1.2 b): la planta se da según el tipo de vegetación
    cobertura_arborea = models.DecimalField(max_digits=5, decimal_places=2, help_text='Porcentaje (0 a 100).')
    sobrevivencia = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True,
                                        help_text='Preservación (RHF) y concepto II (PS): porcentaje de sobrevivencia (0 a 100).')
    # Plantaciones, concepto II con menos del 50%: acuerdo del Comité que aprueba el apoyo (RO PS 9.4.3)
    acuerdo_sobrevivencia = models.FileField(upload_to='diagnosticos/acuerdos/%Y/', blank=True)
    # Levantamiento de la poligonal en campo (KML, KMZ, GeoJSON o Shapefile .zip). PostGIS guarda la geometría.
    archivo_poligono = models.FileField(upload_to='diagnosticos/poligonos/%Y/')
    poligono = models.MultiPolygonField(srid=4326, editable=False)
    superficie_poligono = models.DecimalField(max_digits=10, decimal_places=2, editable=False)
    # Lo que el solicitante declaró antes de la visita: se conserva para pintar las dos capas (declarado y campo)
    poligono_declarado = models.MultiPolygonField(srid=4326, null=True, blank=True, editable=False)
    respuestas = models.JSONField(default=dict, blank=True)  # {"SELECCION": {"b": true}, "PRIORIZACION": {...}}
    observaciones = models.TextField(blank=True)
    # Desviaciones: lo que en campo NO coincide con lo declarado (superficie, ubicación, vegetación...)
    desviaciones = models.TextField(blank=True)
    resultado = models.CharField(max_length=12, choices=Resultado.choices, editable=False)
    motivos = models.JSONField(default=list, blank=True, editable=False)  # criterios que no cumplió
    registrado_el = models.DateField(default=timezone.localdate, editable=False)

    class Meta:
        verbose_name = 'diagnóstico técnico'
        verbose_name_plural = 'diagnósticos técnicos'

    def __str__(self):
        return f'Diagnóstico técnico de {self.solicitud}'

    # ----- Datos que se derivan de otras tablas -----

    def hectareas_por_concepto(self):
        """{'BOSQUES_AGUA': Decimal('3.50'), ...} con las hectáreas verificadas mayores que cero."""
        return {s.concepto: s.hectareas for s in self.superficies.all() if s.hectareas > 0}

    def superficie_verificada(self):
        return sum(self.hectareas_por_concepto().values(), Decimal(0))

    def coincidencia(self):
        """Porcentaje del polígono declarado que cae dentro del levantado en campo (PostGIS intersection).
        100 = coinciden; None si no hay polígono declarado."""
        if not self.poligono_declarado or not self.poligono:
            return None
        declarado = hectareas(self.poligono_declarado)
        if not declarado:
            return None
        comun = hectareas(self.poligono_declarado.intersection(self.poligono))
        return round(float(comun) / float(declarado) * 100, 1)

    def plantas(self):
        """RO 10.1 s): {'por_ha': (min, max), 'hectareas', 'minimo', 'maximo'} o None si no lleva planta.
        En Plantaciones la planta no depende de la cobertura: sale de la tabla del 7.2 (Solicitud.planta)."""
        if es_ps(self.solicitud):
            return None
        hectareas = {c: ha for c, ha in self.hectareas_por_concepto().items() if TARIFAS_RHF[c][3]}
        por_ha = criterios_rhf.plantas_por_hectarea(self.cobertura_arborea, self.zona_climatica)
        if not hectareas or por_ha is None:
            return None
        total = sum(hectareas.values(), Decimal(0))
        return {'por_ha': por_ha, 'hectareas': total,
                'minimo': int(total * por_ha[0]), 'maximo': int(total * por_ha[1])}

    def respuestas_automaticas(self):
        """Lo que el sistema contesta solo con los datos medidos en campo (se usa aquí y en el dictamen técnico)."""
        if es_ps(self.solicitud):
            return self.respuestas_automaticas_ps()
        conceptos = self.hectareas_por_concepto()
        partes = list(self.poligono) if self.poligono else []
        poligonos_ok = all(hectareas(p) >= POLIGONO_MINIMO_RHF for p in partes)
        seleccion = {
            'a': self.cobertura_arborea is not None and self.cobertura_arborea <= 49,
            'c': self.superficie_verificada() >= SUPERFICIE_MINIMA_RHF and bool(partes) and poligonos_ok,
        }
        if PRESERVACION in conceptos:
            minima = criterios_rhf.SOBREVIVENCIA_MINIMA.get(self.zona_climatica)
            seleccion['d'] = self.sobrevivencia is not None and minima is not None and self.sobrevivencia >= minima
        # Las respuestas de campo también pasan al dictamen técnico, ya contestadas
        campo = criterios_rhf.de_campo()
        dadas = self.respuestas or {}
        resultado = {'SELECCION': {**{i: dadas.get('SELECCION', {}).get(i) for i in campo['SELECCION']}, **seleccion},
                     'PRIORIZACION': {i: dadas.get('PRIORIZACION', {}).get(i) for i in campo['PRIORIZACION']}}
        resultado['PRIORIZACION']['c'] = self.cobertura_arborea is not None and self.cobertura_arborea <= 30
        # Los de campo que no aplican a sus conceptos se quitan (por ejemplo, el inciso e de priorización)
        aplican = {clave: {c[0] for c in criterios_rhf.criterios_que_aplican(clave, list(conceptos))}
                   for clave in criterios_rhf.TABLAS_TECNICAS}
        return {clave: {i: v for i, v in valores.items() if i in aplican[clave]} for clave, valores in resultado.items()}

    def respuestas_automaticas_ps(self):
        """Plantaciones: el sistema contesta la superficie dentro del rango del concepto (RO PS 7.2) y el máximo
        de polígonos (criterio general 2); lo de campo pasa ya contestado al dictamen técnico."""
        conceptos = self.hectareas_por_concepto()
        verificada = self.superficie_verificada()
        partes = len(self.poligono) if self.poligono else 0
        maximo = criterios_ps.maximo_de_poligonos(verificada, self.solicitud.tipo_persona)
        campo = criterios_ps.de_campo()
        dadas = self.respuestas or {}
        resultado = {clave: {i: dadas.get(clave, {}).get(i) for i in campo[clave]} for clave in campo}
        resultado['SELECCION']['c'] = bool(conceptos) and all(
            criterios_ps.superficie_en_rango(c, ha) for c, ha in conceptos.items())
        resultado['SELECCION']['d'] = partes > 0 and (maximo is None or partes <= maximo)
        resultado['SELECCION']['h'] = bool(self.acuerdo_sobrevivencia) or (
            self.sobrevivencia is not None and self.sobrevivencia >= SOBREVIVENCIA_MINIMA_PS)
        aplican = {clave: {c[0] for c in criterios_ps.criterios_que_aplican(clave, list(conceptos))}
                   for clave in criterios_ps.TABLAS_TECNICAS}
        return {clave: {i: v for i, v in valores.items() if i in aplican[clave]} for clave, valores in resultado.items()}

    # ----- Reglas -----

    def clean(self):
        """Revisa los datos propios. Las superficies y las fotos se revisan en registrar_diagnostico()."""
        if not self.solicitud_id:
            return
        s = self.solicitud
        motivo = motivo_sin_diagnostico(s)
        if motivo:
            raise ValidationError(motivo)
        errores = {}
        if self.fecha_visita:
            if self.fecha_visita > timezone.localdate():
                errores['fecha_visita'] = 'La fecha de la visita no puede ser posterior a hoy.'
            elif self.fecha_visita < s.fecha_registro:
                errores['fecha_visita'] = f'La visita no puede ser anterior al registro de la solicitud ({s.fecha_registro:%d/%m/%Y}).'
        if self.cobertura_arborea is not None and not 0 <= self.cobertura_arborea <= 100:
            errores['cobertura_arborea'] = 'La cobertura arbórea es un porcentaje entre 0 y 100.'
        if self.sobrevivencia is not None and not 0 <= self.sobrevivencia <= 100:
            errores['sobrevivencia'] = 'La sobrevivencia es un porcentaje entre 0 y 100.'
        if not (self.tecnico or '').strip():
            errores['tecnico'] = 'Escribe el nombre de la persona técnica que hizo la visita.'
        if errores:
            raise ValidationError(errores)

    def calificar(self):
        """Calcula el resultado con los criterios de selección (RO 8.1.1.1) y guarda los motivos si no cumple."""
        criterios = criterios_de(self.solicitud)
        conceptos = list(self.hectareas_por_concepto())
        respuestas = {**(self.respuestas or {})}
        for clave, valores in self.respuestas_automaticas().items():
            respuestas[clave] = {**(respuestas.get(clave) or {}), **valores}
        motivos = []
        if not conceptos:
            motivos.append('Ninguna hectárea resultó apta para algún concepto de apoyo.')
        motivos += criterios.incumplidos('SELECCION', respuestas, conceptos)
        self.motivos = motivos
        self.resultado = self.Resultado.NO_FACTIBLE if motivos else self.Resultado.FACTIBLE


class VisitaProgramada(models.Model):
    """Plantaciones · Cita de la visita técnica al predio (necesidad 11; RO PS 8.1.7: la persona acude a la visita
    para delimitar el polígono). Una por solicitud: si cambia la fecha se reprograma y se vuelve a avisar."""
    solicitud = models.OneToOneField(Solicitud, on_delete=models.PROTECT, primary_key=True, related_name='visita_programada')
    fecha = models.DateField()
    hora = models.TimeField()
    lugar = models.CharField(max_length=200, help_text='Punto de encuentro.')
    tecnico = models.CharField(max_length=150)
    programada_el = models.DateField(default=timezone.localdate, editable=False)

    class Meta:
        ordering = ['fecha', 'hora']
        verbose_name = 'visita programada'
        verbose_name_plural = 'visitas programadas'

    def __str__(self):
        return f'Visita del {self.fecha:%d/%m/%Y} · {self.solicitud}'

    def clean(self):
        if not self.solicitud_id:
            return
        if not es_ps(self.solicitud):
            raise ValidationError('La agenda de visitas es del programa Plantaciones Sustentables.')
        if self.solicitud.estado != Solicitud.Estado.EN_DICTAMEN:
            raise ValidationError('La visita se programa cuando el expediente está completo y en dictaminación.')
        if DiagnosticoTecnico.objects.filter(solicitud_id=self.solicitud_id).exists():
            raise ValidationError('La visita ya se hizo: el Diagnóstico Técnico está registrado.')
        if self.fecha and self.fecha < timezone.localdate():
            raise ValidationError({'fecha': 'La visita se programa para hoy o una fecha posterior.'})


class SuperficieConcepto(models.Model):
    """Hectáreas que la Delegación verificó en campo para cada concepto (RO RHF 8.1.7 g: dato definitivo).
    Tabla aparte (y no cuatro columnas) porque los conceptos son una lista: cada fila es un concepto."""
    diagnostico = models.ForeignKey(DiagnosticoTecnico, on_delete=models.CASCADE, related_name='superficies')
    concepto = models.CharField(max_length=15, choices=Concepto.choices)
    hectareas = models.DecimalField(max_digits=10, decimal_places=2)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['diagnostico', 'concepto'], name='un_concepto_por_diagnostico')]
        verbose_name = 'superficie por concepto'
        verbose_name_plural = 'superficies por concepto'

    def __str__(self):
        return f'{self.get_concepto_display()}: {self.hectareas} ha'


FORMATOS_FOTO = ('.jpg', '.jpeg', '.png')


class EvidenciaDiagnostico(models.Model):
    """Fotografías de la visita de campo (evidencia del Diagnóstico Técnico)."""
    diagnostico = models.ForeignKey(DiagnosticoTecnico, on_delete=models.CASCADE, related_name='evidencias')
    foto = models.FileField(upload_to='diagnosticos/fotos/%Y/%m/')
    descripcion = models.CharField(max_length=200, blank=True)

    class Meta:
        verbose_name = 'evidencia del diagnóstico'
        verbose_name_plural = 'evidencias de diagnósticos'

    def clean(self):
        if self.foto and not self.foto.name.lower().endswith(FORMATOS_FOTO):
            raise ValidationError({'foto': 'Las evidencias deben ser fotografías JPG o PNG.'})


def registrar_diagnostico(solicitud, datos, superficies, fotos, archivo_poligono=None):
    """Crea o corrige el Diagnóstico Técnico con sus superficies y fotos, todo o nada.
    datos: campos de DiagnosticoTecnico · superficies: {concepto: Decimal} · fotos: [archivo, ...]
    En una corrección las fotos y el polígono son opcionales: si no llegan, se conservan los anteriores."""
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    nuevo = diagnostico is None
    if nuevo:
        diagnostico = DiagnosticoTecnico(solicitud=solicitud)
    for campo, valor in datos.items():
        setattr(diagnostico, campo, valor)

    errores = {}
    # 1) Poligonal levantada en campo: GDAL la lee antes de guardar nada
    if archivo_poligono is not None:
        try:
            poligono = leer_poligono_subido(archivo_poligono)
        except ValueError as error:
            raise ValidationError({'archivo_poligono': str(error)})
        archivo_poligono.seek(0)
        diagnostico.archivo_poligono = archivo_poligono
        diagnostico.poligono = poligono
        diagnostico.superficie_poligono = hectareas(poligono)
    elif nuevo:
        errores['archivo_poligono'] = 'Sube el levantamiento de la poligonal en campo (KML, KMZ, GeoJSON o Shapefile .zip).'

    # 2) Hectáreas por concepto: solo conceptos que pidió y sin pasar de lo que pidió ni del polígono medido
    criterios = criterios_de(solicitud)
    if criterios is None:
        raise ValidationError(motivo_sin_diagnostico(solicitud))
    pedidas = hectareas_pedidas(solicitud)
    for concepto, ha in superficies.items():
        if ha < 0:
            errores['superficies'] = 'Las hectáreas no pueden ser negativas.'
        elif ha > 0 and concepto not in pedidas:
            errores['superficies'] = f'La solicitud no pidió el concepto "{nombre_concepto(concepto)}".'
        elif ha > pedidas.get(concepto, 0):
            errores['superficies'] = (f'{nombre_concepto(concepto)}: verificaste {float(ha):g} ha pero solo pidió '
                                      f'{float(pedidas[concepto]):g} ha. No se puede apoyar más de lo solicitado.')
    suma = sum(superficies.values(), Decimal(0))
    if 'superficies' not in errores and diagnostico.poligono and suma > diagnostico.superficie_poligono:
        errores['superficies'] = (f'Las hectáreas verificadas ({float(suma):g} ha) no caben en el polígono medido '
                                  f'({float(diagnostico.superficie_poligono):g} ha).')
    if superficies.get(PRESERVACION, 0) > 0 and diagnostico.sobrevivencia is None:
        errores['sobrevivencia'] = 'Preservación: mide el porcentaje de sobrevivencia de la reforestación (RO 8.1.1.1 d).'

    if superficies.get(PS_MANTENIMIENTO, 0) > 0 and diagnostico.sobrevivencia is None:
        errores['sobrevivencia'] = ('Mantenimiento: mide el porcentaje de sobrevivencia de la plantación; de él depende la '
                                    'planta que se repone (RO PS 7.2, concepto II).')
    if diagnostico.acuerdo_sobrevivencia and not diagnostico.acuerdo_sobrevivencia.name.lower().endswith('.pdf'):
        errores['acuerdo_sobrevivencia'] = 'El acuerdo del Comité debe ser un PDF.'

    # 3) Lista de verificación de campo: todo contestado
    conceptos = [c for c, ha in superficies.items() if ha > 0]
    campo = criterios.de_campo()
    respuestas = {clave: {i: v for i, v in ((diagnostico.respuestas or {}).get(clave) or {}).items() if i in campo[clave]}
                  for clave in campo}
    diagnostico.respuestas = respuestas
    sin = []
    for clave, incisos in campo.items():
        aplican = {c[0] for c in criterios.criterios_que_aplican(clave, conceptos)}
        sin += [f'{criterios.TABLAS[clave]["titulo"]}: inciso {i}' for i in incisos
                if i in aplican and not isinstance(respuestas[clave].get(i), bool)]
    if sin:
        errores['respuestas'] = ['Contesta Sí o No en toda la lista de campo. Faltan:', *sin]

    # 4) Evidencia: al menos una fotografía de la visita
    for foto in fotos:
        if not foto.name.lower().endswith(FORMATOS_FOTO):
            errores['fotos'] = f'{foto.name}: las evidencias deben ser fotografías JPG o PNG.'
    if nuevo and not fotos:
        errores['fotos'] = 'Adjunta al menos una fotografía de la visita como evidencia.'
    if errores:
        raise ValidationError(errores)
    diagnostico.full_clean(exclude=['poligono', 'superficie_poligono', 'resultado', 'archivo_poligono'])

    with transaction.atomic():
        diagnostico.resultado = DiagnosticoTecnico.Resultado.FACTIBLE  # provisional: se califica con las superficies
        diagnostico.save()
        diagnostico.superficies.all().delete()
        for concepto, ha in superficies.items():
            if ha > 0:
                SuperficieConcepto.objects.create(diagnostico=diagnostico, concepto=concepto, hectareas=ha)
        for foto in fotos:
            EvidenciaDiagnostico.objects.create(diagnostico=diagnostico, foto=foto)
        diagnostico.calificar()
        diagnostico.save(update_fields=['resultado', 'motivos'])
        # La poligonal de campo es la definitiva: el mapa y el cruce de sobreposiciones ya la usan
        if archivo_poligono is not None:
            if diagnostico.poligono_declarado is None and solicitud.poligono:
                diagnostico.poligono_declarado = solicitud.poligono  # se guarda una sola vez: lo original
                diagnostico.save(update_fields=['poligono_declarado'])
            solicitud.poligono = diagnostico.poligono
            solicitud.ubicacion = diagnostico.poligono.centroid
            solicitud.save(update_fields=['poligono', 'ubicacion'])
        texto = 'factible' if diagnostico.resultado == DiagnosticoTecnico.Resultado.FACTIBLE else 'NO factible'
        solicitud.anotar(
            f'La Delegación Regional {"registró" if nuevo else "corrigió"} el Diagnóstico Técnico de la visita del '
            f'{diagnostico.fecha_visita:%d/%m/%Y}: {float(diagnostico.superficie_verificada()):g} ha verificadas, '
            f'resultado {texto}.' + (f' Motivos: {"; ".join(diagnostico.motivos)}' if diagnostico.motivos else ''),
            evento='DIAGNOSTICO_REGISTRADO',
        )
    return diagnostico


class Dictamen(models.Model):
    """N11 y N14: dictamen técnico (HU-2.3-01, por ahora solo MFS) y jurídico (HU-2.4-01).
    Una solicitud es factible cuando tiene favorables TODOS sus dictámenes requeridos;
    con uno solo desfavorable pasa a no factible."""

    class Tipo(models.TextChoices):
        TECNICO = 'TECNICO', 'Técnico'
        JURIDICO = 'JURIDICO', 'Jurídico'

    class Resultado(models.TextChoices):
        FAVORABLE = 'FAVORABLE', 'Favorable (procedente)'
        DESFAVORABLE = 'DESFAVORABLE', 'Desfavorable (no procedente)'

    # PROTECT: una solicitud con dictamen no se puede borrar
    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='dictamenes')
    tipo = models.CharField(max_length=10, choices=Tipo.choices, default=Tipo.JURIDICO)
    resultado = models.CharField(max_length=12, choices=Resultado.choices)
    observaciones = models.TextField(blank=True)  # fundamento: escrituras, actas, requisitos legales
    fecha = models.DateField(default=timezone.localdate, editable=False)

    # ---- Solo el dictamen técnico (HU-2.3-01, RO MFS 8.1.1.3 inciso a) ----
    # Las calcula el sistema con PostGIS; no se capturan
    superficie_total = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True, editable=False)
    sobreposiciones = models.JSONField(default=list, blank=True, editable=False)  # folios encimados
    puntaje = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True, editable=False)
    # Las captura el área técnica
    superficie_arbolada = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    evaluacion = models.JSONField(default=dict, blank=True)  # {"ETF": {"1": true, "2": false, ...}}
    # Área que el área técnica dibujó en el mapa al revisar (MedirArea.jsx). La persona solicitante la ve sobre su predio.
    area_trazada = PolygonField(srid=4326, null=True, blank=True)

    class Meta:
        ordering = ['-fecha', '-id']
        verbose_name = 'dictamen'
        verbose_name_plural = 'dictámenes'

    def __str__(self):
        return f'{self.get_tipo_display()} {self.get_resultado_display().lower()} · {self.solicitud}'

    def clean(self):
        if not self.solicitud_id:
            return  # el error "este campo es obligatorio" ya lo da el serializer
        if self.tipo not in dictamenes_requeridos(self.solicitud):
            raise ValidationError({'tipo': 'El dictamen técnico de este programa todavía no está en el sistema; por ahora '
                                           'solo Manejo Forestal Sustentable, Restauración y Plantaciones lo tienen.'})
        if self.solicitud.estado != Solicitud.Estado.EN_DICTAMEN:
            raise ValidationError(
                f'Solo se dictaminan expedientes completos. La solicitud {self.solicitud.folio} '
                f'está "{self.solicitud.get_estado_display()}".'
            )
        if self._state.adding and self.solicitud.dictamenes.filter(tipo=self.tipo).exists():
            raise ValidationError(f'La solicitud {self.solicitud.folio} ya tiene dictamen {self.get_tipo_display().lower()}.')
        if self.resultado == self.Resultado.DESFAVORABLE and not self.observaciones.strip():
            raise ValidationError({'observaciones': 'Un dictamen desfavorable debe explicar el motivo.'})
        if self.area_trazada is not None:
            if self.tipo != self.Tipo.TECNICO:
                raise ValidationError({'area_trazada': 'Solo el dictamen técnico lleva un área trazada en el mapa.'})
            if self.area_trazada.num_coords < 4 or not self.area_trazada.valid:
                raise ValidationError({'area_trazada': 'El área trazada debe tener al menos 3 puntos y sus orillas no deben cruzarse.'})
        if self.tipo == self.Tipo.TECNICO:
            self.evaluar_tecnico()
        elif criterios_de(self.solicitud) is not None:
            self.evaluar_juridico_rhf()

    # ---------- HU-2.3-01 · Dictamen técnico ----------

    def evaluar_tecnico(self):
        if es_rhf(self.solicitud):
            return self.evaluar_tecnico_rhf()
        if es_ps(self.solicitud):
            return self.evaluar_tecnico_ps()
        return self.evaluar_tecnico_mfs()

    def evaluar_tecnico_ps(self):
        """Plantaciones (RO PS 10.1 f y glosario "Dictamen Técnico Forestal"): el Área responsable del Programa
        opina con lo que levantó el técnico de la Delegación (Diagnóstico Técnico Forestal) y lo que ve en gabinete
        y en el SIG. El puntaje de priorización (RO 8.1.2) sale de aquí; con un criterio de selección en "No" el
        dictamen no puede ser favorable. Las sobreposiciones se guardan como dato: en un mantenimiento es normal
        que el predio coincida con la plantación apoyada en años anteriores."""
        diagnostico = DiagnosticoTecnico.objects.filter(solicitud=self.solicitud).first()
        if diagnostico is None:
            raise ValidationError('Primero la Delegación Regional registra el Diagnóstico Técnico de la visita de campo '
                                  '(HU-2.2-02): el dictamen técnico se emite con base en él (RO PS 10.1 f).')
        conceptos = list(diagnostico.hectareas_por_concepto())
        self.superficie_total = hectareas(diagnostico.poligono) if diagnostico.poligono else None
        self.sobreposiciones = sobreposiciones_de(self.solicitud)
        self.superficie_arbolada = None

        evaluacion = {clave: dict((self.evaluacion or {}).get(clave) or {}) for clave in criterios_ps.TABLAS_TECNICAS}
        for clave, valores in diagnostico.respuestas_automaticas().items():
            evaluacion[clave].update(valores)  # lo de campo y lo del sistema pisa lo que mande la pantalla
        pendientes = criterios_ps.faltantes(criterios_ps.TABLAS_TECNICAS, evaluacion, conceptos)
        if pendientes:
            raise ValidationError({'evaluacion': ['Contesta Sí o No en todos los criterios. Faltan:', *pendientes]})
        self.evaluacion = evaluacion
        self.puntaje = criterios_ps.puntaje_priorizacion(evaluacion, conceptos)

        no_cumple = criterios_ps.incumplidos('SELECCION', evaluacion, conceptos)
        if not conceptos:
            no_cumple.insert(0, 'Ninguna hectárea resultó apta en la visita de campo.')
        if self.resultado == self.Resultado.FAVORABLE and no_cumple:
            raise ValidationError({'evaluacion': [
                'No cumple un criterio de selección obligatorio (RO 8.1.1.1 y 7.2): el dictamen debe ser desfavorable.',
                *no_cumple,
            ]})

    def evaluar_tecnico_rhf(self):
        """Restauración (RO RHF 10.1 f): el Área Técnica revisa el Diagnóstico Técnico que hizo la Delegación
        y lo completa con lo que se ve en gabinete y en el SIG. El sistema llena lo que ya sabe (diagnóstico y
        PostGIS) y no deja emitir favorable si un criterio de selección está en "No"."""
        diagnostico = DiagnosticoTecnico.objects.filter(solicitud=self.solicitud).first()
        if diagnostico is None:
            raise ValidationError('Primero la Delegación Regional registra el Diagnóstico Técnico de la visita de campo '
                                  '(HU-2.2-01): el dictamen técnico se emite con base en él (RO RHF, glosario).')
        conceptos = list(diagnostico.hectareas_por_concepto())
        poligono = diagnostico.poligono
        self.superficie_total = hectareas(poligono) if poligono else None
        self.sobreposiciones = sobreposiciones_de(self.solicitud)
        self.superficie_arbolada = None  # en RHF no se usa: cuenta la cobertura arbórea del diagnóstico

        # Lo que contesta el sistema pisa lo que mande la pantalla
        evaluacion = {clave: dict((self.evaluacion or {}).get(clave) or {}) for clave in criterios_rhf.TABLAS_TECNICAS}
        for clave, valores in diagnostico.respuestas_automaticas().items():
            evaluacion[clave].update(valores)
        evaluacion['SELECCION']['s'] = not self.sobreposiciones
        evaluacion['PRIORIZACION']['i'] = en_area_elegible(poligono)  # HU-2.2-01: cruce con la capa (PostGIS)

        pendientes = criterios_rhf.faltantes(criterios_rhf.TABLAS_TECNICAS, evaluacion, conceptos)
        if pendientes:
            raise ValidationError({'evaluacion': ['Contesta Sí o No en todos los criterios. Faltan:', *pendientes]})
        self.evaluacion = evaluacion
        self.puntaje = criterios_rhf.puntaje_priorizacion(evaluacion, conceptos)

        no_cumple = criterios_rhf.incumplidos('SELECCION', evaluacion, conceptos)
        if self.resultado == self.Resultado.FAVORABLE and no_cumple:
            raise ValidationError({'evaluacion': [
                'No cumple un criterio de selección obligatorio (RO 8.1.1.1): el dictamen debe ser desfavorable.',
                *no_cumple,
            ]})

    def evaluar_juridico_rhf(self):
        """Restauración (RO RHF 10.1 b): la Unidad Jurídica contesta la lista de requisitos legales. El inciso f
        (Listado de Incumplidos y reintegros pendientes) lo contesta el sistema con los reintegros con bloqueo."""
        from finanzas.models import baja_que_bloquea, bloqueo_de  # import aquí: finanzas importa este archivo
        s = self.solicitud
        # Restauración y Plantaciones (RO PS 10.1 b) usan la misma revisión, cada una con su lista
        criterios = criterios_de(s)
        conceptos = list(hectareas_pedidas(s))
        evaluacion = {'JURIDICA': dict((self.evaluacion or {}).get('JURIDICA') or {})}
        evaluacion['JURIDICA'][getattr(criterios, 'CRITERIO_BLOQUEO', 'f')] = (
            bloqueo_de(s.correo, s.nombres, s.primer_apellido, s.segundo_apellido) is None
            and baja_que_bloquea(s.correo, s.nombres, s.primer_apellido, s.segundo_apellido) is None)
        pendientes = criterios.faltantes(['JURIDICA'], evaluacion, conceptos)
        if pendientes:
            raise ValidationError({'evaluacion': ['Contesta Sí o No en todos los requisitos. Faltan:', *pendientes]})
        self.evaluacion = evaluacion
        no_cumple = criterios.incumplidos('JURIDICA', evaluacion, conceptos)
        if self.resultado == self.Resultado.FAVORABLE and no_cumple:
            raise ValidationError({'evaluacion': [
                'No cumple un requisito legal obligatorio: el dictamen jurídico debe ser desfavorable.', *no_cumple,
            ]})

    def evaluar_tecnico_mfs(self):
        """Calcula lo que le toca al sistema (superficie total, sobreposiciones, puntaje)
        y revisa lo que capturó el área técnica. Se llama en clean() y otra vez en save()."""
        datos = self.solicitud.datos_programa or {}
        poligono = self.solicitud.poligono

        # 1) Superficie total del polígono y sobreposiciones con otros predios (PostGIS)
        self.superficie_total = hectareas(poligono) if poligono else None
        self.sobreposiciones = sobreposiciones_de(self.solicitud)

        # 2) Superficie arbolada: la mide el área técnica; obligatoria si pidió estudios técnicos
        if criterios_mfs.pide_estudio_tecnico(datos) and self.superficie_arbolada is None:
            raise ValidationError({'superficie_arbolada': 'Escribe la superficie arbolada del predio (ha).'})
        if self.superficie_arbolada is not None:
            if self.superficie_arbolada < 0:
                raise ValidationError({'superficie_arbolada': 'La superficie arbolada no puede ser negativa.'})
            if self.superficie_total is not None and self.superficie_arbolada > self.superficie_total:
                raise ValidationError({'superficie_arbolada': (
                    f'La superficie arbolada no puede ser mayor que la del polígono ({self.superficie_total} ha).'
                )})

        # 3) Tabla de criterios: "no tiene sobreposición" la contesta PostGIS, las demás el área técnica
        tablas = criterios_mfs.tablas_de(datos)
        evaluacion = {clave: dict((self.evaluacion or {}).get(clave) or {}) for clave in tablas}
        tabla, numero = criterios_mfs.CRITERIO_SOBREPOSICION
        if tabla in evaluacion and poligono:
            evaluacion[tabla][str(numero)] = not self.sobreposiciones
        pendientes = criterios_mfs.faltantes(tablas, evaluacion)
        if pendientes:
            raise ValidationError({'evaluacion': ['Contesta Sí o No en todos los criterios. Faltan:', *pendientes]})
        self.evaluacion = evaluacion
        _, self.puntaje = criterios_mfs.puntaje(tablas, evaluacion)

        # 4) Superficie mínima de las RO: por debajo no puede ser favorable
        minima = criterios_mfs.superficie_minima(datos)
        if (self.resultado == self.Resultado.FAVORABLE and minima is not None
                and self.superficie_arbolada is not None and self.superficie_arbolada <= minima):
            raise ValidationError({'superficie_arbolada': (
                f'El Programa de Manejo Forestal solo se apoya en más de {minima} ha arboladas (RO 7.2): '
                'el dictamen debe ser desfavorable.'
            )})

    def desglose(self):
        """Criterios de priorización con los puntos que suma cada uno, para que el Comité vea de dónde sale el
        puntaje (HU-2.5-01). [{criterio, texto, cumple, puntos}]. Vacío si no es dictamen técnico.
          RHF y PS: cada criterio de priorización cumplido suma 1 (las RO no les dan puntos, 8.1.2).
          MFS: los puntos de Sí o No de la tabla de las RO MFS 8.1.1.3."""
        if self.tipo != self.Tipo.TECNICO or not self.evaluacion:
            return []
        criterios = criterios_de(self.solicitud)
        if criterios is not None:  # Restauración y Plantaciones
            diagnostico = DiagnosticoTecnico.objects.filter(solicitud=self.solicitud).first()
            conceptos = list(diagnostico.hectareas_por_concepto()) if diagnostico else []
            dadas = self.evaluacion.get('PRIORIZACION') or {}
            return [
                {'criterio': f'8.1.2 {c[0]})', 'texto': c[1], 'cumple': dadas.get(c[0]) is True,
                 'puntos': 1 if dadas.get(c[0]) is True else 0}
                for c in criterios.criterios_que_aplican('PRIORIZACION', conceptos)
            ]
        filas = []
        for clave, respuestas in self.evaluacion.items():
            tabla = criterios_mfs.TABLAS.get(clave)
            if not tabla:
                continue
            for n, texto, si, no in tabla['criterios']:
                cumple = bool((respuestas or {}).get(str(n)))
                filas.append({'criterio': f'{clave} {n}', 'texto': texto, 'cumple': cumple, 'puntos': si if cumple else no})
        return filas

    # ---------- Efecto en la solicitud ----------

    def nota_historial(self):
        area = 'El área técnica' if self.tipo == self.Tipo.TECNICO else 'La Unidad Jurídica'
        texto = f'{area} emitió dictamen {self.get_tipo_display().lower()} {"favorable" if self.resultado == self.Resultado.FAVORABLE else "desfavorable"}.'
        if self.tipo == self.Tipo.TECNICO and self.puntaje is not None:
            texto += f' Puntaje{" de priorización" if criterios_de(self.solicitud) is not None else ""}: {self.puntaje} de 100.'
        if self.observaciones.strip():
            texto += f' Observaciones: {self.observaciones.strip()}'
        return texto

    def save(self, *args, **kwargs):
        nuevo = self._state.adding
        if nuevo and self.tipo == self.Tipo.TECNICO:
            self.evaluar_tecnico()  # el serializer validó otra copia: aquí se recalcula sobre la que se guarda
        elif nuevo and criterios_de(self.solicitud) is not None:
            self.evaluar_juridico_rhf()
        # atomic: o se guardan el dictamen Y el cambio de estado, o ninguno de los dos
        with transaction.atomic():
            super().save(*args, **kwargs)
            if not nuevo:
                return
            nota = self.nota_historial()
            if self.resultado == self.Resultado.DESFAVORABLE:
                self.solicitud.cambiar_estado(Solicitud.Estado.NO_FACTIBLE, f'{nota} Pasa al listado de no factibles.')
                return
            favorables = set(self.solicitud.dictamenes.filter(resultado=self.Resultado.FAVORABLE).values_list('tipo', flat=True))
            faltan = [t for t in dictamenes_requeridos(self.solicitud) if t not in favorables]
            if faltan:
                # Todavía falta el otro dictamen: el estado no cambia, solo se anota
                pendiente = ' y '.join(self.Tipo(t).label.lower() for t in faltan)
                self.solicitud.anotar(f'{nota} Falta el dictamen {pendiente}.')
            else:
                self.solicitud.cambiar_estado(
                    Solicitud.Estado.JURIDICO_FAVORABLE,
                    f'{nota} Ya cuenta con todos sus dictámenes favorables: pasa al listado de factibles.',
                )


class Listado(models.Model):
    """HU-2.5-01 · Listado de una convocatoria (uno por convocatoria).
    Mientras se trabaja guarda el techo presupuestal y los montos capturados a mano (programas sin cálculo
    automático). Al aprobarse guarda la foto del listado definitivo (filas, comprometido y disponible), para que
    se vea igual aunque después cambien los datos. Antes vivía en el navegador del Comité (localStorage)."""

    convocatoria = models.OneToOneField(
        Convocatoria, on_delete=models.CASCADE, primary_key=True, related_name='listado'
    )
    techo = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    montos = models.JSONField(default=dict, blank=True)  # {id de solicitud: monto capturado}
    aprobado_el = models.DateField(null=True, blank=True)
    comprometido = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    disponible = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    filas = models.JSONField(default=list, blank=True)  # foto del listado definitivo
    # Sesión del Comité que aprobó el listado (RO 9.4.2): fecha, lugar, asistencia y quórum. Con ella se arma el
    # acta en PDF. La revisa aprobacion/comite.py:revisar_sesion() antes de aprobar.
    sesion = models.JSONField(default=dict, blank=True)

    def __str__(self):
        return f'Listado de {self.convocatoria}'

    @property
    def aprobado(self):
        return self.aprobado_el is not None

    def clean(self):
        if self.techo is not None and self.techo < 0:
            raise ValidationError({'techo': 'El techo presupuestal no puede ser negativo.'})
        if self.aprobado:
            if self.techo is None:
                raise ValidationError({'techo': 'Captura el techo presupuestal antes de aprobar el listado.'})
            # Suficiencia presupuestal: lo comprometido no puede pasar del techo
            if self.comprometido is not None and self.comprometido > self.techo:
                raise ValidationError(
                    {'comprometido': f'Lo aprobado (${self.comprometido:,.2f}) rebasa el techo presupuestal (${self.techo:,.2f}).'}
                )


# Cada programa llama distinto a su campo de superficie (igual que superficieSolicitada() del frontend)
CAMPOS_SUPERFICIE = ['superficie', 'superficieTotal', 'superficieConvocatoriaEstatal', 'superficiePredio']


def superficie_solicitada(solicitud):
    """Hectáreas que pidió la solicitud, o None si su programa no la captura."""
    for campo in CAMPOS_SUPERFICIE:
        try:
            ha = Decimal(str((solicitud.datos_programa or {}).get(campo)))
        except (InvalidOperation, ValueError):
            continue
        if ha > 0:
            return ha
    return None


# ---------- RO RHF 8.1.1.2 (último párrafo) y 8.1.9 b num. 4 · PTRFI actualizado ----------
DIAS_PTRFI = 10  # días hábiles después de que se le notifica que es persona beneficiaria


def ptrfi_actualizado(solicitud):
    """Restauración Forestal Integral: si la superficie asignada (la verificada en campo, RO 8.1.7 g) es distinta a la
    solicitada, la persona beneficiaria ajusta su PTRFI y lo entrega en 10 días hábiles; con él se elabora el contrato.
    None si no aplica. Si aplica: {'solicitadas', 'asignadas', 'fecha_limite', 'entregado'}."""
    if not es_rhf(solicitud) or solicitud.estado != Solicitud.Estado.BENEFICIARIO or not solicitud.fecha_aprobacion_comite:
        return None
    try:
        pedidas = hectareas_rhf_del_formulario(solicitud.datos_programa or {})
    except ValueError:
        return None
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    verificadas = diagnostico.hectareas_por_concepto() if diagnostico else {}
    solicitadas = sum((pedidas.get(c, Decimal(0)) for c in (RFI_UNO, RFI_DOS)), Decimal(0))
    asignadas = sum((verificadas.get(c, Decimal(0)) for c in (RFI_UNO, RFI_DOS)), Decimal(0))
    if not asignadas or asignadas == solicitadas:
        return None
    return {
        'solicitadas': float(solicitadas), 'asignadas': float(asignadas),
        'fecha_limite': sumar_dias_habiles(solicitud.fecha_aprobacion_comite, DIAS_PTRFI),
        'entregado': solicitud.documentos.filter(tipo=Documento.TIPO_PTRFI_ACTUALIZADO).exists(),
    }


def motivo_ptrfi(solicitud):
    """Qué falta para elaborar el contrato por el PTRFI actualizado, o '' si no aplica o ya se entregó."""
    ptrfi = ptrfi_actualizado(solicitud)
    if ptrfi is None or ptrfi['entregado']:
        return ''
    return (f'Falta el PTRFI actualizado: se asignaron {ptrfi["asignadas"]:g} ha de Restauración Forestal Integral y '
            f'se pidieron {ptrfi["solicitadas"]:g}. La persona beneficiaria lo entrega a más tardar el '
            f'{ptrfi["fecha_limite"]:%d/%m/%Y} desde "Mis solicitudes"; con él se elabora el contrato (RO RHF 8.1.1.2). '
            'Si no lo entrega sin causa justificada, el Comité puede darla de baja (RO RHF 8.1.9 b num. 4).')


class Contrato(models.Model):
    """HU-2.7-01 · Contrato de adhesión que estructura y valida la Unidad Jurídica (uno por solicitud).
    El PDF no se guarda: se arma con la plantilla (frontend) a partir de estos datos y los de la solicitud.
    Antes vivía en el navegador de Jurídico (localStorage)."""

    solicitud = models.OneToOneField(
        Solicitud, on_delete=models.CASCADE, primary_key=True, related_name='contrato'
    )
    superficie = models.DecimalField(max_digits=10, decimal_places=2)  # hectáreas aprobadas
    fundamento = models.TextField()
    generado_el = models.DateField(default=timezone.localdate)
    validado_el = models.DateField(null=True, blank=True)  # listo para formalización (HU-2.8-01)

    def __str__(self):
        return f'Contrato de {self.solicitud}'

    def clean(self):
        if self.solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError('Solo se estructura el contrato de personas beneficiarias (aprobadas por el Comité).')
        if self.superficie is None or self.superficie <= 0:
            raise ValidationError({'superficie': 'Captura la superficie aprobada en hectáreas (mayor que cero).'})
        # RO RHF 8.1.7 g): la superficie verificada en campo es el dato definitivo que se asienta en el contrato
        diagnostico = DiagnosticoTecnico.objects.filter(solicitud=self.solicitud).first() if es_rhf(self.solicitud) else None
        if diagnostico is not None:
            verificada = diagnostico.superficie_verificada()
            if self.superficie != verificada:
                raise ValidationError({'superficie': (
                    f'La superficie del contrato debe ser la verificada en campo: {float(verificada):g} ha '
                    '(RO 8.1.7 g, Diagnóstico Técnico).'
                )})
        maxima = superficie_solicitada(self.solicitud)
        if maxima is not None and self.superficie > maxima:
            raise ValidationError({'superficie': f'La superficie aprobada no puede ser mayor que la solicitada ({float(maxima):g} ha).'})
        if not (self.fundamento or '').strip():
            raise ValidationError({'fundamento': 'Escribe el fundamento legal aplicable.'})
        ptrfi = motivo_ptrfi(self.solicitud)  # Restauración Forestal Integral con superficie ajustada
        if ptrfi:
            raise ValidationError(ptrfi)


def fecha_envio_contrato(solicitud):
    """Fecha (date) del primer envío del contrato de adhesión al beneficiario, o None si no se ha enviado.
    La vista enviar-contrato (HU-2.7-01) lo anota en el historial con evento CONTRATO_ENVIADO."""
    for entrada in solicitud.historial:
        if entrada.get('evento') == 'CONTRATO_ENVIADO':
            return date.fromisoformat(entrada['fecha'])
    return None


class FirmaContrato(models.Model):
    """HU-2.8-01 · La persona beneficiaria firma su contrato de adhesión desde su cuenta, con un botón.
    Se crea al enviar el contrato (HU-2.7-01) con la copia del PDF que se mandó por correo; al firmar se guardan
    la fecha y hora y una huella SHA-256 (del PDF, el folio, el número y la hora) como constancia de que firmó
    ESE documento. Es una firma electrónica simple: si PROBOSQUE pide e.firma (FIEL), queda por definir.
    La Instancia Ejecutora la ve en Formalización como "firmado por la persona beneficiaria"."""

    solicitud = models.OneToOneField(Solicitud, on_delete=models.CASCADE, primary_key=True, related_name='firma_contrato')
    numero = models.CharField(max_length=40)
    contrato = models.FileField(upload_to='contratos/enviados/%Y/', blank=True)  # vacío en contratos enviados antes
    enviado_el = models.DateTimeField(default=timezone.now)
    firmado_comite_el = models.DateTimeField(null=True, blank=True)  # el contrato se genera ya firmado por el Comité
    firmado_el = models.DateTimeField(null=True, blank=True)  # firma de la persona beneficiaria
    huella = models.CharField(max_length=64, blank=True)
    # Segunda persona beneficiaria (si la designó): firma desde la misma cuenta, con su propio botón
    firmado_segunda_el = models.DateTimeField(null=True, blank=True)
    huella_segunda = models.CharField(max_length=64, blank=True)
    # Modelo del documento (el mismo JSON que React convierte en PDF): con él, al firmar, se vuelve a generar
    # el contrato con el sello electrónico de quien firma. Vacío en contratos enviados antes de este cambio.
    modelo = models.JSONField(null=True, blank=True)
    # El contrato con las firmas electrónicas que ya tiene (Comité + persona beneficiaria + segunda persona)
    contrato_firmado = models.FileField(upload_to='contratos/firmados/%Y/', blank=True)

    class Meta:
        verbose_name = 'firma de contrato'
        verbose_name_plural = 'firmas de contratos'

    def __str__(self):
        return f'Firma del contrato {self.numero}'

    TITULAR, SEGUNDA = 'TITULAR', 'SEGUNDA'

    def firmar(self, como=TITULAR):
        """Firma la persona beneficiaria (TITULAR) o la segunda persona beneficiaria (SEGUNDA), en cualquier orden.
        Lanza ValidationError si no se puede."""
        if self.solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError('Solo las personas beneficiarias firman el contrato de adhesión.')
        segunda = como == self.SEGUNDA
        if segunda and not self.solicitud.segunda_persona:
            raise ValidationError('La solicitud no tiene segunda persona beneficiaria designada.')
        campo_fecha, campo_huella = ('firmado_segunda_el', 'huella_segunda') if segunda else ('firmado_el', 'huella')
        anterior = getattr(self, campo_fecha)
        if anterior:
            quien = 'La segunda persona beneficiaria ya firmó' if segunda else 'Ya firmaste tu contrato'
            raise ValidationError(f'{quien} el {timezone.localtime(anterior):%d/%m/%Y a las %H:%M}.')
        momento = timezone.now()
        contenido = b''
        if self.contrato:
            with self.contrato.open('rb') as archivo:
                contenido = archivo.read()
        # La huella incluye quién firma: así la de la titular y la de la segunda persona son distintas
        sello = f'{self.solicitud.folio}|{self.numero}|{como}|{momento.isoformat()}'.encode()
        setattr(self, campo_fecha, momento)
        setattr(self, campo_huella, hashlib.sha256(contenido + sello).hexdigest())
        self.save(update_fields=[campo_fecha, campo_huella])


class Formalizacion(models.Model):
    """HU-2.8-01 · La Instancia Ejecutora registra la formalización del contrato de adhesión: la fecha en que
    se firmó, el contrato firmado (soporte) y la fecha límite para cumplir las obligaciones. Los datos bancarios
    que capturó el beneficiario (HU-2.9-01) son parte de los soportes: sin ellos no se formaliza.
    Es un modelo aparte de Contrato porque el Comité puede enviar el contrato sin que Jurídica lo haya guardado."""

    solicitud = models.OneToOneField(
        Solicitud, on_delete=models.CASCADE, primary_key=True, related_name='formalizacion'
    )
    firmado_el = models.DateField()
    contrato_firmado = models.FileField(upload_to='contratos/firmados/%Y/')
    fecha_limite_obligaciones = models.DateField()
    registrada_el = models.DateField(default=timezone.localdate)
    # Si se firmó después de los 10 días hábiles (RO MFS 8.1.9.2 e): la causa justificada que lo explica
    causa_firma_tardia = models.TextField(blank=True)

    class Meta:
        verbose_name = 'formalización de contrato'
        verbose_name_plural = 'formalizaciones de contratos'

    def __str__(self):
        return f'Formalización de {self.solicitud}'

    def clean(self):
        solicitud = self.solicitud
        if solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError('Solo se formaliza el contrato de personas beneficiarias (aprobadas por el Comité).')
        envio = fecha_envio_contrato(solicitud)
        if envio is None:
            raise ValidationError('Primero envía el contrato de adhesión al beneficiario (pantalla "Contratos de adhesión").')
        if not CuentaBancaria.objects.filter(solicitud=solicitud).exists():
            raise ValidationError(
                'El beneficiario todavía no captura sus datos bancarios (CLABE y estado de cuenta). '
                'Son parte de los soportes del contrato.'
            )
        errores = {}
        if self.firmado_el:
            if self.firmado_el > timezone.localdate():
                errores['firmado_el'] = 'La fecha de firma no puede ser posterior a hoy.'
            elif self.firmado_el < envio:
                errores['firmado_el'] = f'La fecha de firma no puede ser anterior al envío del contrato ({envio:%d/%m/%Y}).'
            elif (solicitud.fecha_limite_firma and self.firmado_el > solicitud.fecha_limite_firma
                  and not (self.causa_firma_tardia or '').strip()):
                errores['causa_firma_tardia'] = (
                    f'Se firmó después del plazo de 10 días hábiles ({solicitud.fecha_limite_firma:%d/%m/%Y}). '
                    'Escribe la causa justificada; sin ella procede la baja (RO 8.1.9.2 e).')
        if self.firmado_el and self.fecha_limite_obligaciones and self.fecha_limite_obligaciones <= self.firmado_el:
            errores['fecha_limite_obligaciones'] = 'La fecha límite de las obligaciones debe ser posterior a la firma.'
        elif (self.firmado_el and self.fecha_limite_obligaciones
              and solicitud.convocatoria.programa.clave == PROGRAMA_PS):
            # RO PS 7.2, criterio general 5: las actividades concluyen a más tardar el último día hábil de septiembre
            tope = ultimo_dia_habil_de_septiembre(self.firmado_el)
            if self.fecha_limite_obligaciones > tope:
                errores['fecha_limite_obligaciones'] = (
                    f'En Plantaciones Sustentables las actividades concluyen a más tardar el último día hábil '
                    f'de septiembre ({tope:%d/%m/%Y}), RO 7.2 criterio general 5.'
                )
        if self.contrato_firmado and not self.contrato_firmado.name.lower().endswith('.pdf'):
            errores['contrato_firmado'] = 'El contrato firmado debe ser un PDF.'
        if errores:
            raise ValidationError(errores)


# ---------- HU-2.5-01 · Criterios de priorización del listado (RO 8.1.2) ----------

class Priorizacion(models.Model):
    """Criterios de priorización que marca el Comité para una solicitud factible (ver priorizacion.py).
    El puntaje ordena el listado preliminar: del más alto al más bajo y, si empatan, la que se registró antes.
    Solo aplica a los programas con REGLA 'CRITERIOS'; MFS usa el dictamen técnico y Restauración la fecha."""

    solicitud = models.OneToOneField(Solicitud, on_delete=models.CASCADE, primary_key=True, related_name='priorizacion')
    respuestas = models.JSONField(default=dict)  # {"a": "SI", "1": "TEMPLADO", ...}
    puntaje = models.DecimalField(max_digits=6, decimal_places=2, editable=False)
    evaluada_el = models.DateField(default=timezone.localdate)

    class Meta:
        verbose_name = 'priorización'
        verbose_name_plural = 'priorizaciones'

    def __str__(self):
        return f'Priorización {self.puntaje} · {self.solicitud}'

    def clean(self):
        from . import priorizacion
        solicitud = self.solicitud
        programa = solicitud.convocatoria.programa.clave
        if priorizacion.regla_de(programa) != 'CRITERIOS':
            raise ValidationError(priorizacion.EXPLICACION[priorizacion.regla_de(programa)])
        if solicitud.estado != Solicitud.Estado.JURIDICO_FAVORABLE:
            raise ValidationError('Solo se priorizan las solicitudes factibles que están en el listado preliminar.')
        listado = Listado.objects.filter(convocatoria_id=solicitud.convocatoria_id).first()
        if listado and listado.aprobado:
            raise ValidationError('El listado definitivo ya está aprobado: los criterios ya no se cambian.')
        respuestas = self.respuestas if isinstance(self.respuestas, dict) else {}
        faltan = priorizacion.faltantes(programa, respuestas)
        if faltan:
            raise ValidationError({'respuestas': f'Contesta todos los criterios. Faltan {len(faltan)}: {faltan[0]}'})

    def save(self, *args, **kwargs):
        from . import priorizacion
        self.puntaje = priorizacion.puntaje(self.solicitud.convocatoria.programa.clave, self.respuestas)
        super().save(*args, **kwargs)


# ---------- N21 · Sustitución de personas beneficiarias (RO MFS 10.2) ----------

def siguiente_en_espera_ps(convocatoria, disponible):
    """Plantaciones: la solicitud factible con más puntaje de priorización cuyo apoyo cabe en lo disponible; si
    empatan, la que se registró primero (RO PS 8.1.2 g). None si ninguna cabe."""
    en_espera = (Solicitud.objects.filter(convocatoria=convocatoria, estado=Solicitud.Estado.JURIDICO_FAVORABLE)
                 .select_related('convocatoria__programa').prefetch_related('dictamenes'))
    candidatas = []
    for s in en_espera:
        total = Decimal(str((s.apoyo or {}).get('total', 0)))
        if not 0 < total <= disponible:
            continue
        puntaje = next((d.puntaje for d in s.dictamenes.all() if d.tipo == Dictamen.Tipo.TECNICO), None)
        candidatas.append((-(puntaje if puntaje is not None else Decimal(-1)), s.fecha_registro, s.pk, s))
    return min(candidatas)[3] if candidatas else None


class Sustitucion(models.Model):
    """El Comité aprueba una sustitución:
    SEGUNDA (10.2 a): la segunda persona beneficiaria asume el programa con carta poder notariada; la solicitud,
      su folio y sus pagos siguen igual, solo cambia quién la representa.
    LISTA_ESPERA (10.2 b): una persona dada de baja (o que desistió) deja su lugar a una solicitud factible
      de la misma convocatoria que no alcanzó presupuesto. El monto sale de lo que la baja ya no cobró.
    Por definir (10.2 c): la "temporada de actividades" de cada concepto, que la RO no fija."""

    class Tipo(models.TextChoices):
        SEGUNDA = 'SEGUNDA', 'La segunda persona beneficiaria asume el programa (10.2 a)'
        LISTA_ESPERA = 'LISTA_ESPERA', 'Entra una solicitud de la lista de espera (10.2 b)'

    tipo = models.CharField(max_length=12, choices=Tipo.choices)
    sale = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='sustituciones')
    entra = models.OneToOneField(Solicitud, on_delete=models.PROTECT, null=True, blank=True, related_name='sustituye')
    nueva_titular = models.CharField(max_length=200, blank=True)  # SEGUNDA
    monto = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)  # LISTA_ESPERA
    acuerdo = models.FileField(upload_to='sustituciones/%Y/')  # carta poder notariada (a) o acuerdo del Comité (b)
    fecha = models.DateField(default=timezone.localdate)

    class Meta:
        ordering = ['-fecha', '-id']
        verbose_name = 'sustitución'
        verbose_name_plural = 'sustituciones'

    def __str__(self):
        return f'{self.get_tipo_display()} · {self.sale}'

    def liberado(self):
        """Lo que la persona dada de baja ya no va a cobrar: monto aprobado menos lo ya pagado."""
        from finanzas.models import total_pagado  # aquí adentro: finanzas importa este archivo
        return (self.sale.monto_aprobado or Decimal(0)) - total_pagado(self.sale)

    def clean(self):
        if not self.sale_id:
            return
        errores = {}
        if not self.acuerdo:
            errores['acuerdo'] = 'Adjunta el documento (PDF): carta poder notariada o acuerdo del Comité.'
        elif not self.acuerdo.name.lower().endswith('.pdf'):
            errores['acuerdo'] = 'El documento debe ser un PDF.'
        if self.tipo == self.Tipo.SEGUNDA:
            if self.sale.estado != Solicitud.Estado.BENEFICIARIO:
                raise ValidationError('La segunda persona beneficiaria solo asume un programa vigente (persona beneficiaria).')
            if not (self.nueva_titular or '').strip():
                errores['nueva_titular'] = 'Escribe el nombre de la segunda persona beneficiaria que asume el programa.'
            self.entra, self.monto = None, None
        else:
            if self.sale.estado != Solicitud.Estado.BAJA:
                raise ValidationError('Solo se sustituye a una persona dada de baja (o que desistió) del programa.')
            if Sustitucion.objects.filter(sale_id=self.sale_id, tipo=self.Tipo.LISTA_ESPERA).exclude(pk=self.pk).exists():
                raise ValidationError(f'El lugar de {self.sale.folio} ya se asignó a otra solicitud.')
            if not self.entra_id:
                raise ValidationError({'entra': 'Elige la solicitud de la lista de espera que entra.'})
            if (self.entra.convocatoria_id != self.sale.convocatoria_id
                    or self.entra.estado != Solicitud.Estado.JURIDICO_FAVORABLE):
                raise ValidationError({'entra': 'Debe ser una solicitud factible (lista de espera) de la misma convocatoria.'})
            if self.monto is None or self.monto <= 0:
                errores['monto'] = 'Captura el monto del apoyo de la solicitud que entra.'
            elif self.monto > self.liberado():
                errores['monto'] = (f'No alcanza: la baja liberó ${self.liberado():,.2f} '
                                    f'(monto aprobado menos lo ya pagado).')
            elif es_ps(self.sale):
                # Necesidad 31 de Plantaciones: la reasignación respeta el orden de prelación (RO PS 8.1.2 y 10.2)
                primera = siguiente_en_espera_ps(self.sale.convocatoria, self.liberado())
                if primera is not None and primera.pk != self.entra_id:
                    errores['entra'] = (f'Se respeta el orden de prelación: sigue {primera.folio}, la de mayor prioridad '
                                        'de la lista de espera que cabe en el monto liberado (RO PS 8.1.2 y 10.2).')
            self.nueva_titular = ''
        if errores:
            raise ValidationError(errores)
