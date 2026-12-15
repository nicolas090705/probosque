# Módulo 4 · Finanzas (servicios 4.1 y 4.2)
#   HU-4.1-01 Gestión de ministraciones        → Ministracion (el Comité asigna el esquema de pago)
#   HU-4.1-02 Soportes de la solicitud de cheque → SoporteMinistracion + turnar a Finanzas
#   HU-4.1-03 Emisión de cheques o depósitos    → campos de pago de Ministracion (Finanzas)
#   HU-4.1-04 Notificación de pago disponible   → Ministracion.notificada_el (Ventanilla)
#   HU-4.2-01 Gestión y notificación de reintegros → Reintegro + SoporteReintegro (Unidad Jurídica)
#   HU-4.2-02 Consulta del requerimiento de reintegro → /api/reintegros/mios/ (persona beneficiaria)
# Todo cuelga de Solicitud, igual que los módulos 2 y 3. Las reglas viven en los modelos.
from decimal import ROUND_HALF_UP, Decimal

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q, Sum
from django.utils import timezone

from aprobacion.models import CuentaBancaria, superficie_solicitada
from registro.apoyos import PROGRAMA_MFS, PROGRAMA_RHF
from registro.models import Solicitud
from registro.validadores import clabe_valida
from seguimiento.models import Inspeccion, Reporte, es_pdf, formalizacion_de, periodos_del_contrato

FORMATOS_SOPORTE = ('.pdf', '.jpg', '.jpeg', '.png')
PROGRAMA_PEG = 'guardabosques'
PROGRAMA_CC = 'capturando-carbono'
CENTAVO = Decimal('0.01')


# ---------- HU-4.1-01 · Esquemas de ministraciones que permiten las RO ----------

def _repartir(total, porcentajes):
    """Divide el monto según los porcentajes. La última ministración se lleva los centavos que sobren
    del redondeo, para que la suma sea exactamente el total."""
    montos = [(total * Decimal(p) / 100).quantize(CENTAVO, ROUND_HALF_UP) for p in porcentajes[:-1]]
    return [*montos, total - sum(montos, Decimal(0))]


def esquemas_de(solicitud):
    """Esquemas de pago que permiten las Reglas de Operación del programa de la solicitud:
    [{'clave', 'nombre', 'montos': [Decimal, ...]}]. El Comité elige uno (HU-4.1-01).
      Guardabosques: hasta 4 ministraciones según la disponibilidad presupuestal (RO PEG 7.1.1 y 7.2.1).
      Manejo Forestal: 2 ministraciones; la primera es 70% (ETF) o 50% (FSC) por concepto (RO MFS 7.2).
      Capturando Carbono: pago único si son 5 ha o menos; si no, 70% y 30% (RO CC 7.2).
      Plantaciones, Restauración y PSAH: 70% y 30% (RO PS 7.2, RHF 7.2 y PSAH 7.2)."""
    total = solicitud.monto_aprobado
    if total is None:
        return []
    clave = solicitud.convocatoria.programa.clave
    if clave == PROGRAMA_PEG:
        nombres = {1: 'Una sola ministración', 2: 'Dos ministraciones', 3: 'Tres ministraciones', 4: 'Cuatro ministraciones'}
        return [
            {'clave': f'PEG-{n}', 'nombre': f'{nombres[n]} iguales', 'montos': _repartir(total, [Decimal(100) / n] * n)}
            for n in (4, 3, 2, 1)
        ]
    if clave == PROGRAMA_MFS and solicitud.apoyo:
        primera = Decimal(str(solicitud.apoyo['primera'])).quantize(CENTAVO)
        return [{'clave': 'MFS', 'nombre': 'Dos ministraciones según el concepto (RO MFS 7.2)', 'montos': [primera, total - primera]}]
    if clave == PROGRAMA_CC:
        contrato = getattr(solicitud, 'contrato', None)
        hectareas = contrato.superficie if contrato else superficie_solicitada(solicitud)
        if hectareas is not None and hectareas <= 5:
            return [{'clave': 'UNICO', 'nombre': 'Pago único (5 ha o menos)', 'montos': [total]}]
    montos = _repartir(total, [70, 30])
    if clave == PROGRAMA_RHF:
        # RO RHF 7.2: la segunda es el 30% "o en su caso la parte proporcional del porcentaje realizado". Si la
        # Delegación ya verificó con ajuste (HU-5.2-01), el esquema nace ajustado; con 70% exacto no hay segunda.
        from cierre.models import VerificacionFinal  # aquí adentro: cierre importa finanzas
        verificacion = VerificacionFinal.objects.filter(solicitud=solicitud, resultado='CUMPLE',
                                                        monto_final__isnull=False).first()
        if verificacion is not None and verificacion.monto_final < total:
            segunda = max(Decimal(0), verificacion.monto_final - montos[0])
            return [{'clave': '70-30', 'nombre': f'70% y la parte proporcional de lo realizado ({float(verificacion.porcentaje):g}%)',
                     'montos': [montos[0], segunda] if segunda > 0 else [montos[0]]}]
    return [{'clave': '70-30', 'nombre': 'Dos ministraciones (70% y 30%)', 'montos': montos}]


