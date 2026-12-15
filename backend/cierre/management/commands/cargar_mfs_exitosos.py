# Carga 10 expedientes de Manejo Forestal Sustentable que recorrieron TODO el programa con éxito:
# registro → cotejo → dictámenes técnico y jurídico favorables → listado definitivo del Comité → contrato
# enviado y formalizado → datos bancarios → ministraciones pagadas → reportes e informe final → evaluación
# de gabinete del área técnica → cierre CONCLUIDO → Padrón Único → certificado entregado.
# MFS no tiene visitas de campo (decisión del equipo): ni inspección de campo ni verificación técnica final.
#
#   docker compose exec backend python manage.py cargar_mfs_exitosos
#
# Usa la convocatoria MFS 2026 (la del comando convocatoria_mfs) y agrega las filas a su listado definitivo.
# No borra nada. Si ya se cargaron (mismos correos), no hace nada. Son datos de prueba: correos @ejemplo.mx.
# Se guarda directo en la base (sin pasar por la API) para poder poner las fechas reales del ciclo 2026.
from datetime import date, timedelta
from decimal import Decimal
from math import cos, radians, sqrt

from django.contrib.gis.geos import MultiPolygon, Point, Polygon
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from aprobacion import criterios_mfs
from aprobacion.models import Contrato, CuentaBancaria, Dictamen, Formalizacion, Listado, hectareas
from cierre.models import Certificado, Cierre
from finanzas.models import Ministracion, SoporteMinistracion
from registro.apoyos import (
    DTU, FSC_CUSTODIA, FSC_MANEJO, FSC_MANT_MANEJO, MADERABLE, NO_MADERABLE, PMF_COMBINADO, PREVENTIVO,
    calcular_apoyo_mfs,
)
from registro.models import Convocatoria, Documento, Solicitud, folios_de_proyecto
from seguimiento.models import Inspeccion, Reporte

CLABE = '002010077777777771'  # CLABE de ejemplo con dígito de control válido
DOMINIO = 'ejemplo.mx'

# (tipo de persona, nombres, primer apellido, segundo apellido, razón social, delegación, municipio,
#  predio, lat, lon, estudios técnicos, certificaciones FSC, superficie ha, predios del grupo)
EXPEDIENTES = [
    ('Núcleo Agrario', 'Ejido', 'San Juan', 'Atezcapan', 'Ejido San Juan Atezcapan', 'Valle de Bravo', 'Valle de Bravo',
     'Cerro Cualtenco', 19.215, -100.105, [MADERABLE], [], '312'),
    ('Propietario', 'María Elena', 'Hernández', 'Cruz', '', 'Toluca', 'Zinacantepec',
     'Rancho La Peñuela', 19.245, -99.835, [PMF_COMBINADO], [], '128'),
    ('Núcleo Agrario', 'Comunidad', 'San Pedro', 'Tlanixco', 'Comunidad de San Pedro Tlanixco', 'Coatepec Harinas', 'Tenango del Valle',
     'Paraje El Zarco', 19.075, -99.655, [MADERABLE], [FSC_MANEJO], '540', '4'),
    ('Propietario', 'José Luis', 'Martínez', 'Albarrán', '', 'Tejupilco', 'Temascaltepec',
     'Predio Los Ocotes', 19.045, -100.040, [NO_MADERABLE], [], '64'),
    ('Sociedad', 'Unión', 'de Silvicultores', 'del Oriente', 'Unión de Silvicultores del Oriente, S.C.', 'Amecameca', 'Tlalmanalco',
     'Bosque de San Rafael', 19.215, -98.765, [], [FSC_CUSTODIA], '210'),
    ('Núcleo Agrario', 'Ejido', 'Santa Rosa', 'de Lima', 'Ejido Santa Rosa de Lima', 'Atlacomulco', 'San José del Rincón',
     'Monte Alto', 19.655, -100.155, [DTU], [], '420'),
    ('Propietario', 'Guadalupe', 'Sánchez', 'Velázquez', '', 'Valle de Bravo', 'Amanalco',
     'Predio Agua Bendita', 19.255, -100.025, [PREVENTIVO], [], '180'),
    ('Núcleo Agrario', 'Ejido', 'San Jerónimo', 'Amanalco', 'Ejido San Jerónimo Amanalco', 'Texcoco', 'Texcoco',
     'Monte Tláloc', 19.435, -98.745, [MADERABLE], [FSC_MANT_MANEJO], '260', '3'),
    ('Propietario', 'Roberto', 'Gómez', 'Esquivel', '', 'Jilotepec', 'Aculco',
     'Rancho El Ocotal', 20.075, -99.835, [PMF_COMBINADO], [], '88'),
    ('Poseedor', 'Ana Laura', 'Reyes', 'Domínguez', '', 'Naucalpan', 'Isidro Fabela',
     'Paraje Las Trancas', 19.545, -99.425, [NO_MADERABLE], [], '45'),
]

