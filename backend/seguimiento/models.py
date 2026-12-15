# Módulo 3 · Seguimiento (servicios 3.1 a 3.3)
#   HU-3.1-01 Reportes de cumplimiento    → Reporte + SoporteReporte (los carga la persona beneficiaria)
#   HU-3.2-01 Seguimiento e inspecciones  → Inspeccion (la registra el área técnica)
#   HU-3.3-01 Vale y entrega de planta    → ValePlanta (lo emite el responsable de entrega de planta)
# Todo cuelga de Solicitud, igual que el módulo 2. Las reglas viven en clean().
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone

from aprobacion.models import Formalizacion
from registro.apoyos import PROGRAMA_MFS
from registro.models import Solicitud
from registro.plazos import sumar_dias_habiles

FORMATOS_SOPORTE = ('.pdf', '.jpg', '.jpeg', '.png')


def es_pdf(archivo):
    return archivo.name.lower().endswith('.pdf')


def formalizacion_de(solicitud):
    """Formalización del contrato (HU-2.8-01) o None. El seguimiento empieza cuando el contrato se firmó:
    de ahí salen la fecha de firma y la fecha límite de las obligaciones."""
    return Formalizacion.objects.filter(solicitud=solicitud).first()


def mes_de(fecha):
    """date(2026, 12, 4) → '2026-12' (así se guarda el periodo de un reporte)."""
    return fecha.strftime('%Y-%m')


MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre',
         'Noviembre', 'Diciembre']


def mes_largo(periodo):
    """'2026-12' → 'Diciembre 2026' (como lo ve el área técnica en el seguimiento)."""
    anio, mes = periodo.split('-')
    return f'{MESES[int(mes) - 1]} {anio}'


# ---------- HU-3.1-01 · Reportes de cumplimiento ----------

class Reporte(models.Model):
    """Reporte de cumplimiento que carga y envía la persona beneficiaria (N3).
    PERIODICO: uno por mes (en Guardabosques es el reporte mensual de actividades, RO PEG 7.1.1 y 8.1.8 l).
    FINAL: el informe final de actividades, uno solo; el área técnica lo revisa con el FO-PB-509-A (HU-3.2-01).
    ENTREGABLE: solo Manejo Forestal. Su RO no pide reportes mensuales: la obligación es el entregable
    (RO MFS 8.1.7 m-o y 8.2): bitácora o autorización del estudio (ETF), o solicitud/plan de auditoría (FSC).
    Por definir: la periodicidad de los demás programas cuyas RO no la fijan (por ahora reportan por mes)."""

    class Tipo(models.TextChoices):
        PERIODICO = 'PERIODICO', 'Reporte periódico'
        FINAL = 'FINAL', 'Informe final de actividades'
        ENTREGABLE = 'ENTREGABLE', 'Entregable del concepto aprobado'

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='reportes')
    tipo = models.CharField(max_length=10, choices=Tipo.choices, default=Tipo.PERIODICO)
    periodo = models.CharField(max_length=7, blank=True, help_text='Mes que reporta, AAAA-MM (vacío en el informe final).')
    actividades = models.TextField()  # resumen de lo que se hizo en campo
    archivo = models.FileField(upload_to='reportes/%Y/%m/')  # el reporte en el formato establecido (PDF)
    enviado_el = models.DateField(default=timezone.localdate)

    class Meta:
        ordering = ['tipo', 'periodo', 'id']  # primero los periódicos por mes, al final el informe final
        verbose_name = 'reporte de cumplimiento'
        verbose_name_plural = 'reportes de cumplimiento'

    def __str__(self):
        cual = self.periodo if self.tipo == self.Tipo.PERIODICO else 'final'
        return f'Reporte {cual} · {self.solicitud}'

    @property
    def texto(self):
        """'Diciembre 2026', 'Entregable del concepto aprobado' o 'Informe final de actividades'."""
        return mes_largo(self.periodo) if self.tipo == self.Tipo.PERIODICO and self.periodo else self.get_tipo_display()

    def clean(self):
        if not self.solicitud_id:
            return
        if self.solicitud.estado == Solicitud.Estado.BAJA:
            raise ValidationError('Fuiste dada de baja del programa: ya no se reciben reportes.')
        formalizacion = formalizacion_de(self.solicitud)
        if formalizacion is None:
            raise ValidationError('Los reportes se entregan después de formalizar el contrato de adhesión.')
        errores = {}
        otros = Reporte.objects.filter(solicitud_id=self.solicitud_id, tipo=self.tipo).exclude(pk=self.pk)
        tipos = tipos_de_reporte(self.solicitud)
        if self.tipo not in tipos:
            raise ValidationError({'tipo': f'Este programa no recibe "{self.get_tipo_display().lower()}". '
                                           f'Puedes enviar: {", ".join(self.Tipo(t).label.lower() for t in tipos)}.'})

        if self.tipo == self.Tipo.PERIODICO:
            # Un reporte por cada mes de cumplimiento que se le asignó; se pueden entregar en cualquier momento
            periodos = periodos_del_contrato(formalizacion)
            if not _es_mes(self.periodo):
                errores['periodo'] = 'Elige el mes que reportas.'
            elif self.periodo not in periodos:
                errores['periodo'] = (f'El periodo debe ser uno de los {len(periodos)} meses de cumplimiento de tu '
                                      f'contrato: de {periodos[0]} a {periodos[-1]}.')
            elif otros.filter(periodo=self.periodo).exists():
                errores['periodo'] = f'Ya enviaste el reporte de {self.periodo}.'
        else:
            self.periodo = ''
            if otros.exists():
                raise ValidationError(f'Ya enviaste tu {self.get_tipo_display().lower()}.')
            if self.tipo == self.Tipo.FINAL:
                faltan = pendientes_antes_del_final(self.solicitud, formalizacion, tipos)
                if faltan:
                    raise ValidationError('Antes del informe final envía ' + '; '.join(faltan) + '.')

        if not (self.actividades or '').strip():
            errores['actividades'] = 'Describe las actividades que realizaste.'
        if self.archivo and not es_pdf(self.archivo):
            errores['archivo'] = 'El reporte debe ser un PDF con el formato establecido.'
        if errores:
            raise ValidationError(errores)