# ---------- HU-4.1-01 a HU-4.1-04 · Ministraciones ----------

class Ministracion(models.Model):
    """Una entrega del apoyo económico. El Comité las crea todas juntas al asignar el esquema (HU-4.1-01);
    después cada una avanza sola:
      PROGRAMADA  → el Área Responsable del Programa integra los soportes de la solicitud de cheque y la turna (HU-4.1-02)
      EN_TRAMITE  → Finanzas emite el cheque o el depósito y registra la operación (HU-4.1-03)
      PAGADA      → la Ventanilla avisa a la persona que su pago está disponible (HU-4.1-04, notificada_el)"""

    class Estado(models.TextChoices):
        PROGRAMADA = 'PROGRAMADA', 'Programada'
        EN_TRAMITE = 'EN_TRAMITE', 'En trámite de pago'
        PAGADA = 'PAGADA', 'Pagada'

    class FormaPago(models.TextChoices):
        TRANSFERENCIA = 'TRANSFERENCIA', 'Depósito por transferencia'
        CHEQUE = 'CHEQUE', 'Cheque'

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='ministraciones')
    numero = models.PositiveSmallIntegerField()  # 1, 2, 3...
    de_total = models.PositiveSmallIntegerField()  # cuántas ministraciones tiene el esquema
    esquema = models.CharField(max_length=100)  # nombre del esquema que eligió el Comité
    monto = models.DecimalField(max_digits=12, decimal_places=2)
    estado = models.CharField(max_length=10, choices=Estado.choices, default=Estado.PROGRAMADA)
    asignada_el = models.DateField(default=timezone.localdate)
    # HU-4.1-02: el Área Responsable del Programa turnó la solicitud de cheque con sus soportes a Finanzas
    turnada_el = models.DateField(null=True, blank=True)
    # HU-4.1-03: la operación que registra Finanzas
    forma_pago = models.CharField(max_length=15, choices=FormaPago.choices, blank=True)
    importe = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    referencia = models.CharField(max_length=60, blank=True)  # número de cheque o clave de rastreo
    pagada_el = models.DateField(null=True, blank=True)
    comprobante = models.FileField(upload_to='pagos/%Y/', blank=True)  # copia del cheque o comprobante (PDF)
    # HU-4.1-04: la Ventanilla avisó a la persona beneficiaria
    notificada_el = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['solicitud_id', 'numero']
        constraints = [models.UniqueConstraint(fields=['solicitud', 'numero'], name='ministracion_unica_por_numero')]
        verbose_name = 'ministración'
        verbose_name_plural = 'ministraciones'

    def __str__(self):
        return f'Ministración {self.numero} de {self.de_total} · {self.solicitud}'

    @property
    def es_ultima(self):
        return self.numero == self.de_total

    # ---- HU-4.1-02 ----

    def soportes_faltantes(self):
        """Soportes requeridos que todavía no se adjuntan (nombres para mostrar)."""
        tipos = set(self.soportes.values_list('tipo', flat=True))
        if entregable_de_la_persona(self.solicitud):
            tipos.add(SoporteMinistracion.Tipo.ENTREGABLE)  # lo envió la persona: ya está en el expediente
        return [SoporteMinistracion.Tipo(t).label for t in soportes_requeridos(self) if t not in tipos]

    def revisar_turno(self):
        """Reglas para turnar la solicitud de cheque a Finanzas. Devuelve la lista de motivos que lo impiden."""
        solicitud = self.solicitud
        motivos = []
        if self.estado != self.Estado.PROGRAMADA:
            return [f'La ministración ya está "{self.get_estado_display().lower()}".']
        anterior = solicitud.ministraciones.filter(numero=self.numero - 1).first()
        if anterior and anterior.estado != self.Estado.PAGADA:
            motivos.append(f'Primero se paga la ministración {anterior.numero}.')
        if formalizacion_de(solicitud) is None:
            motivos.append('El contrato de adhesión todavía no está formalizado.')
        faltan = self.soportes_faltantes()
        if faltan:
            motivos.append('Faltan soportes: ' + ', '.join(faltan) + '.')
        impedimento = impedimento_de_pago(solicitud)
        if impedimento:
            motivos.append(impedimento)
        clave = solicitud.convocatoria.programa.clave
        if clave == PROGRAMA_PEG:
            motivos += motivos_guardabosques(self)
        if self.es_ultima and self.numero > 1 and clave == PROGRAMA_RHF:
            motivos += motivos_segunda_rhf(self)
        elif (self.es_ultima and self.numero > 1 and clave not in (PROGRAMA_PEG, PROGRAMA_MFS)
                and not solicitud.inspecciones.filter(obligacion=Inspeccion.Obligacion.FINAL,
                                                      resultado=Inspeccion.Resultado.CUMPLE).exists()):
            # La segunda (30%) se paga al concluir las actividades, con el Informe Final de Actividades revisado
            motivos.append('La última ministración necesita la evaluación final que cumple (HU-3.2-01, FO-PB-509-A).')
        return motivos

    # ---- HU-4.1-03 ----

    def clean(self):
        if self.estado != self.Estado.PAGADA:
            return
        impedimento = impedimento_de_pago(self.solicitud)
        if impedimento:
            raise ValidationError(impedimento)
        errores = {}
        if not self.forma_pago:
            errores['forma_pago'] = 'Elige si se pagó con cheque o por transferencia.'
        elif (self.forma_pago == self.FormaPago.TRANSFERENCIA
              and not CuentaBancaria.objects.filter(solicitud_id=self.solicitud_id).exists()):
            errores['forma_pago'] = 'La persona no tiene datos bancarios: no se puede depositar.'
        if self.importe is None:
            errores['importe'] = 'Captura el importe pagado.'
        elif self.importe != self.monto:
            errores['importe'] = f'El importe debe ser el de la ministración (${self.monto:,.2f}).'
        if not (self.referencia or '').strip():
            errores['referencia'] = 'Captura el número de cheque o la clave de rastreo del depósito.'
        if not self.pagada_el:
            errores['pagada_el'] = 'Captura la fecha del pago.'
        elif self.pagada_el > timezone.localdate():
            errores['pagada_el'] = 'La fecha del pago no puede ser posterior a hoy.'
        elif self.turnada_el and self.pagada_el < self.turnada_el:
            errores['pagada_el'] = f'La fecha del pago no puede ser anterior al turno de la solicitud ({self.turnada_el:%d/%m/%Y}).'
        if not self.comprobante:
            errores['comprobante'] = 'Adjunta la copia del cheque o el comprobante del depósito (PDF).'
        elif not es_pdf(self.comprobante):
            errores['comprobante'] = 'El comprobante debe ser un PDF.'
        if errores:
            raise ValidationError(errores)


