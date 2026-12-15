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
from django.db import models, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from aprobacion.models import CuentaBancaria, superficie_solicitada
from registro.apoyos import MINIMO_EJECUCION_PS, PROGRAMA_MFS, PROGRAMA_PS, PROGRAMA_RHF, ajuste_ps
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
    # La persona beneficiaria confirma desde su cuenta si le llegó el pago (None = todavía no contesta)
    recibida = models.BooleanField(null=True, blank=True)
    recibida_el = models.DateField(null=True, blank=True)
    nota_recepcion = models.TextField(blank=True)  # qué pasó, si contestó que no
    # Plantaciones: el cheque es excepcional; lleva la causa y el visto bueno de la Dirección (RO PS 7.1)
    justificacion_cheque = models.TextField(blank=True)
    visto_bueno_cheque = models.FileField(upload_to='pagos/vistos-buenos/%Y/', blank=True)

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
        elif self.es_ultima and self.numero > 1 and clave == PROGRAMA_PS:
            motivos += motivos_segunda_ps(self)
        elif (self.es_ultima and self.numero > 1 and clave not in (PROGRAMA_PEG, PROGRAMA_MFS)
                and not solicitud.inspecciones.filter(obligacion=Inspeccion.Obligacion.FINAL,
                                                      resultado=Inspeccion.Resultado.CUMPLE).exists()):
            # La segunda (30%) se paga al concluir las actividades, con el Informe Final de Actividades revisado
            motivos.append('La última ministración necesita la evaluación final que cumple (HU-3.2-01, FO-PB-509-A).')
        return motivos

    # ---- Confirmación de la persona beneficiaria ----

    def confirmar_recepcion(self, recibida, nota=''):
        """La persona dice si recibió el pago. Un "no" se puede corregir a "sí" cuando le llegue; un "sí" ya no cambia.
        Lo deja en el historial y, al recibir la última ministración, anota que recibió todo su apoyo."""
        if self.estado != self.Estado.PAGADA:
            raise ValidationError('Todavía no hay un pago registrado de esta ministración.')
        if self.recibida:
            raise ValidationError('Ya confirmaste que recibiste este pago.')
        nota = (nota or '').strip()
        if not recibida and not nota:
            raise ValidationError({'nota': 'Cuéntanos qué pasó para que Finanzas lo revise.'})
        self.recibida, self.recibida_el = recibida, timezone.localdate()
        self.nota_recepcion = '' if recibida else nota
        self.save(update_fields=['recibida', 'recibida_el', 'nota_recepcion'])
        cual = f'la ministración {self.numero} de {self.de_total} (${self.importe:,.2f})'
        if not recibida:
            self.solicitud.anotar(f'La persona beneficiaria informó que NO ha recibido {cual}: {nota}', evento='PAGO_NO_RECIBIDO')
            return
        self.solicitud.anotar(f'La persona beneficiaria confirmó que recibió {cual}.', evento='PAGO_RECIBIDO')
        # Una segunda ministración ajustada a $0 (Plantaciones con 70% ejecutado) no se paga: no queda pendiente
        if not self.solicitud.ministraciones.exclude(recibida=True).exclude(monto=0).exists():
            recibidas = self.solicitud.ministraciones.filter(recibida=True)
            total = recibidas.aggregate(t=Sum('importe'))['t']
            self.solicitud.anotar(f'La persona beneficiaria recibió todo su apoyo: ${total:,.2f} en {recibidas.count()} '
                                  'ministración(es).', evento='APOYO_RECIBIDO_COMPLETO')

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
        if self.forma_pago == self.FormaPago.CHEQUE and self.solicitud.convocatoria.programa.clave == PROGRAMA_PS:
            if not self.justificacion_cheque.strip():
                errores['justificacion_cheque'] = ('En Plantaciones se paga por transferencia; el cheque es excepcional: '
                                                   'escribe la causa justificada (RO PS 7.1).')
            if not self.visto_bueno_cheque or not es_pdf(self.visto_bueno_cheque):
                errores['visto_bueno_cheque'] = ('Adjunta en PDF el visto bueno del titular de la Dirección de Restauración '
                                                 'y Fomento Forestal (RO PS 7.1).')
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


