# Módulo 1 · Convocatoria y registro (servicios 1.1, 1.2 y 1.3)
# Historias de usuario: HU-1.1-01, HU-1.1-02, HU-1.2-01, HU-1.2-02 y HU-1.3-01.

# Se importa "models" desde GeoDjango: trae los campos normales de Django
# y además los geográficos (PointField, MultiPolygonField...).
from datetime import timedelta
from decimal import Decimal

from django.contrib.gis.db import models
from django.core.exceptions import ValidationError
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .apoyos import (
    PROGRAMA_MFS, PROGRAMA_PEG, PROGRAMA_PS, PS_MANTENIMIENTO, PROGRAMA_RHF, calcular_apoyo_mfs, calcular_apoyo_peg, calcular_apoyo_ps,
    calcular_apoyo_rhf, datos_ps_verificados, hectareas_rhf_del_formulario, plantas_ps, validar_formulario_ps,
    validar_formulario_rhf,
)
from .geo import leer_poligono, leer_poligono_subido
from .plazos import sumar_dias_habiles

# Plazos de las RO. Se aplican a los 6 programas mientras el equipo no defina uno por programa.
DIAS_SUBSANACION = 5        # hábiles para entregar faltantes (RO Restauración; la RO de PEG no lo define)
DIAS_AVISO_FALTANTES = 10   # naturales para notificar faltantes (RO PEG 10.1, fracc. VII)
DIAS_DICTAMEN = 45          # hábiles para dictaminar (Convocatoria PEG, Base QUINTA, fracc. II)
DIAS_FIRMA_CONTRATO = 10    # hábiles para firmar el contrato tras ser beneficiaria (RO MFS 8.1.9.2 e, RO PEG 10.1 XII)


class Programa(models.Model):
    """Catálogo de los 6 programas. Los datos se cargan en la migración 0002."""

    clave = models.SlugField(max_length=30, unique=True)  # la usa el frontend: "plantaciones", "guardabosques"...
    siglas = models.CharField(max_length=10)               # prefijo del folio: PEG-2026-0001
    nombre = models.CharField(max_length=100)

    class Meta:
        ordering = ['nombre']

    def __str__(self):
        return self.nombre


class Convocatoria(models.Model):
    """HU-1.1-01 (la Dirección General la publica) y HU-1.1-02 (el público la consulta)."""

    programa = models.ForeignKey(Programa, on_delete=models.PROTECT, related_name='convocatorias')
    fecha_apertura = models.DateField()
    fecha_clausura = models.DateField()
    texto = models.TextField(blank=True)
    archivo_convocatoria = models.FileField(upload_to='convocatorias/archivos/', blank=True)
    reglas_operacion = models.FileField(upload_to='convocatorias/', blank=True)
    # timezone.localdate usa TIME_ZONE (Ciudad de México), no la hora UTC del contenedor
    fecha_publicacion = models.DateField(default=timezone.localdate)

    class Meta:
        ordering = ['-fecha_apertura']

    def __str__(self):
        return f'{self.programa} {self.ejercicio}'

    @property
    def ejercicio(self):
        """Ejercicio fiscal: el año en que abre la convocatoria."""
        return self.fecha_apertura.year

    @property
    def estado(self):
        """Servicio 1.1: 'proxima', 'abierta' o 'cerrada' según el periodo de registro."""
        hoy = timezone.localdate()
        if hoy < self.fecha_apertura:
            return 'proxima'
        if hoy > self.fecha_clausura:
            return 'cerrada'
        return 'abierta'

    def clean(self):
        if self.fecha_apertura and self.fecha_clausura and self.fecha_clausura < self.fecha_apertura:
            raise ValidationError({'fecha_clausura': 'La fecha de clausura debe ser posterior a la de apertura.'})
        # Una sola convocatoria vigente por programa: no se publica otra del mismo programa mientras haya una
        # abierta (o próxima) cuyo periodo de registro se encime con el nuevo. Ya cerrada, sí se publica la siguiente.
        if self.programa_id and self.fecha_apertura and self.fecha_clausura:
            vigente = Convocatoria.objects.filter(
                programa_id=self.programa_id,
                # no cerrada (abierta o próxima) y que siga vigente cuando abra la nueva...
                fecha_clausura__gte=max(timezone.localdate(), self.fecha_apertura),
                # ...y que abra antes de que cierre la nueva: los periodos se enciman
                fecha_apertura__lte=self.fecha_clausura,
            ).exclude(pk=self.pk).order_by('fecha_apertura').first()
            if vigente:
                raise ValidationError(
                    f'Ya hay una convocatoria {vigente.estado} de {vigente.programa} (del {vigente.fecha_apertura:%d/%m/%Y} '
                    f'al {vigente.fecha_clausura:%d/%m/%Y}). Publica la siguiente cuando cierre, con fechas posteriores.'
                )