def motivos_guardabosques(ministracion):
    """RO PEG 7.2.1 y 8.1.8 l: cada ministración requiere la entrega previa de los reportes mensuales del bloque
    correspondiente y su evaluación favorable del Área Técnica; la última requiere además el informe final evaluado."""
    solicitud = ministracion.solicitud
    motivos = []
    formalizacion = formalizacion_de(solicitud)
    total_periodos = len(periodos_del_contrato(formalizacion)) if formalizacion else ministracion.de_total
    requeridos = min(
        total_periodos,
        (ministracion.numero * total_periodos + ministracion.de_total - 1) // ministracion.de_total,
    )
    enviados = solicitud.reportes.filter(tipo=Reporte.Tipo.PERIODICO).count()
    if enviados == 0:
        motivos.append('La persona Guardabosque todavía no entrega reportes mensuales (RO PEG 7.2.1).')
    elif enviados < requeridos:
        motivos.append(
            f'Para la ministración {ministracion.numero} de {ministracion.de_total} se requieren '
            f'{requeridos} reportes mensuales (lleva {enviados}, RO PEG 7.2.1).'
        )

    evaluaciones = solicitud.inspecciones.filter(resultado=Inspeccion.Resultado.CUMPLE).count()
    if ministracion.es_ultima:
        if not solicitud.inspecciones.filter(
            obligacion=Inspeccion.Obligacion.FINAL,
            resultado=Inspeccion.Resultado.CUMPLE,
        ).exists():
            motivos.append('La última ministración necesita la evaluación final que cumple del Área Técnica (HU-3.2-01, FO-PB-509-A).')
        elif evaluaciones < ministracion.numero:
            motivos.append(
                f'Faltan evaluaciones favorables del Área Técnica para la ministración {ministracion.numero} '
                f'(lleva {evaluaciones} de {ministracion.numero}).'
            )
    elif evaluaciones < ministracion.numero:
        motivos.append(
            f'Falta la evaluación favorable del Área Técnica para la ministración {ministracion.numero} '
            f'(lleva {evaluaciones} de {ministracion.numero}).'
        )
    return motivos


