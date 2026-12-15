# Módulo 5 · Cierre (servicios 5.1 a 5.5)
#   HU-5.2-01 Verificación técnica final       → VerificacionFinal (la registra y firma la Delegación Regional)
#   HU-5.1-01 Cierre de expediente e informe    → Cierre + expediente_de() + informe_estadistico() (Instancia Ejecutora)
#   HU-5.3-01 Envío al Padrón Único             → Cierre.padron_enviado_el (Instancia Ejecutora)
#   HU-5.4-01 Certificado de graduación         → Certificado (se genera con la plantilla del frontend)
#   HU-5.5-01 Formalización y distribución      → Certificado: firmas, PDF firmado, plazo y envío
# Todo cuelga de Solicitud, igual que los módulos 2 a 4. Las reglas viven en clean().
# El orden es: verificación final que cumple → cierre CONCLUIDO → padrón y certificado.
# Restauración Hidrológico-Forestal agrega a la verificación la superficie trabajada, su porcentaje y el ajuste
# de la segunda ministración, y no lleva certificado (ver la sección "Restauración" abajo).
import hashlib
import hmac
import json
from datetime import timezone as dt_timezone
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Sum
from django.utils import timezone

from aprobacion.models import DiagnosticoTecnico, es_ps, es_rhf
from finanzas.models import Ministracion, SoporteMinistracion
from registro.apoyos import PROGRAMA_MFS, RFI_UNO
from registro.models import Solicitud
from registro.plazos import sumar_dias_habiles, ultimo_dia_habil
from seguimiento.models import Reporte, es_pdf, formalizacion_de

# Por definir con PROBOSQUE: las RO no fijan el plazo para entregar el certificado. Se cuenta desde que se genera.
PLAZO_ENTREGA_CERTIFICADO = 10  # días hábiles


def requiere_beneficiario_formalizado(solicitud, que):
    if solicitud.estado != Solicitud.Estado.BENEFICIARIO:
        raise ValidationError(f'{que} solo aplica a personas beneficiarias (aprobadas por el Comité).')
    if formalizacion_de(solicitud) is None:
        raise ValidationError(f'{que} necesita el contrato de adhesión formalizado (HU-2.8-01).')


# ---------- Restauración Hidrológico-Forestal (RO RHF 2026) ----------
# La RO RHF pide medir en campo cuánta superficie se trabajó y pagar con ese porcentaje:
#   7.2.1 a 7.2.3  la segunda ministración (30%) se paga "a la conclusión de las actividades comprometidas en el
#                  Contrato de Adhesión, o en su caso la parte proporcional del porcentaje realizado".
#   10.1 u y 8.1.9 c num. 4   solo se aceptan ajustes de 70% o más de la superficie asignada; con menos, procede el
#                  reintegro. 8.1.9 b num. 15: la superficie no trabajada se cancela.
#   10.1 n y t     la Delegación verifica en todos los predios después del aviso de término y entrega el formato
#                  de verificación 10 días hábiles después de la fecha límite de las actividades.
#   8.2            graduación = dar por concluido el apoyo "o en su caso el ajuste respectivo" (no hay certificado).
PORCENTAJE_MINIMO_RHF = Decimal('70')
CIEN = Decimal('100')
CENTAVO = Decimal('0.01')

# Lo que revisa la Delegación en la visita final de Restauración (además de la superficie trabajada).
# Las actividades de cada concepto: RFI modalidad uno solo obras de conservación de suelos del PTRFI (7.2.1.1 b);
# modalidad dos reforestación y 2 alternas (7.2.1.2 c); Bosques de agua reforestación y 1 alterna (7.2.2 c);
# Preservación replante y 2 alternas (7.2.3 c).
COMPROMISO_OBLIGATORIA_RHF = ('Realizó la actividad obligatoria de su concepto: reforestación, replante u obras de '
                              'conservación de suelos y captación de agua del PTRFI (RO 7.2.1 a 7.2.3)')
COMPROMISO_ALTERNAS_RHF = ('Realizó las actividades alternas del contrato: una en Bosques de agua y dos en Restauración '
                           'Integral modalidad dos y en Preservación (RO 7.2.1.2 c, 7.2.2 c y 7.2.3 c)')
COMPROMISO_POLIGONOS_RHF = 'Los trabajos están dentro de los polígonos dictaminados como procedentes (RO 8.1.7 h, 8.1.8 j y 10.1 u)'
COMPROMISO_DENSIDAD_RHF = ('Respetó el área mínima que requiere la planta y las densidades de reforestación del '
                           'ecosistema (RO 8.1.8 g y 10.1 u)')
