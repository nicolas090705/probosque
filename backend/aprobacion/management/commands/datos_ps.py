# Expedientes de demostración de Plantaciones Sustentables: uno detenido en cada etapa del trámite, para entrar con la
# cuenta de cada rol y encontrar algo que hacer. Usa la API real (el mismo recorrido que escenario_plantaciones).
#
#   docker compose exec backend python manage.py datos_ps           (los crea; si ya están, no los repite)
#   docker compose exec backend python manage.py datos_ps --borrar  (quita SOLO los que creó este comando)
#
# Se reconocen por su correo (datos-ps-N@datos-prueba.mx) y por el texto de su convocatoria.
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import CommandError
from django.db import transaction
from django.db.models import ProtectedError
from django.utils import timezone

from aprobacion.comite import sesion_de_prueba
from registro.models import Convocatoria, Solicitud

from .escenario_plantaciones import DATOS, PROGRAMA, Command as EscenarioPlantaciones

PREFIJO = 'datos-ps'
TEXTO = 'Datos de demostración de Plantaciones (comando datos_ps)'
MANTENIMIENTO = {**DATOS, 'concepto': 'mantenimiento', 'superficie': 2, 'plantacionMaderable': '', 'plantacionNavidena': ''}
NAVIDENO = {**MANTENIMIENTO, 'concepto': 'navideno'}

# (etapa donde se detiene, datos del concepto, % ejecutado, quién sigue y qué le toca)
EXPEDIENTES = [
    ('REGISTRADA', DATOS, 100, 'Delegación: cotejar documentos'),
    ('REGISTRADA', NAVIDENO, 100, 'Delegación: cotejar documentos (concepto III, sin dinero)'),
    ('EN_DICTAMEN', DATOS, 100, 'Delegación: programar y registrar la visita de campo'),
    ('EN_DICTAMEN', MANTENIMIENTO, 100, 'Delegación: visita con sobrevivencia (concepto II)'),
    ('VISITADA', DATOS, 100, 'Área Técnica y Jurídica: dictámenes'),
    ('DICTAMINADA', DATOS, 100, 'Comité: aprobar el listado'),
    ('DICTAMINADA', MANTENIMIENTO, 100, 'Comité: aprobar con dinero o solo con planta (concepto II)'),
    ('APROBADA', DATOS, 100, 'Jurídica: generar el contrato'),
    ('POR_FIRMAR', DATOS, 100, 'Beneficiario: firmar en línea'),
    ('FORMALIZADA', DATOS, 100, 'Vivero: emitir el vale de planta'),
    ('CON_PLANTA', DATOS, 100, 'Comité: asignar las ministraciones'),
    ('PRIMERA_PAGADA', DATOS, 100, 'Beneficiario: confirmar su pago y avisar que terminó'),
    ('TERMINADA', DATOS, 55, 'Jurídica: requerir el reintegro (55% ejecutado)'),
    ('TERMINADA', DATOS, 85, 'Concluido con ajuste (85% ejecutado)'),
]
# Sesiones del Comité ya celebradas: (nombre, tipo, hace cuántos días). Cada listado aprobado se reparte en orden entre
# las cuatro; la solicitud DICTAMINADA queda para la siguiente sesión, que se registra en la pantalla de Listados.
SESIONES = [
    ('Primera Sesión Ordinaria', 'ORDINARIA', 21),
    ('Primera Sesión Extraordinaria', 'EXTRAORDINARIA', 14),
    ('Segunda Sesión Ordinaria', 'ORDINARIA', 7),
    ('Segunda Sesión Extraordinaria', 'EXTRAORDINARIA', 1),
]
# Hasta aquí varias solicitudes comparten convocatoria; un listado aprobado ya no admite más, así que el resto usa la suya
SIN_LISTADO = ('REGISTRADA', 'EN_DICTAMEN', 'VISITADA', 'DICTAMINADA')


class Alto(Exception):
    """El expediente llegó a la etapa pedida."""


class Command(EscenarioPlantaciones):
    help = 'Crea expedientes de Plantaciones detenidos en cada etapa del trámite (--borrar quita solo esos).'
    prefijo = PREFIJO
    texto_convocatoria = TEXTO

    def add_arguments(self, parser):
        parser.add_argument('--borrar', action='store_true', help='Quita los expedientes que creó este comando.')

    def handle(self, *args, **opciones):
        propias = Solicitud.objects.filter(correo__startswith=f'{PREFIJO}-', correo__endswith='@datos-prueba.mx',
                                           convocatoria__texto=TEXTO)
        if opciones['borrar']:
            return self.borrar(propias)
        if propias.exists():
            self.stdout.write(f'Ya hay {propias.count()} expedientes de datos_ps. Para rehacerlos: datos_ps --borrar y otra vez datos_ps.')
            return
        settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'  # no manda correos de verdad
        logging.getLogger('django.request').setLevel(logging.CRITICAL)
        salida, self.compartida, self.aprobado = self.stdout, None, 0  # aprobado: cuántos listados van
        resumen = []
        try:
            for meta, datos, ejecutado, sigue in EXPEDIENTES:
                self.meta, self.datos = meta, datos
                self.stdout = _Silencio()
                try:
                    self.recorrer(Decimal(ejecutado))
                except Alto:
                    pass
                except CommandError as error:
                    raise CommandError(f'{meta}: {error}') from error
                finally:
                    self.stdout = salida
                solicitud = propias.latest('id')
                self.aprobado += meta not in SIN_LISTADO
                resumen.append((solicitud.folio, solicitud.correo, meta, sigue))
                self.stdout.write(f'  ✓ {solicitud.folio}  {meta:<15} {sigue}  ({solicitud.correo})')
        finally:
            self.cerrar_convocatorias()
        self.stdout.write(self.style.SUCCESS(f'{len(resumen)} expedientes de Plantaciones listos.'))

    def sesion(self):
        aprobados = [e for e in EXPEDIENTES if e[0] not in SIN_LISTADO]
        nombre, tipo, dias = SESIONES[self.aprobado * len(SESIONES) // len(aprobados)]
        fecha = timezone.localdate() - timedelta(days=dias)
        return sesion_de_prueba(PROGRAMA, fecha, f'{nombre} {fecha.year}', tipo)

    def etapa(self, clave):
        if clave == self.meta:
            raise Alto

    def crear_convocatoria(self, hoy):
        if self.meta not in SIN_LISTADO:
            return super().crear_convocatoria(hoy)
        self.compartida = self.compartida or super().crear_convocatoria(hoy)
        return self.compartida

    @transaction.atomic
    def borrar(self, propias):
        from django.contrib.auth import get_user_model
        correos = list(propias.values_list('correo', flat=True))
        quitar(propias)
        quitar(Convocatoria.objects.filter(texto=TEXTO, solicitudes__isnull=True))
        quitar(get_user_model().objects.filter(username__in=correos))
        self.stdout.write(self.style.SUCCESS(f'Se quitaron {len(correos)} expedientes de datos_ps. Los demás datos siguen igual.'))


def quitar(consulta):
    """Borra los registros y lo que cuelga de ellos (pagos, vales, dictámenes...), que la base protege."""
    while True:
        try:
            with transaction.atomic():
                return consulta.all().delete()
        except ProtectedError as error:
            for objeto in error.protected_objects:
                quitar(type(objeto)._base_manager.filter(pk=objeto.pk))


class _Silencio:
    """El recorrido escribe cada paso; aquí solo interesa el resumen."""

    def write(self, *args, **kwargs):
        pass
