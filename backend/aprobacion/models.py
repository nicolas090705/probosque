# Módulo 2 · Aprobación (servicios 2.1 a 2.9)
# HU-2.3-01 (dictamen técnico), HU-2.4-01 (dictamen jurídico), HU-2.8-01 (formalización del contrato)
# y HU-2.9-01 (cuenta bancaria).
# La HU-2.1-01 (cotejo) usa los métodos de Solicitud.
import hashlib
from datetime import date
from decimal import Decimal, InvalidOperation

from django.contrib.gis.db.models import PolygonField
from django.core.exceptions import ValidationError
from django.db import models, transaction
from django.utils import timezone

from registro.apoyos import PROGRAMA_MFS
from registro.models import Convocatoria, Solicitud
from registro.validadores import clabe_valida

from . import criterios_mfs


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
        if not clabe_valida(self.clabe or ''):
            errores['clabe'] = 'La CLABE debe tener 18 dígitos y un dígito de control válido.'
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


def dictamenes_requeridos(solicitud):
    """Qué dictámenes necesita una solicitud para ser factible. RO MFS 8.1.1.3: técnico y jurídico.
    Los demás programas, por ahora, solo el jurídico (su dictamen técnico aún no está en el sistema)."""
    if solicitud.convocatoria.programa.clave == PROGRAMA_MFS:
        return [Dictamen.Tipo.TECNICO, Dictamen.Tipo.JURIDICO]
    return [Dictamen.Tipo.JURIDICO]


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
            raise ValidationError({'tipo': 'El dictamen técnico de este programa todavía no está en el sistema; '
                                           'por ahora solo Manejo Forestal Sustentable lo tiene.'})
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

    # ---------- HU-2.3-01 · Dictamen técnico ----------

    def evaluar_tecnico(self):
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

    # ---------- Efecto en la solicitud ----------

    def nota_historial(self):
        area = 'El área técnica' if self.tipo == self.Tipo.TECNICO else 'La Unidad Jurídica'
        texto = f'{area} emitió dictamen {self.get_tipo_display().lower()} {"favorable" if self.resultado == self.Resultado.FAVORABLE else "desfavorable"}.'
        if self.tipo == self.Tipo.TECNICO and self.puntaje is not None:
            texto += f' Puntaje: {self.puntaje} de 100.'
        if self.observaciones.strip():
            texto += f' Observaciones: {self.observaciones.strip()}'
        return texto

    def save(self, *args, **kwargs):
        nuevo = self._state.adding
        if nuevo and self.tipo == self.Tipo.TECNICO:
            self.evaluar_tecnico()  # el serializer validó otra copia: aquí se recalcula sobre la que se guarda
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
        maxima = superficie_solicitada(self.solicitud)
        if maxima is not None and self.superficie > maxima:
            raise ValidationError({'superficie': f'La superficie aprobada no puede ser mayor que la solicitada ({maxima:g} ha).'})
        if not (self.fundamento or '').strip():
            raise ValidationError({'fundamento': 'Escribe el fundamento legal aplicable.'})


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
            self.nueva_titular = ''
        if errores:
            raise ValidationError(errores)
