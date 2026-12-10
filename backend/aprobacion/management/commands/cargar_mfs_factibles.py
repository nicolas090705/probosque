# Carga 3 solicitudes de Manejo Forestal Sustentable detenidas justo ANTES del Comité de Admisión:
# registro → cotejo de la delegación → dictamen técnico y jurídico favorables → estado JURIDICO_FAVORABLE
# (factible). Aparecen en Listados (rol Comité) en el listado preliminar, listas para que el Comité las apruebe.
#
#   docker compose exec backend python manage.py cargar_mfs_factibles
#
# Usa la convocatoria de MFS más reciente que NO tenga listado aprobado (si lo tuviera, quedarían en la lista de
# espera y no en el preliminar). No borra nada. Si ya se cargaron (mismos correos), no hace nada.
# Correos @factibles-prueba.mx. Se guarda directo en la base para no depender del correo ni de la API.
from datetime import timedelta
from decimal import Decimal

from django.contrib.gis.geos import Point
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from aprobacion import criterios_mfs
from aprobacion.models import Dictamen, Listado, hectareas
from cierre.management.commands.cargar_mfs_exitosos import archivo, cuadro, nota
from registro.apoyos import MADERABLE, NO_MADERABLE, PMF_COMBINADO, calcular_apoyo_mfs
from registro.models import Convocatoria, Documento, Solicitud

DOMINIO = 'factibles-prueba.mx'
CONCEPTO_ETF = 'a) Estudios técnicos forestales (ETF)'  # mismo texto que el formulario de React
DOCUMENTOS = ['identificacionOficial', 'curp', 'acreditaPropiedad', 'oficioAprovechamiento']

# (tipo, nombres, apellido 1, apellido 2, razón social, delegación, municipio, predio, lat, lon, estudio, ha,
#  criterios que NO cumple en la tabla ETF → así cada una tiene distinto puntaje y el orden del listado se nota)
EXPEDIENTES = [
    ('Núcleo Agrario', 'Ejido', 'San Miguel', 'Oxtotilpan', 'Ejido San Miguel Oxtotilpan', 'Toluca', 'Temascaltepec',
     'Paraje La Cumbre', 19.135, -99.995, MADERABLE, '260', []),
    ('Propietario', 'Laura Patricia', 'Mendoza', 'Ríos', '', 'Valle de Bravo', 'Donato Guerra',
     'Rancho Los Pinos', 19.305, -100.145, PMF_COMBINADO, '95', [3, 7]),
    ('Poseedor', 'Fernando', 'Castillo', 'Ugalde', '', 'Atlacomulco', 'Acambay',
     'Predio El Madroño', 19.955, -99.875, NO_MADERABLE, '58', [2, 5, 9]),
]