COMPROMISO_PLANTA_RHF = 'La planta que entregó PROBOSQUE quedó establecida en el predio (RO 8.1.7 k y 8.1.9 c num. 5)'


def conceptos_rhf(solicitud):
    """Conceptos con hectáreas verificadas en la visita de campo (HU-2.2-01); vacío si no hubo visita."""
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    return set(diagnostico.hectareas_por_concepto()) if diagnostico else set()


def compromisos_rhf(solicitud):
    """Textos que debe revisar la verificación final de Restauración. Las alternas y la densidad no aplican si
    solo hay Restauración Integral modalidad uno (obras de suelo, sin planta); la planta, si no se entregó."""
    conceptos = conceptos_rhf(solicitud)
    con_planta = not conceptos or conceptos - {RFI_UNO}
    lista = [COMPROMISO_OBLIGATORIA_RHF]
    if con_planta:
        lista.append(COMPROMISO_ALTERNAS_RHF)
    lista.append(COMPROMISO_POLIGONOS_RHF)
    if con_planta:
        lista.append(COMPROMISO_DENSIDAD_RHF)
    if solicitud.vales_planta.filter(entregado_el__isnull=False).exists():
        lista.append(COMPROMISO_PLANTA_RHF)
    return lista


def superficie_asignada_rhf(solicitud):
    """Hectáreas del contrato (HU-2.7-01). Si Jurídica no lo guardó, la superficie verificada en campo, que es la
    que se asienta en el contrato (RO 8.1.7 g). None si no hay ninguna."""
    contrato = getattr(solicitud, 'contrato', None)
    if contrato is not None:
        return contrato.superficie
    diagnostico = DiagnosticoTecnico.objects.filter(solicitud=solicitud).first()
    verificada = diagnostico.superficie_verificada() if diagnostico else Decimal(0)
    return verificada or None


def fecha_limite_actividades(solicitud):
    """RO RHF 10.1 t): último día hábil de septiembre; de octubre si tiene Restauración Integral modalidad uno."""
    mes = 10 if RFI_UNO in conceptos_rhf(solicitud) else 9
    return ultimo_dia_habil(solicitud.convocatoria.ejercicio, mes)


def fecha_limite_verificacion(solicitud):
    """RO RHF 10.1 t): la Delegación entrega el formato de verificación 10 días hábiles después."""
    return sumar_dias_habiles(fecha_limite_actividades(solicitud), 10)


def primera_ministracion_rhf(solicitud):
    """Monto de la primera ministración (70%, RO 7.2): la asignada o, si todavía no hay esquema, el 70% del apoyo."""
    primera = solicitud.ministraciones.filter(numero=1).first()
    if primera is not None:
        return primera.monto
    return ((solicitud.monto_aprobado or Decimal(0)) * Decimal('0.70')).quantize(CENTAVO)


def sin_visitas_de_campo(solicitud):
    """Decisión del equipo: Manejo Forestal Sustentable no tiene visitas de campo (ni inspecciones de campo ni
    verificación técnica final). Su cumplimiento se comprueba con el entregable y el informe final."""
    return solicitud.convocatoria.programa.clave == PROGRAMA_MFS


def motivo_sin_verificacion(solicitud):
    """Por qué todavía no se puede registrar la verificación final, o '' si sí se puede. La pantalla lo muestra
    en lugar del formulario (diciendo quién sigue) y clean() lo usa para rechazar."""
    if sin_visitas_de_campo(solicitud):
        return ('Manejo Forestal Sustentable no tiene verificación en campo: el expediente se cierra con el entregable '
                'y el informe final.')
    if solicitud.estado != Solicitud.Estado.BENEFICIARIO:
        return 'La verificación final solo aplica a personas beneficiarias (aprobadas por el Comité).'
    if formalizacion_de(solicitud) is None:
        return 'Falta formalizar el contrato de adhesión (pantalla "Formalización", HU-2.8-01).'
    if Cierre.objects.filter(solicitud=solicitud).exists():
        return 'El expediente ya está cerrado: la verificación final ya no se cambia.'
    if not Reporte.objects.filter(solicitud=solicitud, tipo=Reporte.Tipo.FINAL).exists():
        if not es_rhf(solicitud):
            return 'La persona beneficiaria todavía no envía su informe final de actividades (HU-3.1-01).'
        # Restauración: la Delegación verifica TODOS los predios (RO RHF 10.1 n). Sin aviso de término se espera a
        # la fecha límite de las actividades (10.1 t); después se verifica de todos modos, para no dejarlo atorado.
        limite = fecha_limite_actividades(solicitud)
        if timezone.localdate() <= limite:
            return ('La persona beneficiaria todavía no avisa el término de sus actividades (informe final, RO RHF 10.1 t). '
                    'Lo envía desde "Mis solicitudes". Si no avisa, la Delegación verifica de todos modos después del '
                    f'{limite:%d/%m/%Y}, fecha límite de las actividades (RO RHF 10.1 n).')
    if es_rhf(solicitud) and superficie_asignada_rhf(solicitud) is None:
        return ('No hay superficie asignada con qué comparar: falta el contrato de la Unidad Jurídica (pantalla '
                '"Contratos", HU-2.7-01) o la visita de campo (HU-2.2-01).')
    return ''