def motivos_segunda_rhf(ministracion):
    """RO RHF 10.1 n, o y t: la segunda ministración se tramita después del aviso de término (informe final) y de la
    verificación final en campo de la Delegación (HU-5.2-01), ya con el monto ajustado al porcentaje realizado
    (RO 7.2; lo ajusta la verificación al firmarse). Si no cumple, no se paga y procede el reintegro (RO 8.1.9 c)."""
    from cierre.models import VerificacionFinal  # aquí adentro: cierre importa finanzas
    solicitud = ministracion.solicitud
    verificacion = VerificacionFinal.objects.filter(solicitud=solicitud).first()
    if verificacion is not None and verificacion.resultado != VerificacionFinal.Resultado.CUMPLE:
        return [f'La verificación final no cumple ({verificacion.resultado_texto.lower()}): no se paga la segunda '
                'ministración y procede el reintegro (RO RHF 8.1.9 c), que gestiona la Unidad Jurídica (HU-4.2-01). '
                'Si la persona termina dentro del plazo, la Delegación puede registrar una nueva visita.']
    motivos = []
    if not solicitud.reportes.filter(tipo=Reporte.Tipo.FINAL).exists():
        motivos.append('Falta el aviso de término de actividades del beneficiario (informe final, RO RHF 10.1 t).')
    if verificacion is None:
        motivos.append('Falta la verificación final en campo de la Delegación Regional (HU-5.2-01, RO RHF 10.1 n).')
    return motivos


def asignar_esquema(solicitud, clave):
    """HU-4.1-01: crea las ministraciones del esquema elegido. Si ya tenía uno y ninguna ministración ha
    avanzado (sin soportes ni trámite), lo reemplaza. Regresa la lista de ministraciones creadas."""
    if solicitud.estado != Solicitud.Estado.BENEFICIARIO or solicitud.monto_aprobado is None:
        raise ValidationError('Las ministraciones se asignan a personas beneficiarias con monto aprobado por el Comité.')
    if formalizacion_de(solicitud) is None:
        raise ValidationError('Primero se formaliza el contrato de adhesión (HU-2.8-01): el pago empieza después de la firma.')
    esquema = next((e for e in esquemas_de(solicitud) if e['clave'] == clave), None)
    if esquema is None:
        raise ValidationError({'esquema': 'Ese esquema no aplica a este programa.'})
    actuales = solicitud.ministraciones.all()
    if actuales.exclude(estado=Ministracion.Estado.PROGRAMADA).exists() or SoporteMinistracion.objects.filter(ministracion__solicitud=solicitud).exists():
        raise ValidationError('Ya hay ministraciones con soportes o en trámite de pago: el esquema ya no se cambia.')
    actuales.delete()
    n = len(esquema['montos'])
    return [
        Ministracion.objects.create(solicitud=solicitud, numero=i, de_total=n, esquema=esquema['nombre'], monto=monto)
        for i, monto in enumerate(esquema['montos'], start=1)
    ]


# ---------- HU-4.1-02 · Soportes de la solicitud de cheque ----------