class Delegacion(models.TextChoices):
    """Delegaciones regionales forestales (ventanillas). El valor es el mismo texto que manda el frontend."""

    TOLUCA = 'Toluca'
    NAUCALPAN = 'Naucalpan'
    TEXCOCO = 'Texcoco'
    TEJUPILCO = 'Tejupilco'
    ATLACOMULCO = 'Atlacomulco'
    COATEPEC_HARINAS = 'Coatepec Harinas'
    VALLE_DE_BRAVO = 'Valle de Bravo'
    AMECAMECA = 'Amecameca'
    JILOTEPEC = 'Jilotepec'


class Solicitud(models.Model):
    """HU-1.2-01 (la registra el solicitante) y HU-1.2-02 (la registra o consulta la ventanilla)."""

    class Estado(models.TextChoices):
        # Mismos valores que ESTADOS en el frontend (src/datos/catalogos.js).
        # En el módulo 1 toda solicitud nace RECIBIDA; los demás los usa el módulo 2.
        RECIBIDA = 'RECIBIDA', 'Recibida en la delegación'
        SUBSANACION = 'SUBSANACION', 'Documentación incompleta, en plazo para subsanar'
        EN_DICTAMEN = 'EN_DICTAMEN', 'Documentación completa, en dictamen'
        JURIDICO_FAVORABLE = 'JURIDICO_FAVORABLE', 'Dictamen jurídico favorable'
        NO_FACTIBLE = 'NO_FACTIBLE', 'No factible'
        BENEFICIARIO = 'BENEFICIARIO', 'Beneficiario (aprobada por el Comité)'  # HU-2.5-01 listado definitivo
        BAJA = 'BAJA', 'Baja del programa'  # N9 · RO MFS 8.1.9.2: la registra el Comité (finanzas.Sancion)

    # Máquina de estados: desde cada estado, a cuáles se puede pasar.
    # Es como el switch de un reducer: cualquier otro cambio se rechaza.
    TRANSICIONES = {
        Estado.RECIBIDA: [Estado.EN_DICTAMEN, Estado.SUBSANACION],              # HU-2.1-01 cotejo
        Estado.SUBSANACION: [Estado.RECIBIDA, Estado.NO_FACTIBLE],              # reenvía, o se desecha si vence el plazo
        Estado.EN_DICTAMEN: [Estado.JURIDICO_FAVORABLE, Estado.NO_FACTIBLE],    # HU-2.4-01 dictamen
        Estado.JURIDICO_FAVORABLE: [Estado.BENEFICIARIO],                       # HU-2.5-01 el Comité aprueba
        Estado.BENEFICIARIO: [Estado.JURIDICO_FAVORABLE, Estado.BAJA],          # reabre el listado o da de baja
    }

    # null=True solo mientras se guarda por primera vez: el folio necesita el id (ver save()).
    folio = models.CharField(max_length=20, unique=True, null=True, blank=True, editable=False)
    usuario = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='beneficiario',
        null=True,
        blank=True,
    )
    convocatoria = models.ForeignKey(Convocatoria, on_delete=models.PROTECT, related_name='solicitudes')

    # Datos generales de la persona solicitante (iguales en los 6 programas)
    tipo_persona = models.CharField(max_length=30)
    nombres = models.CharField(max_length=100)
    primer_apellido = models.CharField(max_length=100)
    segundo_apellido = models.CharField(max_length=100, blank=True)
    telefono = models.CharField(max_length=15)
    correo = models.EmailField()
    delegacion = models.CharField(max_length=30, choices=Delegacion.choices)

    # Predio
    municipio = models.CharField(max_length=100, blank=True)
    # PostGIS. Se llenan solos al subir el archivo SIG (HU-1.3-01); los usará el servicio 2.2.
    poligono = models.MultiPolygonField(srid=4326, null=True, blank=True)  # límites del predio
    ubicacion = models.PointField(srid=4326, null=True, blank=True)        # punto central del predio

    # Lo que cambia de un programa a otro (superficie, concepto, hectáreas, cobeneficiaria...).
    # En PostgreSQL es una columna JSONB: guarda un diccionario completo.
    datos_programa = models.JSONField(default=dict, blank=True)

    class Origen(models.TextChoices):
        # HU-1.2-02: la ventanilla de la Delegación también registra solicitudes de quien llega en persona
        EN_LINEA = 'EN_LINEA', 'En línea (el solicitante)'
        VENTANILLA = 'VENTANILLA', 'Ventanilla de la Delegación'

    origen = models.CharField(max_length=10, choices=Origen.choices, default=Origen.EN_LINEA)
    estado = models.CharField(max_length=20, choices=Estado.choices, default=Estado.RECIBIDA)
    fecha_registro = models.DateField(default=timezone.localdate, editable=False)
    limite_subsanacion = models.DateField(null=True, blank=True)
    historial = models.JSONField(default=list, blank=True, editable=False)  # [{fecha, estado, nota}]

    # HU-2.5-01: se llenan cuando el Comité aprueba el listado definitivo (estado BENEFICIARIO)
    # y se vacían si lo reabre. null en folio_proyecto permite que sea único sin chocar entre vacíos.
    folio_proyecto = models.CharField(max_length=30, unique=True, null=True, blank=True, editable=False)
    monto_aprobado = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True, editable=False)
    fecha_aprobacion_comite = models.DateField(null=True, blank=True, editable=False)

    class Meta:
        ordering = ['-fecha_registro', '-id']
        verbose_name_plural = 'solicitudes'  # si no, Django pondría "solicituds"

    def __str__(self):
        return self.folio or f'Solicitud sin folio ({self.nombres})'

    def clean(self):
        # Servicio 1.1: solo se registran solicitudes dentro del periodo de la convocatoria
        if self._state.adding and self.convocatoria_id and self.convocatoria.estado != 'abierta':
            c = self.convocatoria
            raise ValidationError(
                f'La convocatoria no está abierta. El registro es del {c.fecha_apertura:%d/%m/%Y} '
                f'al {c.fecha_clausura:%d/%m/%Y}.'
            )
        # HU-4.2-01: quien tiene un reintegro con bloqueo no puede volver a postularse.
        # Import aquí adentro porque finanzas importa este archivo (evita el import circular).
        if self._state.adding:
            from finanzas.models import bloqueo_de
            bloqueo = bloqueo_de(self.correo, self.nombres, self.primer_apellido, self.segundo_apellido)
            if bloqueo:
                raise ValidationError(
                    f'La persona tiene un bloqueo por el reintegro pendiente de la solicitud {bloqueo.solicitud.folio}: '
                    'no puede presentar nuevas solicitudes. Acuda a la Unidad Jurídica de PROBOSQUE.'
                )
        # FO-PB-501B, III: se pide UN concepto, a) estudios técnicos o b) certificación FSC, no los dos.
        # Solo al registrar: las solicitudes anteriores a esta regla se quedan como están.
        if self._state.adding and self.convocatoria_id and self.convocatoria.programa.clave == PROGRAMA_MFS:
            datos = self.datos_programa or {}
            if datos.get('estudiosTecnicos') and datos.get('certificacionesFsc'):
                raise ValidationError({'datos_programa': 'Elige solo un concepto de apoyo: a) Estudios técnicos '
                                                         'forestales o b) Certificación internacional FSC, no los dos.'})
        # RO MFS 8.1.1.3, inelegibles: baja por incumplimiento (Listado de Personas Beneficiarias Incumplidas),
        # apoyo de CONAFOR con el mismo propósito y haber sido beneficiaria antes para la misma modalidad
        if self._state.adding:
            from finanzas.models import baja_que_bloquea
            baja = baja_que_bloquea(self.correo, self.nombres, self.primer_apellido, self.segundo_apellido)
            if baja:
                raise ValidationError(
                    f'La persona está en el Listado de Personas Beneficiarias Incumplidas por la baja de la solicitud '
                    f'{baja.solicitud.folio}: no puede presentar nuevas solicitudes (RO 8.1.1.3, inelegibles a).'
                )
        if self._state.adding and self.convocatoria_id and self.convocatoria.programa.clave == PROGRAMA_MFS:
            datos = self.datos_programa or {}
            if datos.get('apoyoConafor') == 'Sí':
                raise ValidationError({'datos_programa': 'El predio ya recibe apoyos de CONAFOR con el mismo propósito: '
                                                         'no es elegible (RO MFS 8.1.1.3, inelegibles e).'})
            repetida = beneficiaria_anterior_mfs(self)
            if repetida:
                raise ValidationError({'datos_programa': f'Ya fuiste persona beneficiaria del programa para '
                                                         f'"{repetida[1]}" (solicitud {repetida[0]}): no se apoya dos '
                                                         f'veces la misma modalidad (RO MFS 8.1.1.3, inelegibles c).'})
        # RO MFS 7.2: el monto sale de la tabla; si la solicitud no encaja en ninguna modalidad, no se registra
        if self.convocatoria_id and self.convocatoria.programa.clave == PROGRAMA_MFS:
            try:
                calcular_apoyo_mfs(self.datos_programa or {})
            except ValueError as error:
                raise ValidationError({'datos_programa': str(error)})
        # RO RHF 7.2 y 8.1.1.1 c): superficie mínima, modalidad y hectáreas por concepto.
        # Solo al registrar: las solicitudes anteriores a esta regla no se bloquean.
        if self._state.adding and self.convocatoria_id and self.convocatoria.programa.clave == PROGRAMA_RHF:
            try:
                validar_formulario_rhf(self.datos_programa or {})
            except ValueError as error:
                raise ValidationError({'datos_programa': str(error)})
        # RO PS 7.2: concepto de apoyo y superficie mínima y máxima de cada concepto.
        # Solo al registrar: las solicitudes anteriores a esta regla no se bloquean.
        if self._state.adding and self.convocatoria_id and self.convocatoria.programa.clave == PROGRAMA_PS:
            try:
                validar_formulario_ps(self.datos_programa or {})
            except ValueError as error:
                raise ValidationError({'datos_programa': str(error)})

    def save(self, *args, **kwargs):
        if self._state.adding and not self.historial:
            self.historial = [{
                'fecha': self.fecha_registro.isoformat(),
                'estado': self.Estado.RECIBIDA,
                'nota': ('Solicitud registrada en la ventanilla de la Delegación.'
                         if self.origen == self.Origen.VENTANILLA else 'Solicitud registrada.'),
            }]
        super().save(*args, **kwargs)  # primer guardado: aquí la base le asigna el id
        if not self.folio:
            # Folio = siglas del programa + año + id con 4 dígitos. Ejemplo: PEG-2026-0001
            self.folio = f'{self.convocatoria.programa.siglas}-{self.convocatoria.ejercicio}-{self.pk:04d}'
            super().save(update_fields=['folio'])

    # ---------- Monto del apoyo ----------

    @property
    def apoyo(self):
        """Monto calculado con las RO: {'conceptos', 'total', 'primera', 'segunda'}.
        None si el programa aún no tiene cálculo en el backend (por ahora MFS, RHF, Plantaciones y PEG)."""
        clave = self.convocatoria.programa.clave
        try:
            if clave == PROGRAMA_MFS:
                return calcular_apoyo_mfs(self.datos_programa or {})
            if clave == PROGRAMA_RHF:
                return calcular_apoyo_rhf(self.hectareas_rhf())
            if clave == PROGRAMA_PS:
                return calcular_apoyo_ps(self.datos_ps(), solo_planta=self.solo_planta)
            if clave == PROGRAMA_PEG:
                return calcular_apoyo_peg(self.datos_programa or {})
        except ValueError:
            return None  # solicitudes registradas antes de esta regla
        return None

    @property
    def planta(self):
        """Plantaciones: piezas de planta que corresponden según la tabla del 7.2 de sus RO
        ({'minimo', 'maximo', 'detalle'}). None en los demás programas o si la solicitud es anterior a la regla."""
        if self.convocatoria.programa.clave != PROGRAMA_PS:
            return None
        try:
            return plantas_ps(self.datos_ps())
        except ValueError:
            return None

    def datos_ps(self):
        """Plantaciones: datos del formulario con la superficie verificada en la visita de campo, si ya se hizo
        (HU-2.2-02). El monto y la planta se calculan con lo que de verdad es apto, nunca con más de lo pedido."""
        datos = self.datos_programa or {}
        diagnostico = getattr(self, 'diagnostico', None)  # relación 1 a 1 que vive en la app aprobacion
        if diagnostico is None:
            return datos
        datos = datos_ps_verificados(datos, diagnostico.superficie_verificada())
        if diagnostico.sobrevivencia is not None:  # concepto II: la reposición depende de la planta que sigue viva
            datos = {**datos, 'sobrevivencia': float(diagnostico.sobrevivencia)}
        return datos

    @property
    def solo_planta(self):
        """Plantaciones: el Comité la aprobó sin recurso económico (concepto III, o II sin presupuesto, RO 7.2):
        recibe planta y acompañamiento, sin ministraciones."""
        return self.convocatoria.programa.clave == PROGRAMA_PS and self.monto_aprobado == 0

    def hectareas_rhf(self):
        """RHF: hectáreas por concepto. Si la Delegación ya hizo la visita de campo (HU-2.2-01), cuentan las
        verificadas en el Diagnóstico Técnico (RO 8.1.7 g: "dato definitivo"); si no, las del formulario."""
        diagnostico = getattr(self, 'diagnostico', None)  # relación 1 a 1 que vive en la app aprobacion
        if diagnostico is not None:
            return diagnostico.hectareas_por_concepto()
        return hectareas_rhf_del_formulario(self.datos_programa or {})

    # ---------- Plazos (N5) ----------

    @property
    def limite_aviso_faltantes(self):
        """Fecha máxima para que la delegación notifique faltantes (10 días naturales)."""
        return self.fecha_registro + timedelta(days=DIAS_AVISO_FALTANTES)

    @property
    def fecha_limite_dictamen(self):
        """Fecha máxima para emitir los dictámenes técnico y jurídico (45 días hábiles)."""
        return sumar_dias_habiles(self.fecha_registro, DIAS_DICTAMEN)

    @property
    def fecha_limite_firma(self):
        """Último día para firmar el contrato de adhesión: 10 días hábiles después de que el Comité la aprobó
        (la notificación de ser beneficiaria). Firmar después sin causa justificada es causa de baja."""
        if not self.fecha_aprobacion_comite:
            return None
        return sumar_dias_habiles(self.fecha_aprobacion_comite, DIAS_FIRMA_CONTRATO)

    # ---------- Cambios de estado ----------

    def cambiar_estado(self, nuevo, nota):
        """Único camino para cambiar el estado: revisa la máquina de estados y anota el historial."""
        if nuevo not in self.TRANSICIONES.get(self.estado, []):
            raise ValidationError(
                f'La solicitud está "{self.get_estado_display()}" y no puede pasar a "{self.Estado(nuevo).label}".'
            )
        self.estado = nuevo
        self.historial = [*self.historial, {'fecha': timezone.localdate().isoformat(), 'estado': nuevo, 'nota': nota}]
        self.save(update_fields=['estado', 'historial', 'limite_subsanacion'])

    @property
    def segunda_persona(self):
        """Nombre de la segunda persona beneficiaria que designó (RO, requisitos), o '' si no hay.
        Núcleo agrario: el secretario(a) o tesorero(a) que eligió en la tabla I.3. Los demás: su nombre aparte
        (en el FO-PB-501B de MFS va completo en segundaPersonaNombres). Igual que segundaPersonaDe() en React."""
        datos = self.datos_programa or {}
        unir = lambda prefijo: ' '.join(str(datos.get(f'{prefijo}{c}') or '').strip()
                                        for c in ('Nombres', 'PrimerApellido', 'SegundoApellido')).split()
        cargo = datos.get('segundaPersonaCargo')
        if cargo:
            nombre = ' '.join(unir('secretario' if cargo.startswith('Secretario') else 'tesorero'))
            return ' · '.join(p for p in (nombre, cargo) if p)
        return ' '.join(unir('segundaPersona'))

    def anotar(self, nota, evento=''):
        """Agrega una nota al historial SIN cambiar el estado (por ejemplo, el envío del contrato).
        "evento" es una clave fija para que el frontend la encuentre sin leer el texto."""
        entrada = {'fecha': timezone.localdate().isoformat(), 'estado': self.estado, 'nota': nota}
        if evento:
            entrada['evento'] = evento
        self.historial = [*self.historial, entrada]
        self.save(update_fields=['historial'])

    # ---------- HU-2.5-01 · Listado definitivo del Comité ----------

    def aprobar_por_comite(self, folio_proyecto, monto):
        """El Comité la aprueba en el listado definitivo: pasa a BENEFICIARIO con su folio de proyecto y monto."""
        if monto is None or monto < 0:
            raise ValidationError(f'{self.folio}: el monto aprobado no puede ser negativo.')
        # En MFS, RHF y Plantaciones el monto lo fijan las RO (num. 7.2): el Comité no puede aprobar otro
        calculado = self.apoyo
        # RO PS 7.2 II: sin disponibilidad presupuestal el Mantenimiento se apoya solo con planta ($0)
        solo_planta = (self.convocatoria.programa.clave == PROGRAMA_PS and Decimal(monto) == 0
                       and (self.datos_programa or {}).get('concepto') == PS_MANTENIMIENTO)
        if not solo_planta and calculado is not None and Decimal(str(calculado['total'])) != Decimal(monto):
            raise ValidationError(
                f'{self.folio}: el monto debe ser ${calculado["total"]:,.2f}, el que fijan las Reglas de Operación.'
            )
        self.folio_proyecto = folio_proyecto
        self.monto_aprobado = monto
        self.fecha_aprobacion_comite = timezone.localdate()
        self.save(update_fields=['folio_proyecto', 'monto_aprobado', 'fecha_aprobacion_comite'])
        self.cambiar_estado(
            self.Estado.BENEFICIARIO,
            f'El Comité aprobó la solicitud en el listado definitivo con el folio de proyecto {folio_proyecto} '
            + ('y solo con planta y acompañamiento técnico, sin recurso económico (RO PS 7.2)'
               if self.solo_planta else f'y un apoyo de ${monto:,.2f}')
            + '. Ya es persona beneficiaria del programa.',
        )

    def quitar_del_listado(self):
        """El Comité reabre el listado: deja de ser beneficiaria y regresa a JURIDICO_FAVORABLE."""
        if any(h.get('evento') == 'CONTRATO_ENVIADO' for h in self.historial):
            raise ValidationError(
                f'{self.folio}: ya se le envió el contrato de adhesión; el listado no se puede reabrir.'
            )
        self.folio_proyecto = None
        self.monto_aprobado = None
        self.fecha_aprobacion_comite = None
        self.save(update_fields=['folio_proyecto', 'monto_aprobado', 'fecha_aprobacion_comite'])
        self.cambiar_estado(self.Estado.JURIDICO_FAVORABLE, 'El Comité reabrió el listado; la solicitud vuelve a evaluación.')

    def aceptar_expediente(self):
        """HU-2.1-01: la delegación cotejó y el expediente está completo."""
        self.limite_subsanacion = None
        self.cambiar_estado(
            self.Estado.EN_DICTAMEN,
            'La delegación cotejó la documentación completa. Pasa a dictaminación.',
        )

    def pedir_subsanacion(self, faltantes):
        """HU-2.1-01: la delegación avisa qué falta. El plazo no puede pasar del cierre de la convocatoria (RO RHF)."""
        faltantes = faltantes.strip()
        if not faltantes:
            raise ValidationError('Escribe qué documentos faltan o qué hay que corregir.')
        limite = min(sumar_dias_habiles(timezone.localdate(), DIAS_SUBSANACION), self.convocatoria.fecha_clausura)
        self.limite_subsanacion = limite
        self.cambiar_estado(
            self.Estado.SUBSANACION,
            f'Documentación incompleta: {faltantes} Tiene hasta el {limite:%d/%m/%Y} para subsanar.',
        )

    def desechar_por_plazo_vencido(self):
        """HU-2.1-01: venció el plazo para subsanar y no llegó la documentación. RO RHF 8.1.1.2 (último párrafo):
        "en caso de no complementar la documentación faltante dentro de los plazos establecidos se tendrá por
        desechada su solicitud". Sin esta salida la solicitud se quedaría atorada en SUBSANACION para siempre."""
        if self.estado != self.Estado.SUBSANACION:
            raise ValidationError('Solo se desecha una solicitud que está en plazo de subsanación.')
        if self.limite_subsanacion is None or timezone.localdate() <= self.limite_subsanacion:
            limite = f'el {self.limite_subsanacion:%d/%m/%Y}' if self.limite_subsanacion else 'cuando se defina'
            raise ValidationError(f'El plazo para subsanar todavía no vence (vence {limite}).')
        self.cambiar_estado(
            self.Estado.NO_FACTIBLE,
            f'Solicitud desechada: no se entregó la documentación faltante dentro del plazo '
            f'(venció el {self.limite_subsanacion:%d/%m/%Y}).',
        )

    def reenviar_documentacion(self, archivos=None):
        """El solicitante atiende los faltantes dentro del plazo y la solicitud vuelve a cotejo.
        archivos = {tipo: [archivo, ...]}: cada tipo que llega sustituye a los documentos anteriores de ese tipo."""
        if self.estado != self.Estado.SUBSANACION:
            raise ValidationError('Solo se puede reenviar documentación cuando la delegación pidió subsanar.')
        if self.limite_subsanacion and timezone.localdate() > self.limite_subsanacion:
            raise ValidationError(
                f'El plazo para subsanar venció el {self.limite_subsanacion:%d/%m/%Y}. La solicitud ya no puede continuar.'
            )
        archivos = archivos or {}
        # atomic: si un archivo nuevo no sirve (por ejemplo un KML ilegible), no se borra ni se guarda nada
        with transaction.atomic():
            for tipo, lista in archivos.items():
                self.documentos.filter(tipo=tipo).delete()  # el archivo viejo queda en media/, solo se quita de la base
                for archivo in lista:
                    documento = Documento(solicitud=self, tipo=tipo, archivo=archivo)
                    documento.full_clean()  # ejecuta Documento.clean(): valida el polígono SIG
                    documento.save()
            total = sum(len(lista) for lista in archivos.values())
            nota = f'El solicitante reenvió su documentación ({total} archivo(s) nuevo(s)) para un nuevo cotejo.'
            self.limite_subsanacion = None
            self.cambiar_estado(self.Estado.RECIBIDA, nota)