def guia_verificacion(solicitud):
    """Lo que necesita la pantalla de la Delegación para la visita final (GET /api/verificaciones-finales/guia/).
    compromisos None = los del contrato de cada programa (los arma el frontend); en Restauración los da Django."""
    guia = {'programa': solicitud.convocatoria.programa.clave, 'motivo': motivo_sin_verificacion(solicitud),
            'compromisos': None}
    if not es_rhf(solicitud):
        return guia
    asignada = superficie_asignada_rhf(solicitud)
    guia.update({
        'compromisos': compromisos_rhf(solicitud),
        'superficie_asignada': float(asignada) if asignada is not None else None,
        'monto_aprobado': float(solicitud.monto_aprobado or 0),
        'primera_ministracion': float(primera_ministracion_rhf(solicitud)),
        'porcentaje_minimo': float(PORCENTAJE_MINIMO_RHF),
        'fecha_limite_actividades': fecha_limite_actividades(solicitud),
        'fecha_limite_verificacion': fecha_limite_verificacion(solicitud),
    })
    return guia


# ---------- HU-5.2-01 · Verificación técnica final ----------

class VerificacionFinal(models.Model):
    """Inspección final en campo que registra y firma la Delegación Regional. Revisa uno por uno los compromisos
    del contrato de adhesión; si todos se cumplen, el resultado es CUMPLE y el expediente se puede cerrar.
    Firma digital: al firmar se guarda un sello HMAC-SHA256 del contenido con la llave del servidor. Si alguien
    cambia un dato después (en la base o en el admin), el sello deja de coincidir (sello_valido = False).
    No sustituye a la e.firma del SAT; cuando PROBOSQUE la integre, solo cambia firmar()."""

    class Resultado(models.TextChoices):
        CUMPLE = 'CUMPLE', 'Cumple sus compromisos'
        NO_CUMPLE = 'NO_CUMPLE', 'No cumple sus compromisos'

    solicitud = models.OneToOneField(Solicitud, on_delete=models.PROTECT, primary_key=True, related_name='verificacion_final')
    fecha = models.DateField(help_text='Día de la visita de campo.')
    compromisos = models.JSONField(default=list, help_text='[{"texto": "...", "cumplido": true}] del contrato.')
    resultado = models.CharField(max_length=10, choices=Resultado.choices)
    observaciones = models.TextField(blank=True)
    acta = models.FileField(upload_to='cierre/verificaciones/%Y/', blank=True)  # acta o fotos de la visita (PDF)
    firmante = models.CharField(max_length=200)  # nombre de quien inspeccionó
    cargo = models.CharField(max_length=150)
    firmada_el = models.DateTimeField(null=True, blank=True, editable=False)
    sello = models.CharField(max_length=64, blank=True, editable=False)
    # Solo Restauración (RO RHF 7.2, 8.1.9 y 10.1 u): las hectáreas que midió la Delegación; lo demás lo calcula
    # el sistema. porcentaje = trabajada / asignada. monto_final = apoyo con ese porcentaje (None si no cumple).
    superficie_trabajada = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    superficie_asignada = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True, editable=False)
    porcentaje = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True, editable=False)
    monto_final = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True, editable=False)

    class Meta:
        verbose_name = 'verificación técnica final'
        verbose_name_plural = 'verificaciones técnicas finales'

    def __str__(self):
        return f'Verificación final · {self.solicitud}'

    def _contenido(self):
        datos = [self.solicitud.folio, str(self.fecha), self.compromisos, self.resultado, self.observaciones.strip(),
                 self.firmante.strip(), self.cargo.strip(),
                 # En UTC: Postgres la regresa así, y el texto sellado debe ser idéntico al releerla
                 self.firmada_el.astimezone(dt_timezone.utc).isoformat() if self.firmada_el else '']
        if self.porcentaje is not None:  # Restauración: la superficie medida también queda sellada
            datos += [f'{self.superficie_trabajada:.2f}', f'{self.superficie_asignada:.2f}', f'{self.porcentaje:.2f}']
        return json.dumps(datos, ensure_ascii=False, sort_keys=True).encode()

    def firmar(self):
        self.firmada_el = timezone.now()
        self.sello = hmac.new(settings.SECRET_KEY.encode(), self._contenido(), hashlib.sha256).hexdigest()

    @property
    def sello_valido(self):
        if not self.sello:
            return False
        esperado = hmac.new(settings.SECRET_KEY.encode(), self._contenido(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(esperado, self.sello)

    @property
    def con_ajuste(self):
        """Restauración: cumplió, pero en menos del 100% de la superficie (RO RHF 7.2 y 10.1 u)."""
        return self.porcentaje is not None and self.resultado == self.Resultado.CUMPLE and self.porcentaje < CIEN

    @property
    def resultado_texto(self):
        if self.con_ajuste:
            return f'Cumple con ajuste ({float(self.porcentaje):g}% de la superficie)'
        if self.porcentaje is not None and self.resultado == self.Resultado.NO_CUMPLE:
            return f'No cumple ({float(self.porcentaje):g}% de la superficie): procede reintegro'
        return self.get_resultado_display()

    @property
    def segunda_ministracion(self):
        """Restauración: lo que queda por pagar después de la primera ministración (RO 7.2). None en los demás
        programas; 0 si no cumple (no hay segunda y procede el reintegro, RO 8.1.9 c)."""
        if self.porcentaje is None:
            return None
        if self.resultado != self.Resultado.CUMPLE or self.monto_final is None:
            return Decimal(0)
        return max(Decimal(0), self.monto_final - primera_ministracion_rhf(self.solicitud))

    def clean(self):
        if not self.solicitud_id:
            return
        solicitud = self.solicitud
        motivo = motivo_sin_verificacion(solicitud)  # beneficiaria, contrato formalizado, sin cierre e informe final
        if motivo:
            raise ValidationError(motivo)
        anterior = VerificacionFinal.objects.filter(pk=self.pk).first()
        if anterior and anterior.resultado == self.Resultado.CUMPLE:
            raise ValidationError('La verificación final ya se firmó con resultado "cumple"; no se vuelve a registrar.')
        rhf = es_rhf(solicitud)

        errores = {}
        formalizacion = formalizacion_de(solicitud)
        if self.fecha:
            if self.fecha > timezone.localdate():
                errores['fecha'] = 'La fecha de la visita no puede ser posterior a hoy.'
            elif self.fecha < formalizacion.firmado_el:
                errores['fecha'] = f'La visita no puede ser anterior a la firma del contrato ({formalizacion.firmado_el:%d/%m/%Y}).'
        lista = self.compromisos if isinstance(self.compromisos, list) else []
        if not lista or not all(isinstance(c, dict) and str(c.get('texto', '')).strip() and isinstance(c.get('cumplido'), bool) for c in lista):
            errores['compromisos'] = 'Marca si se cumplió cada compromiso del contrato.'
        elif rhf:
            errores.update(self._revisar_rhf(lista))
        if 'compromisos' not in errores and 'superficie_trabajada' not in errores:
            # Restauración: con menos del 70% de la superficie no se acepta ajuste (RO RHF 8.1.9 c num. 4 y 10.1 u)
            poca_superficie = rhf and self.porcentaje < PORCENTAJE_MINIMO_RHF
            if self.resultado == self.Resultado.CUMPLE and not all(c['cumplido'] for c in lista):
                errores['resultado'] = 'Hay compromisos sin cumplir: el resultado no puede ser "cumple".'
            elif self.resultado == self.Resultado.CUMPLE and poca_superficie:
                errores['resultado'] = (f'Se trabajó el {float(self.porcentaje):g}% de la superficie asignada: con menos del 70% '
                                        'no se acepta ajuste y el resultado es "no cumple" (RO RHF 8.1.9 c num. 4 y 10.1 u).')
            elif self.resultado == self.Resultado.NO_CUMPLE and all(c['cumplido'] for c in lista) and not poca_superficie:
                errores['resultado'] = 'Todos los compromisos están cumplidos: el resultado debe ser "cumple".'
        if self.resultado == self.Resultado.NO_CUMPLE and not self.observaciones.strip():
            errores['observaciones'] = 'Explica qué compromisos no se cumplieron.'
        if not self.firmante.strip():
            errores['firmante'] = 'Escribe el nombre de quien firma la verificación.'
        if not self.cargo.strip():
            errores['cargo'] = 'Escribe el cargo de quien firma.'
        if self.acta and not es_pdf(self.acta):
            errores['acta'] = 'El acta de la visita debe ser un PDF.'
        if errores:
            raise ValidationError(errores)

    def _revisar_rhf(self, lista):
        """Restauración: superficie trabajada y compromisos de la RO RHF. Si todo está bien, calcula el porcentaje
        y el monto final. Devuelve {campo: mensaje}."""
        errores = {}
        asignada = superficie_asignada_rhf(self.solicitud)
        if self.superficie_trabajada is None:
            errores['superficie_trabajada'] = 'Captura las hectáreas trabajadas que se midieron en campo (RO RHF 10.1 n y u).'
        elif self.superficie_trabajada < 0:
            errores['superficie_trabajada'] = 'Las hectáreas no pueden ser negativas.'
        elif self.superficie_trabajada > asignada:
            errores['superficie_trabajada'] = (f'No puede pasar de la superficie asignada ({float(asignada):g} ha): lo trabajado '
                                               'fuera de los polígonos dictaminados no cuenta (RO RHF 8.1.8 j).')
        textos = {str(c['texto']).strip() for c in lista}
        faltan = [t for t in compromisos_rhf(self.solicitud) if t not in textos]
        if faltan:
            errores['compromisos'] = 'Falta revisar: ' + '; '.join(faltan) + '.'
        if not errores:
            self.calcular_rhf()
        return errores

    def calcular_rhf(self):
        """Porcentaje de la superficie asignada y apoyo final. Con 70% o más y los compromisos cumplidos, el apoyo
        es la parte proporcional (RO RHF 7.2); si no, no hay ajuste: procede el reintegro (RO 8.1.9 c)."""
        self.superficie_asignada = superficie_asignada_rhf(self.solicitud)
        self.porcentaje = min(CIEN, self.superficie_trabajada * CIEN / self.superficie_asignada).quantize(CENTAVO)
        cumplidos = all(c.get('cumplido') is True for c in self.compromisos)
        if cumplidos and self.porcentaje >= PORCENTAJE_MINIMO_RHF:
            self.monto_final = ((self.solicitud.monto_aprobado or Decimal(0)) * self.porcentaje / CIEN).quantize(CENTAVO)
        else:
            self.monto_final = None


def aplicar_ajuste_rhf(verificacion):
    """RO RHF 7.2 y 10.1 o: con la verificación que cumple, la segunda ministración (todavía sin tramitar) se ajusta a
    la parte proporcional del porcentaje realizado. Con exactamente 70% no queda segunda: el apoyo termina con la
    primera (8.1.9 b num. 15). Regresa el texto para el historial, o '' si no cambió nada."""
    if verificacion.porcentaje is None or verificacion.resultado != VerificacionFinal.Resultado.CUMPLE:
        return ''
    solicitud = verificacion.solicitud
    segunda = solicitud.ministraciones.filter(numero=2).first()
    if segunda is None or segunda.estado != Ministracion.Estado.PROGRAMADA:
        return ''
    nuevo = verificacion.segunda_ministracion
    if nuevo == segunda.monto:
        return ''
    if nuevo <= 0:
        segunda.delete()
        solicitud.ministraciones.filter(numero=1).update(de_total=1)
        return (f'Con el {float(verificacion.porcentaje):g}% de la superficie trabajada no queda segunda ministración: el apoyo '
                'termina con la primera (RO RHF 8.1.9 b num. 15).')
    anterior = segunda.monto
    segunda.monto = nuevo
    segunda.save(update_fields=['monto'])
    return (f'La segunda ministración se ajustó de ${anterior:,.2f} a ${nuevo:,.2f} por el {float(verificacion.porcentaje):g}% '
            'de superficie trabajada (RO RHF 7.2 y 10.1 o).')


# ---------- HU-5.1-01 · Expediente comprobatorio y cierre ----------

def expediente_de(solicitud):
    """Documentos que se generaron durante el trámite, con lo que falta para cerrar como CONCLUIDO.
    [{'etapa', 'documento', 'listo': bool, 'detalle'}]. Lo usan la pantalla y Cierre.clean()."""
    formalizacion = formalizacion_de(solicitud)
    dictamenes = list(solicitud.dictamenes.all())
    # La segunda ministración de Plantaciones ajustada a $0 no se paga: no detiene el cierre
    ministraciones = [m for m in solicitud.ministraciones.all() if m.monto]
    pagadas = [m for m in ministraciones if m.estado == Ministracion.Estado.PAGADA]
    reportes = list(solicitud.reportes.all())
    informe_final = any(r.tipo == Reporte.Tipo.FINAL for r in reportes)
    verificacion = VerificacionFinal.objects.filter(solicitud=solicitud).first()
    reintegros = solicitud.reintegros.count()
    lista = [
        {'etapa': 'Registro', 'documento': 'Solicitud y documentos del registro', 'listo': solicitud.documentos.exists(),
         'detalle': f'{solicitud.documentos.count()} archivo(s)'},
        {'etapa': 'Aprobación', 'documento': 'Dictámenes', 'listo': bool(dictamenes),
         'detalle': f'{len(dictamenes)} dictamen(es)'},
        {'etapa': 'Aprobación', 'documento': 'Aprobación del Comité (folio de proyecto)', 'listo': bool(solicitud.folio_proyecto),
         'detalle': solicitud.folio_proyecto or 'Sin folio de proyecto'},
        {'etapa': 'Aprobación', 'documento': 'Contrato de adhesión firmado', 'listo': formalizacion is not None,
         'detalle': f'Firmado el {formalizacion.firmado_el:%d/%m/%Y}' if formalizacion else 'Sin formalizar'},
        {'etapa': 'Seguimiento', 'documento': ('Aviso de término de actividades (informe final, RO RHF 10.1 t)' if es_rhf(solicitud)
                                                 else 'Reportes de cumplimiento e informe final'), 'listo': informe_final,
         'detalle': f'{len(reportes)} reporte(s)' + ('' if informe_final else ', falta el informe final')},
        {'etapa': 'Finanzas', 'documento': 'Ministraciones pagadas', 'listo': bool(ministraciones) and len(pagadas) == len(ministraciones),
         'detalle': f'{len(pagadas)} de {len(ministraciones)} pagada(s)' if ministraciones else 'Sin ministraciones asignadas'},
        {'etapa': 'Finanzas', 'documento': 'Sin reintegros requeridos', 'listo': reintegros == 0,
         'detalle': 'Ninguno' if reintegros == 0 else f'{reintegros} reintegro(s) requerido(s)'},
    ]
    if solicitud.solo_planta:
        # Plantaciones sin recurso económico (RO PS 7.2, conceptos II y III): no hay pagos; el apoyo es la planta
        entregadas = sum(v.cantidad for v in solicitud.vales_planta.filter(entregado_el__isnull=False))
        lista = [p if p['documento'] != 'Ministraciones pagadas' else {
            'etapa': 'Seguimiento', 'documento': 'Planta entregada (apoyo sin recurso económico, RO PS 7.2)',
            'listo': entregadas > 0, 'detalle': f'{entregadas:,} plantas' if entregadas else 'Sin entrega registrada'}
            for p in lista]
    if not sin_visitas_de_campo(solicitud):
        lista.append({'etapa': 'Cierre', 'documento': 'Verificación técnica final firmada',
                      'listo': bool(verificacion and verificacion.resultado == VerificacionFinal.Resultado.CUMPLE),
                      'detalle': verificacion.resultado_texto if verificacion else 'Sin registrar'})
    if solicitud.convocatoria.programa.clave == PROGRAMA_MFS:
        # RO MFS 8.2: la graduación pide el entregable. Puede llegar como reporte de la persona beneficiaria
        # (HU-3.1-01) o como soporte de la segunda ministración (HU-4.1-02).
        entregable = (any(r.tipo == Reporte.Tipo.ENTREGABLE for r in reportes)
                      or SoporteMinistracion.objects.filter(ministracion__solicitud=solicitud,
                                                            tipo=SoporteMinistracion.Tipo.ENTREGABLE).exists())
        lista.insert(5, {'etapa': 'Seguimiento', 'documento': 'Entregable del concepto aprobado (RO MFS 8.2)',
                         'listo': entregable,
                         'detalle': 'Entregado' if entregable else 'Falta la bitácora o autorización (ETF) o la solicitud de auditoría (FSC)'})
    return lista


class Cierre(models.Model):
    """La Instancia Ejecutora consolida el expediente y concluye el proyecto.
    CONCLUIDO: cumplió todo (cada punto del expediente listo); pasa al Padrón Único y recibe su certificado.
    NO_CONCLUIDO: se cierra por incumplimiento, con el motivo; no recibe certificado.
    Un cierre registrado ya no se edita (es la constancia final del expediente)."""

    class Resultado(models.TextChoices):
        CONCLUIDO = 'CONCLUIDO', 'Concluido satisfactoriamente'
        NO_CONCLUIDO = 'NO_CONCLUIDO', 'Cerrado por incumplimiento'

    solicitud = models.OneToOneField(Solicitud, on_delete=models.PROTECT, primary_key=True, related_name='cierre')
    resultado = models.CharField(max_length=15, choices=Resultado.choices)
    observaciones = models.TextField(blank=True)
    cerrado_el = models.DateField(default=timezone.localdate, editable=False)
    # HU-5.3-01: fecha en que se exportó al Padrón Único del Gobierno del Estado de México
    padron_enviado_el = models.DateField(null=True, blank=True, editable=False)

    class Meta:
        ordering = ['-cerrado_el']
        verbose_name = 'cierre de expediente'
        verbose_name_plural = 'cierres de expedientes'

    def __str__(self):
        return f'Cierre · {self.solicitud}'

    def clean(self):
        if not self.solicitud_id:
            return
        if self.solicitud.estado == Solicitud.Estado.BAJA:
            # N9: el expediente de una baja se cierra, pero nunca como concluido (no se gradúa)
            if self.resultado == self.Resultado.CONCLUIDO:
                raise ValidationError('La persona fue dada de baja: su expediente se cierra como no concluido.')
        else:
            requiere_beneficiario_formalizado(self.solicitud, 'El cierre del expediente')
        if not self._state.adding:
            raise ValidationError('El expediente ya está cerrado.')
        if self.resultado == self.Resultado.CONCLUIDO:
            faltan = [p['documento'] for p in expediente_de(self.solicitud) if not p['listo']]
            if faltan:
                raise ValidationError('No se puede concluir; falta: ' + '; '.join(faltan) + '.')
        elif not self.observaciones.strip():
            raise ValidationError({'observaciones': 'Explica por qué se cierra el expediente sin concluir.'})


def _relacion(solicitud, nombre):
    """solicitud.cierre lanza una excepción si no existe; esto regresa None (como el ?. de JavaScript)."""
    try:
        return getattr(solicitud, nombre)
    except models.ObjectDoesNotExist:
        return None


def informe_estadistico():
    """Informe de cumplimiento por programa y ejercicio fiscal (HU-5.1-01). Una fila por convocatoria."""
    filas = {}
    beneficiarias = (Solicitud.objects.filter(folio_proyecto__isnull=False)
                     .select_related('convocatoria__programa', 'cierre', 'verificacion_final', 'certificado'))
    for s in Solicitud.objects.select_related('convocatoria__programa'):
        clave = (s.convocatoria.programa.clave, s.convocatoria.fecha_apertura.year)
        filas.setdefault(clave, {
            'programa': s.convocatoria.programa.clave, 'programa_nombre': s.convocatoria.programa.nombre,
            'ejercicio': clave[1], 'solicitudes': 0, 'beneficiarios': 0, 'monto_aprobado': 0, 'monto_pagado': 0,
            'verificados_cumplen': 0, 'verificados_no_cumplen': 0, 'concluidos': 0, 'no_concluidos': 0,
            'en_proceso': 0, 'en_padron': 0, 'certificados_entregados': 0,
        })['solicitudes'] += 1
    for s in beneficiarias:
        f = filas[(s.convocatoria.programa.clave, s.convocatoria.fecha_apertura.year)]
        f['beneficiarios'] += 1
        f['monto_aprobado'] += float(s.monto_aprobado or 0)
        f['monto_pagado'] += float(s.ministraciones.filter(estado=Ministracion.Estado.PAGADA).aggregate(t=Sum('importe'))['t'] or 0)
        verificacion = _relacion(s, 'verificacion_final')
        if verificacion:
            f['verificados_cumplen' if verificacion.resultado == VerificacionFinal.Resultado.CUMPLE else 'verificados_no_cumplen'] += 1
        cierre = _relacion(s, 'cierre')
        if cierre is None:
            f['en_proceso'] += 1
        elif cierre.resultado == Cierre.Resultado.CONCLUIDO:
            f['concluidos'] += 1
            f['en_padron'] += bool(cierre.padron_enviado_el)
        else:
            f['no_concluidos'] += 1
        certificado = _relacion(s, 'certificado')
        f['certificados_entregados'] += bool(certificado and certificado.enviado_el)
    for f in filas.values():
        f['porcentaje_cumplimiento'] = round(100 * f['concluidos'] / f['beneficiarios'], 1) if f['beneficiarios'] else 0
    return sorted(filas.values(), key=lambda f: (-f['ejercicio'], f['programa']))


# ---------- HU-5.4-01 y HU-5.5-01 · Certificado de graduación ----------

class Certificado(models.Model):
    """Certificado de graduación. Se genera (HU-5.4-01) con la plantilla del frontend a partir del cierre
    CONCLUIDO; se formaliza con las firmas y el PDF firmado, y se envía por correo a la persona dentro del
    plazo (HU-5.5-01). El número sale del folio de proyecto: CG-MFS-2026-P001."""

    solicitud = models.OneToOneField(Solicitud, on_delete=models.PROTECT, primary_key=True, related_name='certificado')
    numero = models.CharField(max_length=40, unique=True, editable=False)
    generado_el = models.DateField(default=timezone.localdate, editable=False)
    # HU-5.5-01
    firmantes = models.TextField(blank=True, help_text='Quienes firman, uno por renglón: "Nombre · Cargo".')
    firmado_el = models.DateField(null=True, blank=True)
    archivo_firmado = models.FileField(upload_to='cierre/certificados/%Y/', blank=True)
    enviado_el = models.DateField(null=True, blank=True, editable=False)

    class Meta:
        ordering = ['-generado_el']
        verbose_name = 'certificado de graduación'
        verbose_name_plural = 'certificados de graduación'

    def __str__(self):
        return self.numero

    @property
    def fecha_limite_entrega(self):
        return sumar_dias_habiles(self.generado_el, PLAZO_ENTREGA_CERTIFICADO)

    @property
    def formalizado(self):
        return bool(self.firmado_el and self.archivo_firmado)

    @property
    def estado(self):
        if self.enviado_el:
            return 'ENTREGADO'
        if timezone.localdate() > self.fecha_limite_entrega:
            return 'VENCIDO'
        return 'FORMALIZADO' if self.formalizado else 'GENERADO'

    def clean(self):
        if not self.solicitud_id:
            return
        if es_rhf(self.solicitud):
            raise ValidationError('Las RO de Restauración (8.2) no prevén certificado de graduación: el apoyo se da por '
                                  'concluido con el cierre del expediente (HU-5.1-01) y su envío al Padrón (HU-5.3-01).')
        if es_ps(self.solicitud):
            raise ValidationError('Las RO de Plantaciones (8.2) no prevén certificado de graduación: el apoyo se da por '
                                  'concluido con el cierre del expediente (HU-5.1-01) y su envío al Padrón (HU-5.3-01).')
        cierre = Cierre.objects.filter(solicitud_id=self.solicitud_id).first()
        if cierre is None or cierre.resultado != Cierre.Resultado.CONCLUIDO:
            raise ValidationError('El certificado se genera cuando el expediente se cerró como concluido (HU-5.1-01).')
        if self.enviado_el:
            raise ValidationError('El certificado ya se entregó; no se modifica.')
        if self.firmado_el is None and not self.archivo_firmado:
            return  # recién generado: todavía no se formaliza
        errores = {}
        if not [linea for linea in self.firmantes.splitlines() if linea.strip()]:
            errores['firmantes'] = 'Escribe quiénes firman el certificado (uno por renglón).'
        if not self.firmado_el:
            errores['firmado_el'] = 'Captura la fecha de firma.'
        elif self.firmado_el > timezone.localdate():
            errores['firmado_el'] = 'La fecha de firma no puede ser posterior a hoy.'
        elif self.firmado_el < self.generado_el:
            errores['firmado_el'] = f'La firma no puede ser anterior a la generación del certificado ({self.generado_el:%d/%m/%Y}).'
        if not self.archivo_firmado:
            errores['archivo_firmado'] = 'Adjunta el certificado firmado (PDF).'
        elif not es_pdf(self.archivo_firmado):
            errores['archivo_firmado'] = 'El certificado firmado debe ser un PDF.'
        if errores:
            raise ValidationError(errores)

    def save(self, *args, **kwargs):
        if not self.numero:
            self.numero = f'CG-{self.solicitud.folio_proyecto}'
        super().save(*args, **kwargs)