class SoporteMinistracion(models.Model):
    """Documentación comprobatoria que integra el Área Responsable del Programa para tramitar el pago (ver
    soportes_requeridos). Lo que ya está en el expediente no se repite: contrato firmado (HU-2.8-01), estado de
    cuenta (HU-2.9-01), identificación oficial (HU-1.2-01) y dictámenes (HU-2.3/2.4)."""

    class Tipo(models.TextChoices):
        SOLICITUD_CHEQUE = 'SOLICITUD_CHEQUE', 'Solicitud de cheque o de transferencia'
        # RO MFS 10.1.1 k, RHF 10.1 l y o, PS 10.1 k y n, CC 10.1 XI y XIII, PSAH 10.1 VIII
        OFICIO_DELEGACION = 'OFICIO_DELEGACION', 'Oficio de solicitud de pago de la Delegación Regional Forestal'
        # Opcional: ninguna RO lo pide antes del pago. En PEG el acuse de recibo del depósito se recaba DESPUÉS
        # (RO PEG 10.1 XV); se conserva para las solicitudes que ya lo tienen
        RECIBO = 'RECIBO', 'Recibo firmado por la persona beneficiaria'
        ENTREGABLE = 'ENTREGABLE', 'Entregable de la ministración'
        # RO MFS 10.1.1 l): los núcleos agrarios entregan además el contrato con su prestador de servicios técnicos
        CONTRATO_SERVICIOS = 'CONTRATO_SERVICIOS', 'Contrato de prestación de servicios técnicos firmado y sellado'
        OTRO = 'OTRO', 'Otro soporte'

    ministracion = models.ForeignKey(Ministracion, on_delete=models.CASCADE, related_name='soportes')
    tipo = models.CharField(max_length=20, choices=Tipo.choices)
    archivo = models.FileField(upload_to='pagos/soportes/%Y/%m/')
    cargado_el = models.DateField(default=timezone.localdate)

    class Meta:
        ordering = ['ministracion_id', 'id']
        verbose_name = 'soporte de la solicitud de cheque'
        verbose_name_plural = 'soportes de solicitudes de cheque'

    def clean(self):
        if self.ministracion_id and self.ministracion.estado != Ministracion.Estado.PROGRAMADA:
            raise ValidationError('La solicitud de cheque ya se turnó a Finanzas: ya no se le agregan soportes.')
        if self.archivo and not self.archivo.name.lower().endswith(FORMATOS_SOPORTE):
            raise ValidationError({'archivo': 'Los soportes deben ser PDF, JPG o PNG.'})
        if (self.tipo == self.Tipo.OFICIO_DELEGACION and self.ministracion_id and SoporteMinistracion.objects
                .filter(ministracion_id=self.ministracion_id, tipo=self.tipo).exclude(pk=self.pk).exists()):
            raise ValidationError({'tipo': 'La Delegación ya emitió el oficio de solicitud de pago de esta ministración.'})


def soportes_requeridos(ministracion):
    """Tipos de soporte que pide cada ministración:
      · todas: la solicitud de cheque o de transferencia que genera el Área Responsable del Programa;
      · todas menos PEG: el oficio de solicitud de pago de la Delegación Regional, porque la solicitud del recurso
        se genera "posterior a la recepción del oficio de solicitud de pago de la Delegación Regional" (RO MFS
        10.1.1 k, RHF 10.1 l y o, PS 10.1 k y n, CC 10.1 XI y XIII; PSAH 10.1 VIII lo llama "Oficio de solicitud").
        En PEG la solicitud se genera tras la evaluación interna de participación (RO PEG 10.1 XIII), que ya
        revisa motivos_guardabosques().
    En MFS además:
      · la primera, si es núcleo agrario, el contrato de prestación de servicios técnicos firmado y sellado
        (RO MFS 10.1.1 l: el recurso se entrega "una vez que cuente con el Contrato de Adhesión y en su caso el
        contrato de Prestación de Servicios Técnicos ... (en caso de núcleos agrarios)");
      · la segunda, su entregable: la bitácora para autorizar el Programa de Manejo (ETF) o la solicitud de
        auditoría (FSC), RO MFS 7.2 y 10.1.1 m)."""
    tipos = [SoporteMinistracion.Tipo.SOLICITUD_CHEQUE]
    solicitud = ministracion.solicitud
    if solicitud.convocatoria.programa.clave != PROGRAMA_PEG:
        tipos.append(SoporteMinistracion.Tipo.OFICIO_DELEGACION)
    if solicitud.convocatoria.programa.clave == PROGRAMA_MFS:
        if ministracion.numero == 1 and solicitud.tipo_persona == 'Núcleo Agrario':
            tipos.append(SoporteMinistracion.Tipo.CONTRATO_SERVICIOS)
        if ministracion.numero > 1:
            tipos.append(SoporteMinistracion.Tipo.ENTREGABLE)
    return tipos