def folios_de_proyecto(convocatoria, cuantos):
    """HU-2.5-01: los siguientes `cuantos` folios de proyecto del programa y ejercicio: ['MFS-2026-P013', ...].
    El consecutivo sigue desde el más alto que ya exista, aunque sea de otra convocatoria del mismo programa y
    año: así dos convocatorias de MFS 2026 nunca reparten el mismo P001 (el folio es único en la base)."""
    prefijo = f'{convocatoria.programa.siglas}-{convocatoria.ejercicio}-P'
    usados = Solicitud.objects.filter(folio_proyecto__startswith=prefijo).values_list('folio_proyecto', flat=True)
    ultimo = max((int(f[len(prefijo):]) for f in usados if f[len(prefijo):].isdigit()), default=0)
    return [f'{prefijo}{n:03d}' for n in range(ultimo + 1, ultimo + 1 + cuantos)]


def modalidades_mfs(datos):
    """Estudios técnicos y certificaciones que pidió una solicitud de MFS."""
    def lista(campo):
        valor = (datos or {}).get(campo) or []
        return valor if isinstance(valor, list) else [valor]
    return set(lista('estudiosTecnicos')) | set(lista('certificacionesFsc'))


def solicitud_en_tramite(solicitud):
    """Otra solicitud vigente de la misma persona en el mismo ejercicio, o None. Es la misma persona si usa el mismo
    correo (en cualquier programa) o si repite nombre completo dentro del mismo programa. Las no factibles y las dadas
    de baja no cuentan. Regla pedida para el portal; las RO PS solo obligan a informar otros apoyos (8.1.7 q)."""
    misma = models.Q(correo__iexact=(solicitud.correo or '').strip()) | models.Q(
        nombres__iexact=(solicitud.nombres or '').strip(),
        primer_apellido__iexact=(solicitud.primer_apellido or '').strip(),
        segundo_apellido__iexact=(solicitud.segundo_apellido or '').strip(),
        convocatoria__programa_id=solicitud.convocatoria.programa_id,
    )
    return (Solicitud.objects.filter(misma, convocatoria__fecha_apertura__year=solicitud.convocatoria.fecha_apertura.year)
            .exclude(estado__in=[Solicitud.Estado.NO_FACTIBLE, Solicitud.Estado.BAJA])
            .exclude(pk=solicitud.pk).select_related('convocatoria__programa').first())