def meses_de_cumplimiento(firmado_el, fecha_limite):
    """Cuántos meses dura el cumplimiento que se le asignó (de la firma a la fecha límite de las obligaciones).
    Un mes empezado cuenta completo: 15/ene → 15/jun = 5 meses; 15/ene → 20/jun = 6. Mínimo 1."""
    meses = (fecha_limite.year - firmado_el.year) * 12 + fecha_limite.month - firmado_el.month
    if fecha_limite.day > firmado_el.day:
        meses += 1
    return max(1, meses)


def periodos_del_contrato(formalizacion):
    """Los meses que se reportan ('AAAA-MM'): uno por cada mes de cumplimiento, empezando en el mes de la firma.
    No depende de la fecha de hoy: si dura 5 meses son 5 reportes, y se pueden entregar cuando la persona quiera."""
    total = meses_de_cumplimiento(formalizacion.firmado_el, formalizacion.fecha_limite_obligaciones)
    anio, mes = formalizacion.firmado_el.year, formalizacion.firmado_el.month
    meses = []
    for _ in range(total):
        meses.append(f'{anio:04d}-{mes:02d}')
        anio, mes = (anio + 1, 1) if mes == 12 else (anio, mes + 1)
    return meses


def pendientes_antes_del_final(solicitud, formalizacion, tipos):
    """Lo que falta entregar antes del informe final (textos): un reporte mensual por cada mes de cumplimiento
    (5 meses = 5 reportes) o, en MFS, el entregable del concepto aprobado."""
    enviados = Reporte.objects.filter(solicitud=solicitud)
    faltan = []
    if Reporte.Tipo.PERIODICO in tipos:
        hechos = set(enviados.filter(tipo=Reporte.Tipo.PERIODICO).values_list('periodo', flat=True))
        periodos = periodos_del_contrato(formalizacion)
        meses = [m for m in periodos if m not in hechos]
        if meses:
            faltan.append(f'tus {len(periodos)} reportes mensuales (llevas {len(periodos) - len(meses)}; '
                          f'faltan: {", ".join(meses)})')
    if Reporte.Tipo.ENTREGABLE in tipos and not enviados.filter(tipo=Reporte.Tipo.ENTREGABLE).exists():
        faltan.append('el entregable de tu concepto aprobado')
    return faltan