def entregable_de_la_persona(solicitud):
    """El entregable que la persona beneficiaria ya envió desde su cuenta (HU-3.1-01), o None. Vale como soporte
    de la segunda ministración: así no hay que volver a subir el mismo documento."""
    return solicitud.reportes.filter(tipo=Reporte.Tipo.ENTREGABLE).first()


def total_pagado(solicitud):
    return solicitud.ministraciones.filter(estado=Ministracion.Estado.PAGADA).aggregate(s=Sum('importe'))['s'] or Decimal(0)


# ---------- HU-4.2-01 y HU-4.2-02 · Reintegros ----------

class Reintegro(models.Model):
    """Requerimiento de devolución del apoyo que registra y notifica la Unidad Jurídica (N16), previo acuerdo
    del Comité (RO PEG 8.1.9.3). Lleva la cuenta bancaria de PROBOSQUE que da la Dirección de Administración y
    Finanzas. Con una determinación autorizada se registra el bloqueo: la persona no puede volver a postularse
    (RO, requisitos: no tener reintegros pendientes de convocatorias anteriores).
    Por definir: registrar que la persona ya devolvió el dinero; por ahora el bloqueo se quita en el admin."""

    class Causa(models.TextChoices):
        INCUMPLIMIENTO = 'INCUMPLIMIENTO', 'Incumplimiento de las Reglas de Operación o del contrato'
        INFORMACION_FALSA = 'INFORMACION_FALSA', 'Información falsa o conflicto en el predio'
        PAGO_DE_MAS = 'PAGO_DE_MAS', 'Pago distinto al asignado (depositado de más)'
        CAMBIO_USO_SUELO = 'CAMBIO_USO_SUELO', 'Cambio de uso de suelo no reportado'
        DESISTIMIENTO = 'DESISTIMIENTO', 'Desistimiento después de recibir el apoyo'
        OTRA = 'OTRA', 'Otra que determine la instancia normativa'

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='reintegros')
    causa = models.CharField(max_length=20, choices=Causa.choices)
    motivo = models.TextField()  # explicación para la persona beneficiaria
    importe = models.DecimalField(max_digits=12, decimal_places=2)
    # Cuenta de PROBOSQUE donde se devuelve el dinero
    banco = models.CharField(max_length=100)
    clabe = models.CharField(max_length=18)
    titular = models.CharField(max_length=200)
    notificado_el = models.DateField(default=timezone.localdate, editable=False)
    # Bloqueo para nuevas postulaciones: solo con una determinación autorizada (acuerdo o resolución en PDF)
    bloqueo = models.BooleanField(default=False)
    determinacion = models.FileField(upload_to='reintegros/determinaciones/%Y/', blank=True)

    class Meta:
        ordering = ['-notificado_el', '-id']
        verbose_name = 'reintegro'
        verbose_name_plural = 'reintegros'

    def __str__(self):
        return f'Reintegro de ${self.importe:,.2f} · {self.solicitud}'

    def clean(self):
        if not self.solicitud_id:
            return
        pagado = total_pagado(self.solicitud)
        if pagado <= 0:
            raise ValidationError('La persona todavía no recibe ningún pago: no hay nada que reintegrar.')
        errores = {}
        if not (self.motivo or '').strip():
            errores['motivo'] = 'Explica el motivo del reintegro.'
        if self.importe is None or self.importe <= 0:
            errores['importe'] = 'El importe debe ser mayor que cero.'
        elif self.importe > pagado:
            errores['importe'] = f'El importe no puede ser mayor que lo pagado (${pagado:,.2f}).'
        if not clabe_valida(self.clabe or ''):
            errores['clabe'] = 'La CLABE de PROBOSQUE debe tener 18 dígitos y un dígito de control válido.'
        if self.bloqueo and not self.determinacion:
            errores['determinacion'] = 'El bloqueo necesita la determinación autorizada (PDF).'
        elif self.determinacion and not es_pdf(self.determinacion):
            errores['determinacion'] = 'La determinación debe ser un PDF.'
        if errores:
            raise ValidationError(errores)


