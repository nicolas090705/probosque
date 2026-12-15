# 8 solicitudes FACTIBLES (dictámenes favorables, estado JURIDICO_FAVORABLE) por programa, detenidas justo antes de
# que el Coordinador del Comité registre la sesión y cierre el listado (HU-2.5-01):
#   · Manejo Forestal Sustentable: dictamen técnico (tablas RO MFS 8.1.1.3, con distinto puntaje) y jurídico
#   · Restauración Hidrológico-Forestal: cotejo → Diagnóstico Técnico de campo → dictámenes técnico y jurídico (API)
#   · Guardabosques: cotejo → dictamen jurídico (API; su RO solo pide el jurídico en el sistema)
#
#   docker compose exec backend python manage.py cargar_factibles_comite
#
# Usa en cada programa la convocatoria abierta más reciente sin listado aprobado. Correos @comite-prueba.mx; si ya
# se cargaron no hace nada. Todo o nada: si un paso falla, no queda nada a medias.
import logging
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from rest_framework.test import APIClient

from aprobacion.management.commands import cargar_mfs_factibles, cargar_rhf_prueba
from aprobacion.management.commands.escenario_completo import pdf
from aprobacion.models import Listado
from registro.apoyos import MADERABLE, NO_MADERABLE, PMF_COMBINADO
from registro.management.commands.datos_prueba import datos_comunes
from registro.models import Convocatoria, Programa, Solicitud

DOMINIO = 'comite-prueba.mx'

# Manejo Forestal (mismo formato que cargar_mfs_factibles): los criterios que NO cumple bajan el puntaje
MFS = [
    ('Núcleo Agrario', 'Ejido', 'San Francisco', 'Oxtotilpan', 'Ejido San Francisco Oxtotilpan', 'Toluca', 'Temascaltepec',
     'Paraje El Fraile', 19.120, -99.980, MADERABLE, '240', []),
    ('Propietario', 'Laura Patricia', 'Mendoza', 'Ríos', '', 'Valle de Bravo', 'Donato Guerra',
     'Rancho Los Pinos', 19.305, -100.145, PMF_COMBINADO, '95', [3, 7]),
    ('Poseedor', 'Fernando', 'Castillo', 'Ugalde', '', 'Atlacomulco', 'Acambay',
     'Predio El Madroño', 19.955, -99.875, NO_MADERABLE, '58', [2, 5, 9]),
    ('Núcleo Agrario', 'Comunidad', 'San Juan', 'Coapanoaya', 'Comunidad San Juan Coapanoaya', 'Toluca', 'Ocuilan',
     'Cerro La Corona', 18.985, -99.420, MADERABLE, '180', [4]),
    ('Núcleo Agrario', 'Ejido', 'Santa Rosa', 'de Lima', 'Ejido Santa Rosa de Lima', 'Valle de Bravo', 'Villa de Allende',
     'Paraje Las Ánimas', 19.380, -100.150, MADERABLE, '310', [1, 6]),
    ('Propietario', 'Ricardo', 'Salgado', 'Peña', '', 'Tejupilco', 'Tejupilco',
     'Rancho El Encino', 18.900, -100.150, NO_MADERABLE, '42', [8]),
    ('Núcleo Agrario', 'Ejido', 'San Lucas', 'Amalinalco', 'Ejido San Lucas Amalinalco', 'Coatepec Harinas', 'Coatepec Harinas',
     'Monte Grande', 18.930, -99.770, PMF_COMBINADO, '150', [2, 3, 4]),
    ('Poseedor', 'Martha Elena', 'Quiroz', 'Lugo', '', 'Atlacomulco', 'Jocotitlán',
     'Predio La Mesa', 19.710, -99.790, MADERABLE, '75', [5]),
]