def tipos_de_reporte(solicitud):
    """Qué reportes recibe cada programa. MFS: entregable e informe final (RO MFS 8.1.7 m-o y 8.2); los demás:
    reportes periódicos e informe final."""
    if solicitud.convocatoria.programa.clave == PROGRAMA_MFS:
        return [Reporte.Tipo.ENTREGABLE, Reporte.Tipo.FINAL]
    return [Reporte.Tipo.PERIODICO, Reporte.Tipo.FINAL]


def _es_mes(texto):
    """'2026-12' → True · '2026-13' o '' → False"""
    try:
        anio, mes = texto.split('-')
        return len(anio) == 4 and 1 <= int(mes) <= 12 and len(mes) == 2 and anio.isdigit()
    except (ValueError, AttributeError):
        return False


class SoporteReporte(models.Model):
    """Soportes de un reporte: fotos de los recorridos, listas de asistencia, etc. (PDF, JPG o PNG)."""
    reporte = models.ForeignKey(Reporte, on_delete=models.CASCADE, related_name='soportes')
    archivo = models.FileField(upload_to='reportes/soportes/%Y/%m/')

    class Meta:
        verbose_name = 'soporte del reporte'
        verbose_name_plural = 'soportes de reportes'

    def clean(self):
        if self.archivo and not self.archivo.name.lower().endswith(FORMATOS_SOPORTE):
            raise ValidationError({'archivo': 'Los soportes deben ser PDF, JPG o PNG.'})


# ---------- HU-3.2-01 · Seguimiento e inspecciones ----------