def verificacion_ps(solicitud):
    """Plantaciones: la verificación final en campo más reciente (evaluación final de HU-3.2-01), o None."""
    return solicitud.inspecciones.filter(obligacion=Inspeccion.Obligacion.FINAL).order_by('-fecha', '-id').first()


def segunda_ajustada_ps(ministracion):
    """Plantaciones: monto de la segunda ministración según lo ejecutado en campo (RO PS 7.2: "el 30% o en su
    caso la parte proporcional del porcentaje realizado"). Apoyo final = monto aprobado × porcentaje ejecutado;
    la segunda es lo que falta después de lo ya pagado. None si todavía no hay verificación que cumple."""
    solicitud = ministracion.solicitud
    verificacion = verificacion_ps(solicitud)
    if (verificacion is None or verificacion.resultado != Inspeccion.Resultado.CUMPLE
            or verificacion.porcentaje_ejecutado is None):
        return None
    final = ajuste_ps(solicitud.monto_aprobado, verificacion.porcentaje_ejecutado)
    if final is None:
        return None
    return min(ministracion.monto, max(Decimal(0), final - total_pagado(solicitud)))


def motivos_segunda_ps(ministracion):
    """Plantaciones: la segunda ministración se tramita con la verificación en campo de la Delegación
    (RO PS 10.1 m y n). Con menos del 70% ejecutado o la planta concentrada no se paga: procede el reintegro
    (RO 7.2 criterios generales 9 y 10, y 8.1.9 c)."""
    verificacion = verificacion_ps(ministracion.solicitud)
    if verificacion is None:
        return ['Falta la verificación final en campo de la Delegación (evaluación final, HU-3.2-01; RO PS 10.1 m).']
    if verificacion.resultado != Inspeccion.Resultado.CUMPLE:
        ejecutado = verificacion.porcentaje_ejecutado
        if ejecutado is not None and ejecutado < MINIMO_EJECUCION_PS:
            causa = f'se ejecutó el {float(ejecutado):g}% de la superficie (menos del {float(MINIMO_EJECUCION_PS):g}%)'
        elif verificacion.planta_distribuida is False:
            causa = 'la planta no se distribuyó en el total de la superficie asignada'
        else:
            causa = 'la verificación final no cumple'
        return [f'No procede la segunda ministración: {causa}. Corresponde el reintegro que notifica '
                'la Unidad Jurídica (RO PS 8.1.9 c; HU-4.2-01).']
    if segunda_ajustada_ps(ministracion) == 0:
        return [f'Se ejecutó el {float(verificacion.porcentaje_ejecutado):g}% de la superficie: el apoyo ajustado ya se '
                'cubrió con la primera ministración; no hay segunda ministración que tramitar (RO PS 7.2).']
    return []


def ajustar_segunda_ps(ministracion):
    """Al turnar la segunda ministración de Plantaciones, su monto se ajusta a lo ejecutado en campo.
    Regresa el texto para el historial, o '' si no hubo ajuste (otro programa, o se ejecutó el 100%)."""
    if not (ministracion.es_ultima and ministracion.numero > 1
            and ministracion.solicitud.convocatoria.programa.clave == PROGRAMA_PS):
        return ''
    ajustado = segunda_ajustada_ps(ministracion)
    if ajustado is None or ajustado == ministracion.monto:
        return ''
    anterior, ministracion.monto = ministracion.monto, ajustado
    ministracion.save(update_fields=['monto'])
    ejecutado = verificacion_ps(ministracion.solicitud).porcentaje_ejecutado
    return (f' El monto se ajustó de ${anterior:,.2f} a ${ajustado:,.2f} porque se ejecutó el {float(ejecutado):g}% '
            'de la superficie (parte proporcional, RO PS 7.2).')