# Restauración (mismo formato que cargar_rhf_prueba.EXPEDIENTES, todos en etapa FACTIBLE)
RHF = [
    ('Núcleo Agrario', 'Ejido', 'San Pedro', 'Nexapa', 'Amecameca', 'Las Trancas', 'San Pedro Nexapa',
     {'superficieTotal': 9, 'bosquesAgua': 9}),
    ('Propietario', 'Guadalupe', 'Hernández', 'Soto', 'Juchitepec', 'Rancho Viejo', 'Juchitepec',
     {'superficieTotal': 6, 'bosquesAgua': 2, 'preservacionReforestacion2023': 4,
      'gruposPrioritarios': ['Mujeres o grupo de mujeres']}),
    ('Núcleo Agrario', 'Ejido', 'Santiago', 'Mamalhuazuca', 'Ozumba', 'Paraje Las Cruces', 'Santiago Mamalhuazuca',
     {'superficieTotal': 7, 'bosquesAgua': 5, 'preservacionReforestacion2024': 2}),
    ('Propietario', 'Rosa María', 'Galicia', 'Pérez', 'Tlalmanalco', 'El Tejocote', 'San Rafael',
     {'superficieTotal': 4, 'bosquesAgua': 4}),
    ('Núcleo Agrario', 'Comunidad', 'San Juan', 'Tehuixtitlán', 'Atlautla', 'Cerro del Ombligo', 'San Juan Tehuixtitlán',
     {'superficieTotal': 8, 'restauracionIntegral': 8, 'modalidadRestauracion': 'Modalidad dos'}),
    ('Poseedor', 'Juan Carlos', 'Rosas', 'Medina', 'Amecameca', 'La Joya', 'San Diego Huehuecalco',
     {'superficieTotal': 3, 'restauracionIntegral': 3, 'modalidadRestauracion': 'Modalidad uno'}),
    ('Núcleo Agrario', 'Ejido', 'San Antonio', 'Zoyatzingo', 'Amecameca', 'Monte Grande', 'San Antonio Zoyatzingo',
     {'superficieTotal': 8, 'bosquesAgua': 8}),
    ('Núcleo Agrario', 'Ejido', 'Santo Tomás', 'Atzingo', 'Tlalmanalco', 'El Potrero', 'Santo Tomás Atzingo',
     {'superficieTotal': 7, 'bosquesAgua': 5, 'preservacionReforestacion2024': 2,
      'gruposPrioritarios': ['Pueblos indígenas']}),
]

# Guardabosques: núcleo agrario, delegación, municipio, predio, localidad, Guardabosque propuesto, cobeneficiaria
PEG = [
    ('Santiago', 'Tlacotepec', 'Toluca', 'Toluca', 'Paraje La Loma', 'Santiago Tlacotepec', 'Pedro Sánchez Díaz', 'Ana Sánchez Gómez'),
    ('San Juan', 'de las Huertas', 'Toluca', 'Zinacantepec', 'El Ocotal', 'San Juan de las Huertas', 'Mario Reyes Cruz', 'Lucía Reyes Mora'),
    ('San Pedro', 'Atlapulco', 'Naucalpan', 'Ocoyoacac', 'Monte Alto', 'San Pedro Atlapulco', 'Jorge Flores Mejía', 'Elena Flores Díaz'),
    ('Santa Cruz', 'Tepexpan', 'Texcoco', 'Jiquipilco', 'Cerro Gordo', 'Santa Cruz Tepexpan', 'Raúl Garduño Lara', 'Teresa Garduño Ruiz'),
    ('San Miguel', 'Tlaixpan', 'Texcoco', 'Texcoco', 'Paraje El Tlaloc', 'San Miguel Tlaixpan', 'Andrés Velázquez Ortiz', 'Rosa Velázquez Gil'),
    ('Agua Bendita', 'Amanalco', 'Valle de Bravo', 'Amanalco', 'La Cumbre', 'Agua Bendita', 'Felipe Colín Bernal', 'Irma Colín Vargas'),
    ('San Francisco', 'Oxtotilpan', 'Toluca', 'Temascaltepec', 'Paraje El Fraile', 'San Francisco Oxtotilpan', 'Tomás Vilchis Paz', 'Gloria Vilchis León'),
    ('Santa María', 'Zolotepec', 'Toluca', 'Xonacatlán', 'Monte de Zolotepec', 'Santa María Zolotepec', 'Hugo Arriaga Pliego', 'Silvia Arriaga Solís'),
]
DOCUMENTOS_PEG = ('identificacionOficial', 'curp', 'acreditaPropiedad', 'actaRepresentantes')


def sin_acentos(texto):
    return texto.lower().replace(' ', '').translate(str.maketrans('áéíóúñü', 'aeiounu'))