class Command(BaseCommand):
    help = 'Carga 3 solicitudes de MFS factibles (dictámenes favorables), listas para el Comité de Admisión.'

    def handle(self, *args, **opciones):
        aprobadas = Listado.objects.filter(aprobado_el__isnull=False).values('convocatoria_id')
        convocatoria = (Convocatoria.objects.filter(programa__clave='manejo-forestal')
                        .exclude(id__in=aprobadas).order_by('-fecha_apertura', '-id').first())
        if convocatoria is None:
            raise CommandError('Todas las convocatorias de MFS tienen listado aprobado: crea una nueva o reabre un listado.')
        if Solicitud.objects.filter(correo__endswith=f'@{DOMINIO}').exists():
            self.stdout.write(self.style.WARNING('Las solicitudes factibles de prueba ya estaban cargadas; no se hizo nada.'))
            return
        with transaction.atomic():  # todo o nada
            creadas = [self.crear(convocatoria, i, datos) for i, datos in enumerate(EXPEDIENTES)]
        for s in creadas:
            self.stdout.write(f'  {s.folio} · {s.razon_o_nombre} · puntaje {s.puntaje_tecnico} · ${s.apoyo_total:,.2f}')
        self.stdout.write(self.style.SUCCESS(
            f'Se cargaron {len(creadas)} solicitudes factibles en la convocatoria {convocatoria.id} ({convocatoria}). '
            f'Entra como Comité → Listados y elige esa convocatoria.'
        ))

    def crear(self, convocatoria, i, datos):
        (tipo, nombres, apellido1, apellido2, razon, delegacion, municipio, predio, lat, lon,
         estudio, superficie, no_cumple) = datos
        hoy = timezone.localdate()
        registro = max(convocatoria.fecha_apertura, hoy - timedelta(days=2))
        correo = f'{(razon or nombres).split()[0].lower()}.{apellido1.lower().replace(" ", "")}@{DOMINIO}'
        correo = correo.translate(str.maketrans('áéíóúñ', 'aeioun'))

        datos_programa = {
            'Nombre_predio': predio, 'Localidad_predio': municipio, 'direccion': f'Domicilio conocido, {municipio}',
            'superficiePredio': superficie, 'conceptoApoyo': CONCEPTO_ETF, 'estudiosTecnicos': [estudio],
            'certificacionesFsc': [], 'apoyoConafor': 'No', 'predioPublico': 'No',
            'representanteLegal': 'Sí' if razon else 'No', 'declaracionNoLitigio': True,
            'registroForestalTipo': 'B', 'registroForestalLibro': str(30 + i), 'registroForestalNumero': str(300 + i),
            'registroForestalVolumen': '1', 'registroForestalAnio': '2025',
            'prestadorNombre': 'Ing. Alejandro Torres Medina', 'prestadorCorreo': f'prestador@{DOMINIO}',
            'prestadorTelefono': '7225550000', 'prestadorDomicilio': 'Av. Morelos 120, Toluca',
        }
        if razon:
            datos_programa['razonSocial'] = razon
        poligono = cuadro(lat, lon, superficie)

        s = Solicitud.objects.create(
            convocatoria=convocatoria, tipo_persona=tipo, nombres=nombres, primer_apellido=apellido1,
            segundo_apellido=apellido2, telefono=f'72266{i:05d}', correo=correo, delegacion=delegacion,
            municipio=municipio, poligono=poligono, ubicacion=Point(lon, lat, srid=4326),
            datos_programa=datos_programa, fecha_registro=registro,
            historial=[nota(registro, 'RECIBIDA', 'Solicitud registrada.')],
        )
        for tipo_doc in DOCUMENTOS:
            Documento.objects.create(solicitud=s, tipo=tipo_doc, archivo=archivo(f'{tipo_doc}_{s.folio}.pdf', f'{tipo_doc} {s.folio}'))

        # Dictámenes con bulk_create: sin save(), que movería el estado; el estado se pone abajo
        tablas = criterios_mfs.tablas_de(datos_programa)
        evaluacion = {t: {str(n): n not in no_cumple for n, *_ in criterios_mfs.TABLAS[t]['criterios']} for t in tablas}
        _, puntos = criterios_mfs.puntaje(tablas, evaluacion)
        Dictamen.objects.bulk_create([
            Dictamen(solicitud=s, tipo=Dictamen.Tipo.TECNICO, resultado=Dictamen.Resultado.FAVORABLE, fecha=hoy,
                     observaciones='El predio cumple los criterios técnicos de la RO MFS 8.1.1.3.',
                     superficie_total=hectareas(poligono), sobreposiciones=[], puntaje=puntos,
                     superficie_arbolada=Decimal(superficie) * Decimal('0.8'), evaluacion=evaluacion),
            Dictamen(solicitud=s, tipo=Dictamen.Tipo.JURIDICO, resultado=Dictamen.Resultado.FAVORABLE, fecha=hoy,
                     observaciones='La documentación legal acredita la propiedad o posesión del predio.'),
        ])
        s.estado = Solicitud.Estado.JURIDICO_FAVORABLE
        s.historial = [
            *s.historial,
            nota(registro, 'EN_DICTAMEN', 'La delegación cotejó la documentación completa. Pasa a dictaminación.'),
            nota(hoy, 'EN_DICTAMEN', 'La Unidad Jurídica emitió dictamen jurídico favorable. Falta el dictamen técnico.'),
            nota(hoy, 'JURIDICO_FAVORABLE', f'El área técnica emitió dictamen técnico favorable. Puntaje: {puntos} de 100. '
                 'Ya cuenta con todos sus dictámenes favorables: pasa al listado de factibles.'),
        ]
        s.save(update_fields=['estado', 'historial'])
        s.razon_o_nombre = razon or f'{nombres} {apellido1} {apellido2}'
        s.puntaje_tecnico = puntos
        s.apoyo_total = Decimal(str(calcular_apoyo_mfs(datos_programa)['total']))
        return s