def asignar_esquema(solicitud, clave):
    """HU-4.1-01: crea las ministraciones del esquema elegido. Si ya tenía uno y ninguna ministración ha
    avanzado (sin soportes ni trámite), lo reemplaza. Regresa la lista de ministraciones creadas."""
    if solicitud.estado != Solicitud.Estado.BENEFICIARIO or solicitud.monto_aprobado is None:
        raise ValidationError('Las ministraciones se asignan a personas beneficiarias con monto aprobado por el Comité.')
    if formalizacion_de(solicitud) is None:
        raise ValidationError('Primero se formaliza el contrato de adhesión (HU-2.8-01): el pago empieza después de la firma.')
    if solicitud.convocatoria.programa.clave == PROGRAMA_PS and solicitud.monto_aprobado == 0:
        # RO PS 7.2: el concepto III nunca lleva recurso; el II tampoco cuando no hubo disponibilidad presupuestal
        raise ValidationError('Este apoyo no recibe recurso económico (RO PS 7.2, concepto III, o concepto II sin '
                              'presupuesto): no hay ministraciones que asignar; el apoyo es la planta.')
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
        if (self.tipo != self.Tipo.OTRO and self.ministracion_id and SoporteMinistracion.objects
                .filter(ministracion_id=self.ministracion_id, tipo=self.tipo).exclude(pk=self.pk).exists()):
            raise ValidationError({'tipo': f'Esta ministración ya tiene: {self.get_tipo_display().lower()}. Se sube una sola vez.'})
        # Plantaciones: los documentos de la segunda ministración llevan el monto que corresponde a lo ejecutado, así
        # que se generan después de la verificación final en campo (RO PS 7.2 y 10.1 m y n)
        if (self.tipo in (self.Tipo.OFICIO_DELEGACION, self.Tipo.SOLICITUD_CHEQUE) and self.ministracion_id
                and self.ministracion.es_ultima and self.ministracion.numero > 1
                and self.ministracion.solicitud.convocatoria.programa.clave == PROGRAMA_PS):
            motivos = motivos_segunda_ps(self.ministracion)
            if motivos:
                raise ValidationError(motivos)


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
    El bloqueo es el "Listado de Personas Beneficiarias Incumplidas". Para salir de él (RO PS 8.1.9, últimos
    párrafos): 1) se registra la devolución, 2) la persona presenta un escrito libre y 3) el Comité lo aprueba."""

    class Causa(models.TextChoices):
        INCUMPLIMIENTO = 'INCUMPLIMIENTO', 'Incumplimiento de las Reglas de Operación o del contrato'
        INFORMACION_FALSA = 'INFORMACION_FALSA', 'Información falsa o conflicto en el predio'
        PAGO_DE_MAS = 'PAGO_DE_MAS', 'Pago distinto al asignado (depositado de más)'
        CAMBIO_USO_SUELO = 'CAMBIO_USO_SUELO', 'Cambio de uso de suelo no reportado'
        DESISTIMIENTO = 'DESISTIMIENTO', 'Desistimiento después de recibir el apoyo'
        PLANTA_SIN_PLANTAR = 'PLANTA_SIN_PLANTAR', 'Planta entregada que no se estableció (RO PS 8.1.9 c)'
        OTRA = 'OTRA', 'Otra que determine la instancia normativa'

    solicitud = models.ForeignKey(Solicitud, on_delete=models.PROTECT, related_name='reintegros')
    causa = models.CharField(max_length=20, choices=Causa.choices)
    motivo = models.TextField()  # explicación para la persona beneficiaria
    importe = models.DecimalField(max_digits=12, decimal_places=2)
    # Planta no establecida: piezas × precio de venta oficial o costo de producción (RO PS 8.1.9 c, inciso d)
    plantas_no_establecidas = models.PositiveIntegerField(null=True, blank=True)
    precio_planta = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    # Cuenta de PROBOSQUE donde se devuelve el dinero
    banco = models.CharField(max_length=100)
    clabe = models.CharField(max_length=18)
    titular = models.CharField(max_length=200)
    notificado_el = models.DateField(default=timezone.localdate, editable=False)
    # Bloqueo para nuevas postulaciones: solo con una determinación autorizada (acuerdo o resolución en PDF)
    bloqueo = models.BooleanField(default=False)
    determinacion = models.FileField(upload_to='reintegros/determinaciones/%Y/', blank=True)
    # Devolución del dinero: la registra Finanzas o la Unidad Jurídica con el comprobante del depósito
    devuelto_el = models.DateField(null=True, blank=True)
    comprobante_devolucion = models.FileField(upload_to='reintegros/devoluciones/%Y/', blank=True)
    # Salida del Listado de Personas Beneficiarias Incumplidas: escrito libre + acuerdo del Comité
    exclusion_solicitada_el = models.DateField(null=True, blank=True)
    escrito_exclusion = models.FileField(upload_to='reintegros/exclusiones/%Y/', blank=True)
    exclusion_resuelta_el = models.DateField(null=True, blank=True)
    exclusion_aprobada = models.BooleanField(null=True, blank=True)
    acuerdo_exclusion = models.FileField(upload_to='reintegros/exclusiones/%Y/', blank=True)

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
        por_planta = self.causa == self.Causa.PLANTA_SIN_PLANTAR
        if not por_planta and pagado <= 0:
            raise ValidationError('La persona todavía no recibe ningún pago: no hay nada que reintegrar.')
        errores = self._revisar_planta() if por_planta else {}
        if not (self.motivo or '').strip():
            errores['motivo'] = 'Explica el motivo del reintegro.'
        if self.importe is None or self.importe <= 0:
            errores['importe'] = 'El importe debe ser mayor que cero.'
        elif not por_planta and self.importe > pagado:
            errores['importe'] = f'El importe no puede ser mayor que lo pagado (${pagado:,.2f}).'
        if not clabe_valida(self.clabe or ''):
            errores['clabe'] = 'La CLABE de PROBOSQUE debe tener 18 dígitos y un dígito de control válido.'
        if self.bloqueo and not self.determinacion:
            errores['determinacion'] = 'El bloqueo necesita la determinación autorizada (PDF).'
        elif self.determinacion and not es_pdf(self.determinacion):
            errores['determinacion'] = 'La determinación debe ser un PDF.'
        if errores:
            raise ValidationError(errores)

    def _revisar_planta(self):
        """Reintegro del valor de la planta no establecida: solo Plantaciones y solo la que sí se le entregó."""
        if self.solicitud.convocatoria.programa.clave != PROGRAMA_PS:
            return {'causa': 'El reintegro por planta no establecida es de Plantaciones Sustentables (RO PS 8.1.9 c).'}
        entregadas = sum(v.cantidad for v in self.solicitud.vales_planta.filter(entregado_el__isnull=False))
        errores = {}
        if not self.plantas_no_establecidas:
            errores['plantas_no_establecidas'] = 'Escribe cuántas plantas no se establecieron.'
        elif self.plantas_no_establecidas > entregadas:
            errores['plantas_no_establecidas'] = f'Solo se le entregaron {entregadas:,} plantas.'
        if not self.precio_planta or self.precio_planta <= 0:
            errores['precio_planta'] = 'Escribe el precio de venta oficial o el costo de producción por planta.'
        return errores

    def importe_por_planta(self):
        return ((self.plantas_no_establecidas or 0) * (self.precio_planta or Decimal(0))).quantize(Decimal('0.01'))

    @property
    def situacion(self):
        """En qué va el reintegro, en una palabra, para las pantallas."""
        if self.exclusion_aprobada:
            return 'EXCLUIDA'              # el Comité la sacó del Listado de Incumplidas
        if self.exclusion_solicitada_el and self.exclusion_resuelta_el is None:
            return 'EXCLUSION_SOLICITADA'  # espera el acuerdo del Comité
        if self.devuelto_el:
            return 'DEVUELTO'
        return 'PENDIENTE'

    # ----- HU-4.2-01 · Devolución y salida del Listado de Personas Beneficiarias Incumplidas -----

    def registrar_devolucion(self, fecha, comprobante):
        """La persona ya depositó el reintegro: se guarda la fecha y el comprobante. No quita el bloqueo:
        para eso hace falta el escrito libre y el acuerdo del Comité (RO PS 8.1.9)."""
        if self.devuelto_el:
            raise ValidationError(f'La devolución ya se registró el {self.devuelto_el:%d/%m/%Y}.')
        errores = {}
        if fecha > timezone.localdate():
            errores['devuelto_el'] = 'La fecha de la devolución no puede ser posterior a hoy.'
        elif fecha < self.notificado_el:
            errores['devuelto_el'] = f'La devolución no puede ser anterior al requerimiento ({self.notificado_el:%d/%m/%Y}).'
        if not comprobante.name.lower().endswith(FORMATOS_SOPORTE):
            errores['comprobante'] = 'El comprobante debe ser PDF, JPG o PNG.'
        if errores:
            raise ValidationError(errores)
        self.devuelto_el, self.comprobante_devolucion = fecha, comprobante
        with transaction.atomic():
            self.save(update_fields=['devuelto_el', 'comprobante_devolucion'])
            self.solicitud.anotar(
                f'Se registró la devolución del reintegro de ${self.importe:,.2f} el {fecha:%d/%m/%Y}, con comprobante.'
                + (' Sigue en el Listado de Personas Beneficiarias Incumplidas hasta que el Comité apruebe su salida.'
                   if self.bloqueo else ''),
                evento='REINTEGRO_DEVUELTO',
            )

    def solicitar_exclusion(self, escrito):
        """La persona pide salir del Listado de Incumplidas con un escrito libre. Solo sin adeudo (RO PS 8.1.9:
        "que no tengan adeudo con el Organismo"). En ningún caso reclama la ministración pendiente."""
        if not self.bloqueo:
            raise ValidationError('Esta persona no está en el Listado de Personas Beneficiarias Incumplidas.')
        if not self.devuelto_el:
            raise ValidationError('Primero se registra la devolución del reintegro: con adeudo no procede la salida '
                                  'del Listado de Personas Beneficiarias Incumplidas (RO 8.1.9).')
        if self.situacion == 'EXCLUSION_SOLICITADA':
            raise ValidationError('Ya hay una solicitud de salida en espera del acuerdo del Comité.')
        if not es_pdf(escrito):
            raise ValidationError({'escrito': 'El escrito libre debe ser un PDF.'})
        self.exclusion_solicitada_el, self.escrito_exclusion = timezone.localdate(), escrito
        self.exclusion_resuelta_el = self.exclusion_aprobada = None
        self.acuerdo_exclusion = ''
        with transaction.atomic():
            self.save()
            self.solicitud.anotar(
                'La persona presentó su escrito libre para salir del Listado de Personas Beneficiarias Incumplidas. '
                'Lo resuelve el Comité; no puede reclamar la ministración pendiente (RO 8.1.9).',
                evento='EXCLUSION_SOLICITADA',
            )

    def resolver_exclusion(self, aprobada, acuerdo):
        """El Comité de Admisión y Seguimiento aprueba o niega la salida, con su acuerdo en PDF. Si la aprueba,
        se quita el bloqueo y la persona puede volver a postularse."""
        if self.situacion != 'EXCLUSION_SOLICITADA':
            raise ValidationError('No hay una solicitud de salida pendiente de resolver.')
        if not es_pdf(acuerdo):
            raise ValidationError({'acuerdo': 'Adjunta el acuerdo del Comité en PDF.'})
        self.exclusion_resuelta_el, self.exclusion_aprobada, self.acuerdo_exclusion = timezone.localdate(), aprobada, acuerdo
        if aprobada:
            self.bloqueo = False
        with transaction.atomic():
            self.save()
            self.solicitud.anotar(
                ('El Comité aprobó la salida del Listado de Personas Beneficiarias Incumplidas: se quita el bloqueo '
                 'para nuevas postulaciones.') if aprobada else
                'El Comité no aprobó la salida del Listado de Personas Beneficiarias Incumplidas: el bloqueo continúa.',
                evento='EXCLUSION_RESUELTA',
            )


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
            if (self.tipo == self.Tipo.BAJA and self.causa == self.Causa.SIN_FIRMA
                    and self.solicitud.convocatoria.programa.clave == PROGRAMA_PS):
                limite = self.solicitud.fecha_limite_firma
                if limite is not None and timezone.localdate() <= limite:
                    errores['causa'] = (f'Todavía está en plazo para firmar: vence el {limite:%d/%m/%Y} '
                                        '(10 días hábiles, RO PS 8.1.9 b, inciso d).')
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