class Command(BaseCommand):
    help = 'Carga 8 solicitudes factibles por programa (Manejo Forestal, Restauración y Guardabosques) para el Comité.'

    def handle(self, *args, **opciones):
        if Solicitud.objects.filter(correo__endswith=f'@{DOMINIO}').exists():
            self.stdout.write(self.style.WARNING('Las solicitudes factibles de prueba ya estaban cargadas; no se hizo nada.'))
            return
        settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'  # no mandar correos reales
        logging.getLogger('django.request').setLevel(logging.CRITICAL)
        host = 'testserver' if 'testserver' in settings.ALLOWED_HOSTS else 'localhost'
        self.api = APIClient(HTTP_HOST=host)
        self.hoy = timezone.localdate()

        # Reutiliza los pasos de los otros comandos, con los correos de este dominio
        rhf = cargar_rhf_prueba.Command(stdout=self.stdout)
        rhf.api, rhf.hoy = self.api, self.hoy
        mfs = cargar_mfs_factibles.Command(stdout=self.stdout)

        resumen = []
        with transaction.atomic():  # todo o nada
            dominios = (cargar_rhf_prueba.DOMINIO, cargar_mfs_factibles.DOMINIO)
            cargar_rhf_prueba.DOMINIO = cargar_mfs_factibles.DOMINIO = DOMINIO
            try:
                conv = self.convocatoria('manejo-forestal')
                resumen.append((conv, [mfs.crear(conv, 100 + i, e) for i, e in enumerate(MFS)]))
                conv = self.convocatoria('restauracion')
                resumen.append((conv, [rhf.llevar(conv, 100 + n, ('FACTIBLE', *e)) for n, e in enumerate(RHF, start=1)]))
                conv = self.convocatoria('guardabosques')
                resumen.append((conv, [self.guardabosques(conv, n, e) for n, e in enumerate(PEG, start=1)]))
            finally:
                cargar_rhf_prueba.DOMINIO, cargar_mfs_factibles.DOMINIO = dominios

        for conv, solicitudes in resumen:
            self.stdout.write(f'\n{conv.programa.nombre} · convocatoria {conv.id}')
            for s in solicitudes:
                s.refresh_from_db()
                self.stdout.write(f'  {s.folio:<15} {s.get_estado_display():<20} {s.delegacion:<16} {s.correo}')
        self.stdout.write(self.style.SUCCESS(
            '\nListo: 8 factibles por programa. Entra como Coordinador del Comité → Listados y elige la convocatoria.'))

    def paso(self, texto, respuesta):
        if respuesta.status_code not in (200, 201):
            raise CommandError(f'{texto}: HTTP {respuesta.status_code} {getattr(respuesta, "data", "")}')
        return getattr(respuesta, 'data', None)

    def convocatoria(self, clave):
        """La convocatoria abierta más reciente del programa sin listado aprobado (así caen en el preliminar)."""
        aprobadas = Listado.objects.filter(aprobado_el__isnull=False).values('convocatoria_id')
        conv = (Convocatoria.objects.filter(programa__clave=clave, fecha_apertura__lte=self.hoy, fecha_clausura__gte=self.hoy)
                .exclude(id__in=aprobadas).order_by('-fecha_apertura', '-id').first())
        if conv is None:
            conv = Convocatoria.objects.create(
                programa=Programa.objects.get(clave=clave), texto='Convocatoria de prueba para el Comité.',
                fecha_apertura=self.hoy - timedelta(days=60), fecha_clausura=self.hoy + timedelta(days=90))
        return conv

    def guardabosques(self, conv, n, expediente):
        """Registro → cotejo de la Delegación → dictamen jurídico favorable (factible), por la API."""
        nombre1, nombre2, delegacion, municipio, predio, localidad, guardabosque, cobeneficiaria = expediente
        datos = {**datos_comunes(predio, localidad, f'0121800007777{n:04d}'), 'razonSocial': f'Ejido {nombre1} {nombre2}',
                 'guardabosquePropuesto': guardabosque, 'cobeneficiaria': cobeneficiaria}
        s = Solicitud(
            convocatoria=conv, tipo_persona='Núcleo Agrario', nombres=f'Ejido {nombre1}', primer_apellido=nombre2,
            telefono=f'72277{n:05d}', correo=f'ejido.{sin_acentos(nombre1)}{n}@{DOMINIO}', delegacion=delegacion,
            municipio=municipio, datos_programa=datos,
        )
        s.full_clean()  # mismas reglas que el registro
        s.save()
        for tipo in DOCUMENTOS_PEG:
            self.paso(f'{s.folio}: {tipo}', self.api.post('/api/documentos/', {
                'solicitud': s.id, 'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')}, format='multipart'))
        self.paso(f'{s.folio}: cotejo', self.api.post(f'/api/expedientes/{s.id}/aceptar/'))
        self.paso(f'{s.folio}: dictamen jurídico', self.api.post('/api/dictamenes/', {
            'solicitud': s.id, 'tipo': 'JURIDICO', 'resultado': 'FAVORABLE',
            'observaciones': 'El acta de asamblea acredita al Guardabosque propuesto y la posesión del predio.'},
            format='json'))
        return s