# Fechas del ciclo 2026 (convocatoria: registro del 2 de febrero al 30 de abril)
COMITE = date(2026, 6, 15)
CONTRATO = date(2026, 6, 22)
FIRMA = date(2026, 6, 29)
LIMITE_OBLIGACIONES = date(2026, 11, 30)
PAGO_1 = date(2026, 7, 15)
PAGO_2 = date(2026, 10, 20)
INFORME_FINAL = date(2026, 11, 20)
INSPECCION = date(2026, 11, 24)
CIERRE = date(2026, 12, 1)
PADRON = date(2026, 12, 2)
CERT_FIRMA = date(2026, 12, 3)
CERT_ENTREGA = date(2026, 12, 4)

DOCUMENTOS = ['acreditaPropiedad', 'identificacionOficial', 'curp', 'oficioAprovechamiento']


def pdf(titulo):
    """Un PDF mínimo pero válido (una página con el título), para que los enlaces abran algo."""
    texto = titulo.replace('(', '').replace(')', '').encode('latin-1', 'replace')
    contenido = b'BT /F1 14 Tf 72 720 Td (' + texto + b') Tj ET'
    objetos = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        b'<< /Length ' + str(len(contenido)).encode() + b' >>\nstream\n' + contenido + b'\nendstream',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    salida, posiciones = b'%PDF-1.4\n', []
    for i, objeto in enumerate(objetos, start=1):
        posiciones.append(len(salida))
        salida += f'{i} 0 obj\n'.encode() + objeto + b'\nendobj\n'
    inicio = len(salida)
    salida += f'xref\n0 {len(objetos) + 1}\n0000000000 65535 f \n'.encode()
    salida += b''.join(f'{p:010d} 00000 n \n'.encode() for p in posiciones)
    salida += f'trailer\n<< /Size {len(objetos) + 1} /Root 1 0 R >>\nstartxref\n{inicio}\n%%EOF\n'.encode()
    return salida


def archivo(nombre, titulo):
    return ContentFile(pdf(titulo), name=nombre)


def cuadro(lat, lon, superficie_ha):
    """Polígono cuadrado de la superficie indicada alrededor del punto (para el mapa y el dictamen técnico)."""
    lado = sqrt(float(superficie_ha) * 10_000)  # metros
    dlat = lado / 111_320 / 2
    dlon = lado / (111_320 * cos(radians(lat))) / 2
    anillo = [(lon - dlon, lat - dlat), (lon + dlon, lat - dlat), (lon + dlon, lat + dlat), (lon - dlon, lat + dlat), (lon - dlon, lat - dlat)]
    return MultiPolygon(Polygon(anillo, srid=4326), srid=4326)


def nota(fecha, estado, texto, evento=''):
    entrada = {'fecha': fecha.isoformat(), 'estado': estado, 'nota': texto}
    if evento:
        entrada['evento'] = evento
    return entrada