class Inspeccion(models.Model):
    """Evaluación de campo o de gabinete que registra el área técnica para verificar el cumplimiento de las
    obligaciones intermedias o finales. Cada evaluación es de un reporte que envió la persona beneficiaria:
      INTERMEDIA: un reporte mensual (o, en MFS, el entregable) que todavía no se evalúa: uno por reporte.
      FINAL: el informe final, con el FO-PB-509-A (Informe final de actividades firmado). Solo cuando ya se
             evaluaron todos los demás reportes (los mensuales de cada mes de cumplimiento)."""

    class Modalidad(models.TextChoices):
        CAMPO = 'CAMPO', 'De campo'
        GABINETE = 'GABINETE', 'De gabinete'

    class Obligacion(models.TextChoices):
        INTERMEDIA = 'INTERMEDIA', 'Obligaciones intermedias'
        FINAL = 'FINAL', 'Obligaciones finales'

    class Resultado(models.TextChoices):
        CUMPLE = 'CUMPLE', 'Cumple'
        NO_CUMPLE = 'NO_CUMPLE', 'No cumple'

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='inspecciones')
    # El reporte que se evaluó (el mes, el entregable o el informe final). Vacío solo en evaluaciones viejas,
    # anteriores a que se ligaran a un reporte.
    reporte = models.ForeignKey(Reporte, on_delete=models.PROTECT, null=True, blank=True, related_name='evaluaciones')
    modalidad = models.CharField(max_length=10, choices=Modalidad.choices)
    obligacion = models.CharField(max_length=10, choices=Obligacion.choices)
    fecha = models.DateField(help_text='Día de la visita de campo o de la revisión de gabinete.')
    resultado = models.CharField(max_length=10, choices=Resultado.choices)
    observaciones = models.TextField(blank=True)
    formato = models.FileField(upload_to='inspecciones/%Y/', blank=True)  # FO-PB-509-A o minuta de la visita (PDF)
    registrada_el = models.DateField(default=timezone.localdate)

    class Meta:
        ordering = ['-fecha', '-id']
        verbose_name = 'inspección'
        verbose_name_plural = 'inspecciones'

    def __str__(self):
        return f'{self.get_modalidad_display()} · {self.get_obligacion_display().lower()} · {self.solicitud}'

    def save(self, *args, **kwargs):
        # La evaluación final siempre es del informe final. Va en save() y no en clean(): la API corre clean()
        # sobre una copia (ReglasDelModeloMixin) y lo que se asigne ahí no llega a la base.
        if self.obligacion == self.Obligacion.FINAL and self.reporte_id is None:
            self.reporte = Reporte.objects.filter(solicitud_id=self.solicitud_id, tipo=Reporte.Tipo.FINAL).first()
        super().save(*args, **kwargs)

    def clean(self):
        if not self.solicitud_id:
            return
        formalizacion = formalizacion_de(self.solicitud)
        if formalizacion is None:
            raise ValidationError('El seguimiento empieza cuando el contrato de adhesión está formalizado.')
        final_cumplido = Inspeccion.objects.filter(
            solicitud_id=self.solicitud_id, obligacion=self.Obligacion.FINAL, resultado=self.Resultado.CUMPLE,
        ).exclude(pk=self.pk)
        if final_cumplido.exists():
            raise ValidationError('Ya se verificó el cumplimiento final de este apoyo; no se registran más evaluaciones.')

        errores = {}
        if self.modalidad == self.Modalidad.CAMPO and self.solicitud.convocatoria.programa.clave == PROGRAMA_MFS:
            # Decisión del equipo: Manejo Forestal Sustentable no tiene visitas de campo; se revisa en gabinete
            # (reportes y entregables)
            errores['modalidad'] = 'En Manejo Forestal Sustentable no hay visitas de campo: registra la evaluación de gabinete.'
        if self.fecha:
            if self.fecha > timezone.localdate():
                errores['fecha'] = 'La fecha de la evaluación no puede ser posterior a hoy.'
            elif self.fecha < formalizacion.firmado_el:
                errores['fecha'] = f'La evaluación no puede ser anterior a la firma del contrato ({formalizacion.firmado_el:%d/%m/%Y}).'
        if self.resultado == self.Resultado.NO_CUMPLE and not (self.observaciones or '').strip():
            errores['observaciones'] = 'Explica qué obligación no se cumplió.'
        if self.formato and not es_pdf(self.formato):
            errores['formato'] = 'El formato debe ser un PDF.'
        if self.reporte_id and self.reporte.solicitud_id != self.solicitud_id:
            errores['reporte'] = 'Ese reporte es de otra solicitud.'
        elif self.obligacion == self.Obligacion.INTERMEDIA:
            # Se evalúa el mes (o el entregable) que subió la persona, uno por uno y una sola vez
            if self.reporte is None:
                errores['reporte'] = 'Elige el reporte que evaluaste (el mes que envió la persona beneficiaria).'
            elif self.reporte.tipo == Reporte.Tipo.FINAL:
                errores['reporte'] = 'El informe final se registra como evaluación final.'
            elif Inspeccion.objects.filter(reporte=self.reporte).exclude(pk=self.pk).exists():
                errores['reporte'] = f'El reporte de {self.reporte.texto} ya está evaluado.'
        elif self.obligacion == self.Obligacion.FINAL:
            final = Reporte.objects.filter(solicitud_id=self.solicitud_id, tipo=Reporte.Tipo.FINAL).first()
            sin_evaluar = [r.texto for r in Reporte.objects.filter(solicitud_id=self.solicitud_id)
                           .exclude(tipo=Reporte.Tipo.FINAL).filter(evaluaciones__isnull=True)]
            if final is None:
                errores['obligacion'] = 'La persona beneficiaria todavía no envía su informe final de actividades.'
            elif sin_evaluar:
                errores['obligacion'] = ('La evaluación final va después de evaluar todos los demás reportes. '
                                         'Falta evaluar: ' + ', '.join(sin_evaluar) + '.')
            elif not self.formato:
                errores['formato'] = 'Adjunta el FO-PB-509-A (Informe final de actividades) firmado.'
        if errores:
            raise ValidationError(errores)


# ---------- HU-3.3-01 · Vale y entrega de planta ----------

# Programas que donan planta y plazo para recogerla desde que se entrega el vale:
#   Plantaciones: 30 días (RO PS 8.1.7) · Restauración: 15 días hábiles (RO RHF, Vale de Planta, inciso e)
PLAZO_RECOLECCION = {
    'plantaciones': (30, 'naturales'),
    'restauracion': (15, 'hábiles'),
}