def beneficiaria_anterior_mfs(solicitud):
    """(folio, modalidad) si la misma persona (mismo correo o nombre completo) ya fue beneficiaria de MFS en otra
    convocatoria para alguna de las modalidades que pide ahora; si no, None. RO MFS 8.1.1.3, inelegibles c)."""
    pide = modalidades_mfs(solicitud.datos_programa)
    if not pide:
        return None
    misma_persona = models.Q(correo__iexact=(solicitud.correo or '').strip()) | models.Q(
        nombres__iexact=(solicitud.nombres or '').strip(),
        primer_apellido__iexact=(solicitud.primer_apellido or '').strip(),
        segundo_apellido__iexact=(solicitud.segundo_apellido or '').strip(),
    )
    anteriores = (Solicitud.objects.filter(misma_persona, convocatoria__programa__clave=PROGRAMA_MFS,
                                           estado__in=[Solicitud.Estado.BENEFICIARIO, Solicitud.Estado.BAJA])
                  .exclude(convocatoria_id=solicitud.convocatoria_id).order_by('id'))
    for anterior in anteriores:
        comunes = pide & modalidades_mfs(anterior.datos_programa)
        if comunes:
            return anterior.folio, sorted(comunes)[0]
    return None


class Documento(models.Model):
    """HU-1.2-01 y HU-1.3-01: archivos de la solicitud (requisitos y polígono SIG en KML o Shapefile)."""

    solicitud = models.ForeignKey(Solicitud, on_delete=models.CASCADE, related_name='documentos')
    tipo = models.CharField(max_length=50)  # id del campo en el formulario: 'curp', 'validacionSig'...
    # React lo sube con el nombre del requisito y el folio ("Identificación oficial PEG-2026-0001.pdf"): 255 caracteres
    archivo = models.FileField(upload_to='solicitudes/%Y/%m/', max_length=255)
    fecha_carga = models.DateTimeField(auto_now_add=True)

    TIPO_POLIGONO = 'validacionSig'  # id del campo "Validación de polígonos (SIG)" en React
    # RO RHF 8.1.1.2 (último párrafo): PTRFI ajustado a la superficie asignada. Se entrega ya como persona
    # beneficiaria, para elaborar el contrato (HU-2.7-01); es el único documento que entra después del cotejo.
    TIPO_PTRFI_ACTUALIZADO = 'ptrfiActualizado'

    def __str__(self):
        return f'{self.tipo} · {self.solicitud}'

    def clean(self):
        # El expediente solo se modifica antes del cotejo o durante la subsanación;
        # ya en dictamen, los documentos quedan fijos.
        editables = [Solicitud.Estado.RECIBIDA, Solicitud.Estado.SUBSANACION]
        if self.solicitud_id and self._state.adding and self.solicitud.estado not in editables:
            ptrfi = (self.tipo == self.TIPO_PTRFI_ACTUALIZADO and self.solicitud.estado == Solicitud.Estado.BENEFICIARIO
                     and self.solicitud.convocatoria.programa.clave == 'restauracion')
            if not ptrfi:
                raise ValidationError('El expediente ya pasó el cotejo: no se le pueden agregar documentos.')
            if not str(self.archivo.name).lower().endswith('.pdf'):
                raise ValidationError({'archivo': 'El PTRFI actualizado debe ser un PDF.'})
        # HU-1.3-01: si es el polígono, se revisa que GDAL lo pueda leer ANTES de guardarlo
        if self.tipo == self.TIPO_POLIGONO and self.archivo and not self.archivo._committed:
            try:
                leer_poligono_subido(self.archivo.file)
            except ValueError as error:
                raise ValidationError({'archivo': str(error)})

    def save(self, *args, **kwargs):
        nuevo = self._state.adding
        super().save(*args, **kwargs)  # aquí Django guarda el archivo en media/
        if nuevo and self.tipo == self.TIPO_POLIGONO:
            # Se lee el archivo ya guardado y se copian los límites y el centro a la solicitud
            poligono = leer_poligono(self.archivo.path)
            self.solicitud.poligono = poligono
            self.solicitud.ubicacion = poligono.centroid
            self.solicitud.save(update_fields=['poligono', 'ubicacion'])