class Command(BaseCommand):
    help = 'Carga 10 expedientes de Manejo Forestal Sustentable concluidos con éxito (de punta a punta).'

    def handle(self, *args, **opciones):
        convocatoria = (Convocatoria.objects.filter(programa__clave='manejo-forestal', fecha_apertura=date(2026, 2, 2)).first()
                        or Convocatoria.objects.filter(programa__clave='manejo-forestal').order_by('fecha_apertura').first())
        if convocatoria is None:
            raise CommandError('No hay convocatoria de Manejo Forestal Sustentable. Corre primero: python manage.py convocatoria_mfs')
        if Solicitud.objects.filter(correo__endswith=f'@{DOMINIO}', convocatoria=convocatoria).exists():
            self.stdout.write(self.style.WARNING('Los expedientes de ejemplo ya estaban cargados; no se hizo nada.'))
            return

        with transaction.atomic():  # todo o nada
            creadas = [self.crear(convocatoria, i, datos) for i, datos in enumerate(EXPEDIENTES)]
            self.agregar_al_listado(convocatoria, creadas)

        total = sum(s.monto_aprobado for s in creadas)
        self.stdout.write(self.style.SUCCESS(
            f'Se cargaron {len(creadas)} expedientes concluidos de {convocatoria} '
            f'({creadas[0].folio_proyecto} a {creadas[-1].folio_proyecto}, ${total:,.2f} en apoyos).'
        ))

    def crear(self, convocatoria, i, datos):
        (tipo, nombres, apellido1, apellido2, razon, delegacion, municipio, predio, lat, lon,
         estudios, certificaciones, superficie, *grupo) = datos
        registro = date(2026, 2, 9) + timedelta(days=6 * i)  # se fueron registrando de febrero a marzo
        cotejo = registro + timedelta(days=5)
        dictamen = date(2026, 5, 11) + timedelta(days=i)
        correo = f'{(razon or nombres).split()[0].lower()}.{apellido1.lower().replace(" ", "")}{i + 1}@{DOMINIO}'
        correo = correo.translate(str.maketrans('áéíóúñ', 'aeioun'))

        datos_programa = {
            'Nombre_predio': predio, 'Localidad_predio': municipio, 'direccion': f'Domicilio conocido, {municipio}',
            'superficiePredio': superficie, 'estudiosTecnicos': estudios, 'certificacionesFsc': certificaciones,
            'representanteLegal': 'Sí' if razon else 'No', 'declaracionNoLitigio': True,
            'registroForestalTipo': 'B', 'registroForestalLibro': str(10 + i), 'registroForestalNumero': str(100 + i),
            'registroForestalVolumen': '1', 'registroForestalAnio': '2024',
            'prestadorNombre': 'Ing. Alejandro Torres Medina', 'prestadorCorreo': f'prestador@{DOMINIO}',
            'prestadorTelefono': '7225550000', 'prestadorDomicilio': 'Av. Morelos 120, Toluca',
        }
        if razon:
            datos_programa['razonSocial'] = razon
        if grupo:
            datos_programa['prediosGrupo'] = grupo[0]
        apoyo = calcular_apoyo_mfs(datos_programa)
        monto = Decimal(str(apoyo['total']))
        poligono = cuadro(lat, lon, superficie)
        folio_proyecto = folios_de_proyecto(convocatoria, 1)[0]

        s = Solicitud.objects.create(
            convocatoria=convocatoria, tipo_persona=tipo, nombres=nombres, primer_apellido=apellido1,
            segundo_apellido=apellido2, telefono=f'72255{i:05d}', correo=correo, delegacion=delegacion,
            municipio=municipio, poligono=poligono, ubicacion=Point(lon, lat, srid=4326),
            datos_programa=datos_programa, fecha_registro=registro,
            historial=[nota(registro, 'RECIBIDA', 'Solicitud registrada.')],
        )
        s.folio_proyecto, s.monto_aprobado, s.fecha_aprobacion_comite = folio_proyecto, monto, COMITE
        s.estado = Solicitud.Estado.BENEFICIARIO
        historial = [
            *s.historial,
            nota(cotejo, 'EN_DICTAMEN', 'La delegación cotejó la documentación completa. Pasa a dictaminación.'),
            nota(dictamen, 'JURIDICO_FAVORABLE', 'Dictámenes técnico y jurídico favorables: la solicitud es factible.'),
            nota(COMITE, 'BENEFICIARIO', f'El Comité aprobó la solicitud en el listado definitivo con el folio de proyecto '
                 f'{folio_proyecto} y un apoyo de ${monto:,.2f}. Ya es persona beneficiaria del programa.'),
        ]

        # Módulo 1 · documentos del registro
        for tipo_doc in DOCUMENTOS:
            Documento.objects.create(solicitud=s, tipo=tipo_doc, archivo=archivo(f'{tipo_doc}_{s.folio}.pdf', f'{tipo_doc} {s.folio}'))

        # Módulo 2 · dictámenes (bulk_create: sin save(), que movería el estado), contrato, cuenta y formalización
        tablas = criterios_mfs.tablas_de(datos_programa)
        evaluacion = {t: {str(n): True for n, *_ in criterios_mfs.TABLAS[t]['criterios']} for t in tablas}
        _, puntos = criterios_mfs.puntaje(tablas, evaluacion)
        Dictamen.objects.bulk_create([
            Dictamen(solicitud=s, tipo=Dictamen.Tipo.TECNICO, resultado=Dictamen.Resultado.FAVORABLE, fecha=dictamen,
                     observaciones='El predio cumple los criterios técnicos de la RO MFS 8.1.1.3.',
                     superficie_total=hectareas(poligono), sobreposiciones=[], puntaje=puntos,
                     superficie_arbolada=Decimal(superficie) * Decimal('0.85'), evaluacion=evaluacion),
            Dictamen(solicitud=s, tipo=Dictamen.Tipo.JURIDICO, resultado=Dictamen.Resultado.FAVORABLE, fecha=dictamen,
                     observaciones='La documentación legal acredita la propiedad o posesión del predio.'),
        ])
        Contrato.objects.create(solicitud=s, superficie=Decimal(superficie), generado_el=CONTRATO, validado_el=CONTRATO,
                                fundamento='Reglas de Operación del programa Manejo Forestal Sustentable para el ejercicio fiscal 2026 y su Convocatoria vigente.')
        CuentaBancaria.objects.create(solicitud=s, clabe=CLABE, titular=razon or f'{nombres} {apellido1} {apellido2}',
                                      banco='BANAMEX', fecha_registro=CONTRATO + timedelta(days=2),
                                      estado_cuenta=archivo(f'estado_cuenta_{s.folio}.pdf', f'Estado de cuenta {s.folio}'))
        Formalizacion.objects.create(solicitud=s, firmado_el=FIRMA, fecha_limite_obligaciones=LIMITE_OBLIGACIONES, registrada_el=FIRMA,
                                     contrato_firmado=archivo(f'Contrato_CA-{folio_proyecto}.pdf', f'Contrato firmado CA-{folio_proyecto}'))
        historial += [
            nota(CONTRATO, 'BENEFICIARIO', f'Contrato de adhesión CA-{folio_proyecto} enviado a {correo}. La persona ya forma '
                 f'parte del programa (folio de proyecto {folio_proyecto}).', 'CONTRATO_ENVIADO'),
            nota(FIRMA, 'BENEFICIARIO', f'Contrato de adhesión formalizado: firmado el {FIRMA:%d/%m/%Y}. Fecha límite para '
                 f'cumplir las obligaciones: {LIMITE_OBLIGACIONES:%d/%m/%Y}.', 'CONTRATO_FORMALIZADO'),
        ]

        # Módulo 4 · dos ministraciones (RO MFS 7.2), las dos pagadas por transferencia y avisadas
        primera = Decimal(str(apoyo['primera'])).quantize(Decimal('0.01'))
        esquema = 'Dos ministraciones según el concepto (RO MFS 7.2)'
        historial.append(nota(FIRMA + timedelta(days=3), 'BENEFICIARIO', f'El Comité asignó el esquema de pago "{esquema}": '
                              f'${primera:,.2f}, ${monto - primera:,.2f}.', 'MINISTRACIONES_ASIGNADAS'))
        for numero, (importe, pagada) in enumerate([(primera, PAGO_1), (monto - primera, PAGO_2)], start=1):
            m = Ministracion.objects.create(
                solicitud=s, numero=numero, de_total=2, esquema=esquema, monto=importe, estado=Ministracion.Estado.PAGADA,
                asignada_el=FIRMA + timedelta(days=3), turnada_el=pagada - timedelta(days=5), forma_pago='TRANSFERENCIA',
                importe=importe, referencia=f'RAS{s.pk:04d}{numero}', pagada_el=pagada, notificada_el=pagada + timedelta(days=1),
                comprobante=archivo(f'comprobante_{s.folio}_{numero}.pdf', f'Comprobante de pago {numero} {s.folio}'),
            )
            tipos = ['SOLICITUD_CHEQUE', 'OFICIO_DELEGACION'] + (['ENTREGABLE'] if numero == 2 else [])
            for tipo_soporte in tipos:
                SoporteMinistracion.objects.create(ministracion=m, tipo=tipo_soporte, cargado_el=pagada - timedelta(days=7),
                                                   archivo=archivo(f'{tipo_soporte.lower()}_{s.folio}_{numero}.pdf', f'{tipo_soporte} {s.folio}'))
            historial += [
                nota(pagada, 'BENEFICIARIO', f'Finanzas registró el pago de la ministración {numero} de 2 por transferencia '
                     f'(${importe:,.2f}).', 'PAGO_REGISTRADO'),
                nota(pagada + timedelta(days=1), 'BENEFICIARIO', f'Se avisó a la persona que su ministración {numero} está disponible.', 'PAGO_NOTIFICADO'),
            ]

        # Módulo 3 · reportes mensuales de julio a noviembre, informe final e inspección del área técnica
        for mes in range(7, 12):
            Reporte.objects.create(solicitud=s, tipo=Reporte.Tipo.PERIODICO, periodo=f'2026-{mes:02d}', enviado_el=date(2026, mes, 28),
                                   actividades='Avance del estudio técnico y recorridos de campo en el predio.',
                                   archivo=archivo(f'reporte_{s.folio}_2026-{mes:02d}.pdf', f'Reporte 2026-{mes:02d} {s.folio}'))
            historial.append(nota(date(2026, mes, 28), 'BENEFICIARIO', f'La persona beneficiaria envió su reporte del periodo 2026-{mes:02d}.', 'REPORTE_ENVIADO'))
        Reporte.objects.create(solicitud=s, tipo=Reporte.Tipo.FINAL, enviado_el=INFORME_FINAL,
                               actividades='Se concluyeron los estudios y entregables comprometidos en el contrato.',
                               archivo=archivo(f'informe_final_{s.folio}.pdf', f'Informe final {s.folio}'))
        Inspeccion.objects.create(solicitud=s, modalidad='GABINETE', obligacion='FINAL', fecha=INSPECCION, resultado='CUMPLE',
                                  observaciones='Se revisaron los entregables y el informe final: concluidos.', registrada_el=INSPECCION,
                                  formato=archivo(f'FO-PB-509-A_{s.folio}.pdf', f'FO-PB-509-A {s.folio}'))
        historial += [
            nota(INFORME_FINAL, 'BENEFICIARIO', 'La persona beneficiaria envió su reporte final de actividades.', 'REPORTE_ENVIADO'),
            nota(INSPECCION, 'BENEFICIARIO', f'El área técnica registró una evaluación de gabinete de las obligaciones finales el '
                 f'{INSPECCION:%d/%m/%Y}: cumple.', 'INSPECCION_REGISTRADA'),
        ]

        # Módulo 5 · cierre, padrón y certificado entregado (sin verificación en campo)
        Cierre.objects.create(solicitud=s, resultado='CONCLUIDO', padron_enviado_el=PADRON,
                              observaciones='Cumplió todos los compromisos del contrato de adhesión.')
        Cierre.objects.filter(pk=s.pk).update(cerrado_el=CIERRE)  # cerrado_el no es editable: se ajusta después
        certificado = Certificado.objects.create(
            solicitud=s, firmantes='Director(a) General de PROBOSQUE\nTitular de la Instancia Ejecutora del programa',
            firmado_el=CERT_FIRMA, archivo_firmado=archivo(f'CG-{folio_proyecto}.pdf', f'Certificado de graduacion CG-{folio_proyecto}'),
        )
        Certificado.objects.filter(pk=s.pk).update(generado_el=PADRON, enviado_el=CERT_ENTREGA)
        historial += [
            nota(CIERRE, 'BENEFICIARIO', 'La Instancia Ejecutora cerró el expediente: concluido satisfactoriamente.', 'EXPEDIENTE_CERRADO'),
            nota(PADRON, 'BENEFICIARIO', 'Los datos finales se enviaron al Padrón Único del Gobierno del Estado de México.', 'PADRON_ENVIADO'),
            nota(PADRON, 'BENEFICIARIO', f'Se generó el certificado de graduación {certificado.numero}.', 'CERTIFICADO_GENERADO'),
            nota(CERT_FIRMA, 'BENEFICIARIO', f'Se formalizó el certificado {certificado.numero} (firmado el {CERT_FIRMA:%d/%m/%Y}).', 'CERTIFICADO_FORMALIZADO'),
            nota(CERT_ENTREGA, 'BENEFICIARIO', f'Se entregó el certificado {certificado.numero} al correo {correo}.', 'CERTIFICADO_ENTREGADO'),
        ]
        s.historial = historial
        s.save()
        self.stdout.write(f'  {s.folio} · {folio_proyecto} · {razon or f"{nombres} {apellido1}"} · ${monto:,.2f}')
        return s

    def agregar_al_listado(self, convocatoria, creadas):
        """Las nuevas también quedan en el listado definitivo aprobado de la convocatoria (snapshot del Comité)."""
        listado, _ = Listado.objects.get_or_create(convocatoria=convocatoria, defaults={'techo': Decimal('20000000')})
        filas = list(listado.filas or [])
        comprometido = Decimal(str(listado.comprometido or 0)) + sum(s.monto_aprobado for s in creadas)
        techo = max(Decimal(str(listado.techo or 0)), comprometido)
        restante = techo - Decimal(str(listado.comprometido or 0))
        for s in creadas:
            restante -= s.monto_aprobado
            filas.append({
                'id': s.id, 'folio': s.folio, 'monto': float(s.monto_aprobado), 'nombre': s.datos_programa.get('razonSocial') or f'{s.nombres} {s.primer_apellido} {s.segundo_apellido}',
                'restante': float(restante), 'municipio': s.municipio, 'resultado': 'APROBADA',
                'registradaEl': s.fecha_registro.isoformat(), 'folioProyecto': s.folio_proyecto, 'montoCalculado': True,
            })
        listado.filas = filas
        listado.techo = techo
        listado.comprometido = comprometido
        listado.disponible = techo - comprometido
        listado.aprobado_el = listado.aprobado_el or COMITE
        listado.save()