class SoporteReintegro(models.Model):
    """Soportes del reintegro: acuerdo del Comité, acta de inspección, dictamen, etc. (PDF, JPG o PNG)."""
    reintegro = models.ForeignKey(Reintegro, on_delete=models.CASCADE, related_name='soportes')
    archivo = models.FileField(upload_to='reintegros/soportes/%Y/')

    class Meta:
        verbose_name = 'soporte del reintegro'
        verbose_name_plural = 'soportes de reintegros'

    def clean(self):
        if self.archivo and not self.archivo.name.lower().endswith(FORMATOS_SOPORTE):
            raise ValidationError({'archivo': 'Los soportes deben ser PDF, JPG o PNG.'})


def bloqueo_de(correo, nombres, primer_apellido, segundo_apellido=''):
    """HU-4.2-01: reintegro con bloqueo de la misma persona (mismo correo o mismo nombre completo), o None.
    Lo usa Solicitud.clean() para impedir nuevas postulaciones."""
    mismo_nombre = Q(
        solicitud__nombres__iexact=(nombres or '').strip(),
        solicitud__primer_apellido__iexact=(primer_apellido or '').strip(),
        solicitud__segundo_apellido__iexact=(segundo_apellido or '').strip(),
    )
    return (
        Reintegro.objects.filter(bloqueo=True)
        .filter(Q(solicitud__correo__iexact=(correo or '').strip()) | mismo_nombre)
        .select_related('solicitud').first()
    )


# ---------- N9 · Suspensión temporal y baja del programa (RO MFS 8.1.9) ----------