class ValePlanta(models.Model):
    """Vale de salida de planta: acredita la donación de planta del concepto aprobado. La persona beneficiaria
    la recoge en el vivero dentro del plazo; si el vale vence sin entrega, se emite uno nuevo.
    Si la planta se entrega antes de formalizar el contrato, se pide la carta compromiso (RO PS 8.1.6 f)."""

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='vales_planta')
    numero = models.CharField(max_length=40, unique=True, editable=False)  # VP-PS-2026-0001-1
    vivero = models.CharField(max_length=150)
    especies = models.CharField(max_length=250)
    cantidad = models.PositiveIntegerField(help_text='Número de plantas.')
    emitido_el = models.DateField(default=timezone.localdate, editable=False)
    carta_compromiso = models.FileField(upload_to='planta/cartas/%Y/', blank=True)
    entregado_el = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['-emitido_el', '-id']
        verbose_name = 'vale de planta'
        verbose_name_plural = 'vales de planta'

    def __str__(self):
        return self.numero or f'Vale de planta de {self.solicitud}'

    @property
    def fecha_limite(self):
        """Último día para recoger la planta."""
        dias, tipo = PLAZO_RECOLECCION.get(self.solicitud.convocatoria.programa.clave, (30, 'naturales'))
        if tipo == 'hábiles':
            return sumar_dias_habiles(self.emitido_el, dias)
        return self.emitido_el + timedelta(days=dias)

    @property
    def estado(self):
        if self.entregado_el:
            return 'ENTREGADO'
        return 'VENCIDO' if timezone.localdate() > self.fecha_limite else 'VIGENTE'

    def clean(self):
        if not self.solicitud_id:
            return
        solicitud = self.solicitud
        if solicitud.convocatoria.programa.clave not in PLAZO_RECOLECCION:
            raise ValidationError('Este programa no entrega planta.')
        if solicitud.estado != Solicitud.Estado.BENEFICIARIO:
            raise ValidationError('El vale se emite a personas beneficiarias (aprobadas por el Comité).')
        if self._state.adding:
            vigente = [v.numero for v in solicitud.vales_planta.all() if v.estado == 'VIGENTE']
            if vigente:
                raise ValidationError(f'La solicitud ya tiene el vale {vigente[0]} vigente; espera a que se entregue o venza.')
        errores = {}
        if not self.cantidad:
            errores['cantidad'] = 'Escribe cuántas plantas ampara el vale.'
        elif solicitud.convocatoria.programa.clave == 'restauracion':
            errores.update(self.revisar_planta_rhf())
        if self.carta_compromiso and not es_pdf(self.carta_compromiso):
            errores['carta_compromiso'] = 'La carta compromiso debe ser un PDF.'
        if self.entregado_el:
            if self.entregado_el > timezone.localdate():
                errores['entregado_el'] = 'La fecha de entrega no puede ser posterior a hoy.'
            elif self.entregado_el < self.emitido_el:
                errores['entregado_el'] = 'La planta no se puede entregar antes de emitir el vale.'
            elif self.entregado_el > self.fecha_limite:
                errores['entregado_el'] = f'El vale venció el {self.fecha_limite:%d/%m/%Y}: emite uno nuevo.'
            if not self.carta_compromiso and formalizacion_de(solicitud) is None:
                errores['carta_compromiso'] = 'El contrato aún no se formaliza: adjunta la carta compromiso para entregar la planta.'
        if errores:
            raise ValidationError(errores)

    def revisar_planta_rhf(self):
        """Restauración: RO 7.1 (la Restauración Integral modalidad uno no recibe planta) y RO 10.1 s) (plantas por
        hectárea según cobertura y clima medidos en el Diagnóstico Técnico). Regresa {campo: error} o {}."""
        from registro.apoyos import lleva_planta  # import aquí para no cruzar módulos al cargar
        solicitud = self.solicitud
        try:
            hectareas = solicitud.hectareas_rhf()
        except ValueError:
            hectareas = {}  # solicitud anterior a la regla de la modalidad: no se puede saber, no se bloquea
        if hectareas and not lleva_planta(hectareas):
            return {'cantidad': 'La Restauración Forestal Integral modalidad uno no recibe planta (RO RHF 7.1).'}
        diagnostico = getattr(solicitud, 'diagnostico', None)
        plantas = diagnostico.plantas() if diagnostico else None
        if plantas is None:
            return {}
        otras = sum(v.cantidad for v in solicitud.vales_planta.exclude(pk=self.pk) if v.estado == 'ENTREGADO')
        if otras + self.cantidad > plantas['maximo']:
            disponibles = max(0, plantas['maximo'] - otras)
            return {'cantidad': (
                f'Con {float(plantas["hectareas"]):g} ha y la cobertura medida en campo el máximo es de {plantas["maximo"]:,} '
                f'plantas ({plantas["por_ha"][1]} por ha, RO 10.1 s). Ya se entregaron {otras:,}: '
                f'este vale puede amparar hasta {disponibles:,}.'
            )}
        return {}

    def save(self, *args, **kwargs):
        if not self.numero:
            self.numero = f'VP-{self.solicitud.folio}-{self.solicitud.vales_planta.count() + 1}'
        super().save(*args, **kwargs)