class Sancion(models.Model):
    """El Comité suspende o da de baja a una persona beneficiaria (servicio 4.2, N9).
    SUSPENSION (8.1.9.1): los pagos se detienen hasta la fecha que fija el Comité para subsanar; si subsana,
      se levanta; si no, procede la baja.
    BAJA (8.1.9.2): la solicitud pasa a estado BAJA. Si la causa es un incumplimiento, la persona entra al
      Listado de Personas Beneficiarias Incumplidas y no puede volver a postularse (RO 8.1.1.3, inelegibles a)
      hasta que compruebe que cumplió; entonces se "levanta" (sale del listado) y su estado sigue en BAJA."""

    class Tipo(models.TextChoices):
        SUSPENSION = 'SUSPENSION', 'Suspensión temporal'
        BAJA = 'BAJA', 'Baja del programa'

    class Causa(models.TextChoices):
        INFORMACION_FALSA = 'INFORMACION_FALSA', 'Información falsa o no veraz (8.1.9.1; 8.1.9.2 b y f)'
        INCUMPLIMIENTO = 'INCUMPLIMIENTO', 'Incumplimiento de obligaciones o de las condiciones de elegibilidad (8.1.8; 8.1.9.2 a y g)'
        CONFLICTO = 'CONFLICTO', 'Conflicto o litigio de propiedad, posesión o representación (8.1.9.2 c)'
        DESVIO = 'DESVIO', 'Uso de los recursos para fines distintos (8.1.9.2 d)'
        SIN_FIRMA = 'SIN_FIRMA', 'No firmó el contrato en 10 días hábiles o no entregó la documentación (8.1.9.2 e)'
        DESISTIMIENTO = 'DESISTIMIENTO', 'Desistimiento por escrito (8.1.9.2 h)'
        FALLECIMIENTO = 'FALLECIMIENTO', 'Fallecimiento sin aviso de la segunda persona beneficiaria en 30 días hábiles (8.1.9.2 i)'
        VENTA_ILEGAL = 'VENTA_ILEGAL', 'Venta ilegal de producto forestal maderable (8.1.9.2 j)'
        DOBLE_APOYO = 'DOBLE_APOYO', 'Otro programa con el mismo propósito en la misma área (8.1.9.2 k)'
        SIN_ACTA = 'SIN_ACTA', 'Sin acta de elección de órganos de representación (8.1.9.2 l)'

    # Bajas que no son incumplimiento: no meten a la persona al Listado de Incumplidas
    SIN_BLOQUEO = {Causa.DESISTIMIENTO, Causa.FALLECIMIENTO}

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='sanciones')
    tipo = models.CharField(max_length=10, choices=Tipo.choices)
    causa = models.CharField(max_length=20, choices=Causa.choices)
    motivo = models.TextField()  # lo que se informa a la persona
    determinacion = models.FileField(upload_to='sanciones/%Y/')  # acuerdo del Comité (PDF)
    fecha = models.DateField(default=timezone.localdate)
    hasta = models.DateField(null=True, blank=True)  # suspensión: plazo para subsanar que fija el Comité
    levantada_el = models.DateField(null=True, blank=True)  # suspensión subsanada o salida del Listado de Incumplidas
    nota_levantamiento = models.TextField(blank=True)

    class Meta:
        ordering = ['-fecha', '-id']
        verbose_name = 'sanción'
        verbose_name_plural = 'sanciones'

    def __str__(self):
        return f'{self.get_tipo_display()} · {self.solicitud}'

    @property
    def vigente(self):
        return self.levantada_el is None

    @property
    def bloquea(self):
        """¿Deja a la persona en el Listado de Personas Beneficiarias Incumplidas?"""
        return self.tipo == self.Tipo.BAJA and self.vigente and self.causa not in self.SIN_BLOQUEO

    def clean(self):
        if not self.solicitud_id:
            return
        errores = {}
        if self._state.adding:
            if self.solicitud.estado != Solicitud.Estado.BENEFICIARIO:
                raise ValidationError('Solo se suspende o da de baja a personas beneficiarias en el programa.')
            if (self.tipo == self.Tipo.SUSPENSION
                    and self.solicitud.sanciones.filter(tipo=self.Tipo.SUSPENSION, levantada_el__isnull=True).exists()):
                raise ValidationError('La persona ya tiene una suspensión vigente. Levántala o da de baja.')
        if not (self.motivo or '').strip():
            errores['motivo'] = 'Escribe el motivo que se le informará a la persona.'
        if self.fecha and self.fecha > timezone.localdate():
            errores['fecha'] = 'La fecha del acuerdo no puede ser posterior a hoy.'
        if self.tipo == self.Tipo.SUSPENSION:
            if not self.hasta:
                errores['hasta'] = 'Fija hasta cuándo tiene para subsanar (periodo que determina el Comité, RO 8.1.9.1).'
            elif self.fecha and self.hasta <= self.fecha:
                errores['hasta'] = 'El plazo para subsanar debe ser posterior a la fecha del acuerdo.'
        else:
            self.hasta = None
        if not self.determinacion:
            errores['determinacion'] = 'Adjunta el acuerdo del Comité (PDF).'
        elif not es_pdf(self.determinacion):
            errores['determinacion'] = 'El acuerdo debe ser un PDF.'
        if errores:
            raise ValidationError(errores)


def impedimento_de_pago(solicitud):
    """Motivo por el que no se puede pagar (baja o suspensión vigente), o None."""
    if solicitud.estado == Solicitud.Estado.BAJA:
        return 'La persona fue dada de baja del programa: ya no se le paga (RO 8.1.9.2).'
    suspension = solicitud.sanciones.filter(tipo=Sancion.Tipo.SUSPENSION, levantada_el__isnull=True).first()
    if suspension:
        return (f'El apoyo está suspendido desde el {suspension.fecha:%d/%m/%Y} (plazo para subsanar: '
                f'{suspension.hasta:%d/%m/%Y}). Se paga cuando el Comité levante la suspensión (RO 8.1.9.1).')
    return None


def baja_que_bloquea(correo, nombres, primer_apellido, segundo_apellido=''):
    """Baja vigente por incumplimiento de la misma persona (mismo correo o nombre completo), o None.
    Es el Listado de Personas Beneficiarias Incumplidas (RO 8.1.1.3, inelegibles a)."""
    mismo_nombre = Q(
        solicitud__nombres__iexact=(nombres or '').strip(),
        solicitud__primer_apellido__iexact=(primer_apellido or '').strip(),
        solicitud__segundo_apellido__iexact=(segundo_apellido or '').strip(),
    )
    return (
        Sancion.objects.filter(tipo=Sancion.Tipo.BAJA, levantada_el__isnull=True)
        .exclude(causa__in=Sancion.SIN_BLOQUEO)
        .filter(Q(solicitud__correo__iexact=(correo or '').strip()) | mismo_nombre)
        .select_related('solicitud').first()
    )