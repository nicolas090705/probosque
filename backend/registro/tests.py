# Pruebas de las reglas del módulo 1.
# Correr con: docker compose exec backend python manage.py test registro
# Django crea una base temporal "test_probosque" y la borra al terminar: tu base real no se toca.
import shutil
import tempfile
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Convocatoria, Programa, Solicitud


class ReglasRegistroTests(TestCase):
    def setUp(self):
        # El programa ya existe gracias a la migración 0002
        self.peg = Programa.objects.get(clave='guardabosques')
        hoy = timezone.localdate()
        self.abierta = Convocatoria.objects.create(
            programa=self.peg, fecha_apertura=hoy - timedelta(days=5),
            fecha_clausura=hoy + timedelta(days=30), texto='Convocatoria de prueba',
        )

    def nueva_solicitud(self, convocatoria):
        return Solicitud(
            convocatoria=convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido',
            primer_apellido='San Juan', telefono='7221234567', correo='prueba@correo.mx',
            delegacion='Toluca',
        )

    def test_carga_los_seis_programas(self):
        self.assertEqual(Programa.objects.count(), 6)

    def test_folio_con_siglas_anio_e_id(self):
        s = self.nueva_solicitud(self.abierta)
        s.full_clean()  # corre las validaciones, como lo hará la API
        s.save()
        self.assertEqual(s.folio, f'PEG-{self.abierta.ejercicio}-{s.pk:04d}')
        self.assertEqual(s.estado, Solicitud.Estado.RECIBIDA)
        self.assertEqual(s.historial[0]['estado'], 'RECIBIDA')

    def test_no_registra_si_la_convocatoria_esta_cerrada(self):
        hoy = timezone.localdate()
        cerrada = Convocatoria.objects.create(
            programa=self.peg, fecha_apertura=hoy - timedelta(days=60),
            fecha_clausura=hoy - timedelta(days=1), texto='Ya cerró',
        )
        self.assertEqual(cerrada.estado, 'cerrada')
        with self.assertRaises(ValidationError):
            self.nueva_solicitud(cerrada).full_clean()

    def test_clausura_no_puede_ser_antes_de_apertura(self):
        hoy = timezone.localdate()
        mala = Convocatoria(programa=self.peg, fecha_apertura=hoy, fecha_clausura=hoy - timedelta(days=1), texto='x')
        with self.assertRaises(ValidationError):
            mala.full_clean()


# ---------- Pruebas de la API (lo mismo que hará React con fetch) ----------

MEDIA_PRUEBAS = tempfile.mkdtemp()  # los archivos de prueba van a una carpeta temporal, no a media/


@override_settings(MEDIA_ROOT=MEDIA_PRUEBAS)
class ApiRegistroTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(MEDIA_PRUEBAS, ignore_errors=True)
        super().tearDownClass()

    def publicar_convocatoria(self, programa='guardabosques', apertura=-1, clausura=30):
        hoy = timezone.localdate()
        return self.client.post('/api/convocatorias/', {
            'programa': programa,
            'fecha_apertura': (hoy + timedelta(days=apertura)).isoformat(),
            'fecha_clausura': (hoy + timedelta(days=clausura)).isoformat(),
            'archivo_convocatoria': SimpleUploadedFile(
                'convocatoria.pdf', b'%PDF-1.4', content_type='application/pdf',
            ),
            'reglas_operacion': SimpleUploadedFile('ro.pdf', b'%PDF-1.4', content_type='application/pdf'),
        }, format='multipart')

    def datos_solicitud(self, convocatoria_id, **extra):
        return {
            'convocatoria': convocatoria_id, 'tipo_persona': 'Núcleo Agrario', 'nombres': 'Ejido',
            'primer_apellido': 'San Juan', 'telefono': '7221234567', 'correo': 'prueba@correo.mx',
            'delegacion': 'Toluca', 'municipio': 'Villa Victoria',
            'ubicacion': {'type': 'Point', 'coordinates': [-99.99, 19.43]},  # GeoJSON: [longitud, latitud]
            'datos_programa': {'superficie': 120}, **extra,
        }

    def test_publicar_y_consultar_convocatorias(self):
        r = self.publicar_convocatoria()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['estado'], 'abierta')
        self.assertIn('/media/convocatorias/archivos/convocatoria', r.data['archivo_convocatoria'])
        self.assertIn('/media/convocatorias/ro', r.data['reglas_operacion'])
        r = self.client.get('/api/convocatorias/?programa=guardabosques')
        self.assertEqual(len(r.data), 1)
        self.assertEqual(self.client.get('/api/convocatorias/?programa=plantaciones').data, [])

    def test_una_sola_convocatoria_vigente_por_programa(self):
        self.assertEqual(self.publicar_convocatoria().status_code, 201)
        r = self.publicar_convocatoria()  # mismo programa, periodos encimados
        self.assertEqual(r.status_code, 400)
        self.assertIn('Ya hay una convocatoria abierta de Guardabosques', str(r.data))
        r = self.publicar_convocatoria(apertura=10, clausura=60)  # próxima, pero abre antes de que cierre la vigente
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.publicar_convocatoria(programa='plantaciones').status_code, 201)  # otro programa sí
        self.assertEqual(self.publicar_convocatoria(apertura=31, clausura=90).status_code, 201)  # la siguiente, sí

    def test_publicar_requiere_archivo_de_convocatoria(self):
        hoy = timezone.localdate()
        r = self.client.post('/api/convocatorias/', {
            'programa': 'guardabosques',
            'fecha_apertura': (hoy - timedelta(days=1)).isoformat(),
            'fecha_clausura': (hoy + timedelta(days=30)).isoformat(),
        }, format='multipart')

        self.assertEqual(r.status_code, 400)
        self.assertIn('archivo_convocatoria', r.data)

    def test_registrar_solicitud_subir_documento_y_buscar_por_folio(self):
        convocatoria_id = self.publicar_convocatoria().data['id']
        r = self.client.post('/api/solicitudes/', self.datos_solicitud(convocatoria_id), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        folio, solicitud_id = r.data['folio'], r.data['id']
        self.assertTrue(folio.startswith('PEG-'))

        r = self.client.post('/api/documentos/', {
            'solicitud': solicitud_id, 'tipo': 'curp',
            'archivo': SimpleUploadedFile('curp.pdf', b'%PDF-1.4', content_type='application/pdf'),
        }, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)

        r = self.client.get(f'/api/solicitudes/?folio={folio.lower()}')  # minúsculas también encuentra
        self.assertEqual(len(r.data), 1)
        self.assertEqual(r.data[0]['documentos'][0]['nombre'], 'curp.pdf')
        self.assertEqual(r.data[0]['ubicacion']['type'], 'Point')

    def test_rechaza_solicitud_si_la_convocatoria_cerro(self):
        hoy = timezone.localdate()
        cerrada = Convocatoria.objects.create(
            programa=Programa.objects.get(clave='guardabosques'),
            fecha_apertura=hoy - timedelta(days=60), fecha_clausura=hoy - timedelta(days=1), texto='Cerró',
        )
        r = self.client.post('/api/solicitudes/', self.datos_solicitud(cerrada.id), format='json')
        self.assertEqual(r.status_code, 400)

    def test_acepta_cualquier_clabe(self):
        convocatoria_id = self.publicar_convocatoria().data['id']
        datos = self.datos_solicitud(convocatoria_id, datos_programa={'clabe': '123456789012345678'})
        r = self.client.post('/api/solicitudes/', datos, format='json')
        self.assertEqual(r.status_code, 201, r.data)

    def test_estado_no_se_puede_mandar_desde_la_api(self):
        convocatoria_id = self.publicar_convocatoria().data['id']
        r = self.client.post('/api/solicitudes/', self.datos_solicitud(convocatoria_id, estado='NO_FACTIBLE'), format='json')
        self.assertEqual(r.data['estado'], 'RECIBIDA')

    def test_ventanilla_registra_y_queda_en_el_historial(self):
        # HU-1.2-02: la Delegación captura la solicitud de quien llega en persona
        convocatoria_id = self.publicar_convocatoria().data['id']
        r = self.client.post('/api/solicitudes/', self.datos_solicitud(convocatoria_id, origen='VENTANILLA'), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['origen'], 'VENTANILLA')
        self.assertIn('ventanilla', r.data['historial'][0]['nota'])

    # ---------- HU-1.3-01: polígono del predio ----------

    KML = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Polygon><outerBoundaryIs><LinearRing>'
        b'<coordinates>-98.7420,19.1210,0 -98.7350,19.1210,0 -98.7350,19.1150,0 -98.7420,19.1150,0 -98.7420,19.1210,0'
        b'</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>'
    )

    def nueva_solicitud_api(self):
        # Una sola convocatoria vigente por programa: si ya se publicó en esta prueba, se reutiliza
        vigente = Convocatoria.objects.filter(programa__clave='guardabosques').first()
        convocatoria_id = vigente.id if vigente else self.publicar_convocatoria().data['id']
        # Una persona no puede aplicar dos veces: cada solicitud de la prueba es de otra
        n = Solicitud.objects.count() + 1
        datos = self.datos_solicitud(convocatoria_id, correo=f'prueba{n}@correo.mx', nombres=f'Ejido {n}')
        del datos['ubicacion']  # la ubicación debe salir del polígono
        return self.client.post('/api/solicitudes/', datos, format='json').data['id']

    def subir_sig(self, solicitud_id, nombre, contenido):
        return self.client.post('/api/documentos/', {
            'solicitud': solicitud_id, 'tipo': 'validacionSig', 'archivo': SimpleUploadedFile(nombre, contenido),
        }, format='multipart')

    def test_kml_llena_poligono_y_ubicacion(self):
        solicitud_id = self.nueva_solicitud_api()
        r = self.subir_sig(solicitud_id, 'predio.kml', self.KML)
        self.assertEqual(r.status_code, 201, r.data)
        s = self.client.get(f'/api/solicitudes/{solicitud_id}/').data
        self.assertEqual(s['poligono']['type'], 'MultiPolygon')
        lon, lat = s['ubicacion']['coordinates']
        self.assertAlmostEqual(lon, -98.7385, places=3)  # centro del predio, en Amecameca
        self.assertAlmostEqual(lat, 19.118, places=3)
        # 0.007° × 0.006° cerca de Amecameca ≈ 735 m × 665 m ≈ 49 ha (para compararlas con las declaradas)
        self.assertTrue(45 < s['superficie_poligono'] < 52, s['superficie_poligono'])
        self.assertIsNone(self.client.get(f'/api/solicitudes/{self.nueva_solicitud_api()}/').data['superficie_poligono'])

    def test_una_persona_no_aplica_a_dos_convocatorias(self):
        vigente = self.publicar_convocatoria().data['id']
        datos = self.datos_solicitud(vigente)
        self.assertEqual(self.client.post('/api/solicitudes/', datos, format='json').status_code, 201)
        # Mismo correo con otro nombre, y mismo nombre con otro correo: es la misma persona
        for cambio in ({'correo': 'PRUEBA@correo.mx', 'nombres': 'Otra'}, {'correo': 'otro@correo.mx'}):
            r = self.client.post('/api/solicitudes/', {**datos, **cambio}, format='json')
            self.assertEqual(r.status_code, 400)
            self.assertIn('no se puede aplicar a dos convocatorias', str(r.data))
        # En otro programa, con el mismo correo, tampoco
        hoy = timezone.localdate()
        otra = Convocatoria.objects.create(programa=Programa.objects.get(clave='capturando-carbono'), texto='Otra',
                                           fecha_apertura=hoy, fecha_clausura=hoy + timedelta(days=5))
        r = self.client.post('/api/solicitudes/', {**datos, 'convocatoria': otra.id}, format='json')
        self.assertIn('no se puede aplicar a dos convocatorias', str(r.data))
        # Si la primera no fue factible, sí puede volver a intentarlo
        Solicitud.objects.update(estado=Solicitud.Estado.NO_FACTIBLE)
        self.assertEqual(self.client.post('/api/solicitudes/', datos, format='json').status_code, 201)

    def test_rechaza_archivo_sig_que_no_es_poligono(self):
        r = self.subir_sig(self.nueva_solicitud_api(), 'predio.kml', b'esto no es un kml')
        self.assertEqual(r.status_code, 400)
        self.assertIn('archivo', r.data)

    def test_rechaza_poligono_fuera_del_estado_de_mexico(self):
        # Mismo polígono pero con latitud y longitud intercambiadas (error común)
        al_reves = self.KML
        for lon, lat in [(b'-98.7420', b'19.1210'), (b'-98.7350', b'19.1150')]:
            al_reves = al_reves.replace(lon, b'LON').replace(lat, lon).replace(b'LON', lat)
        r = self.subir_sig(self.nueva_solicitud_api(), 'al_reves.kml', al_reves)
        self.assertEqual(r.status_code, 400)


@override_settings(MEDIA_ROOT=MEDIA_PRUEBAS)
class DatosPruebaTests(TestCase):
    """El comando datos_prueba carga solicitudes en cada estado y no duplica si se corre dos veces."""

    def test_carga_una_vez_y_respeta_las_reglas(self):
        from io import StringIO

        from django.core.management import call_command

        call_command('datos_prueba', stdout=StringIO())
        call_command('datos_prueba', stdout=StringIO())  # la segunda vez no debe agregar nada
        solicitudes = Solicitud.objects.filter(correo__endswith='@datos-prueba.mx')
        self.assertEqual(solicitudes.count(), 8)
        self.assertEqual(Convocatoria.objects.count(), 6)  # una abierta por programa
        # Si a alguien le falta una (por ejemplo, la de MFS que se agregó después), solo carga esa
        solicitudes.get(correo='solicitante7@datos-prueba.mx').delete()
        call_command('datos_prueba', stdout=StringIO())
        self.assertEqual(solicitudes.count(), 8)
        estados = set(solicitudes.values_list('estado', flat=True))
        self.assertEqual(estados, {'RECIBIDA', 'SUBSANACION', 'EN_DICTAMEN', 'JURIDICO_FAVORABLE', 'NO_FACTIBLE'})
        self.assertFalse(solicitudes.filter(ubicacion__isnull=True).exists())  # el KML llenó la ubicación


class ApoyoManejoForestalTests(APITestCase):
    """RO MFS 2026, numeral 7.2: el monto sale de la tabla, no se captura."""

    def calcular(self, estudios=(), certificaciones=(), superficie=None, predios=3):
        from .apoyos import calcular_apoyo_mfs
        return calcular_apoyo_mfs({
            'estudiosTecnicos': list(estudios), 'certificacionesFsc': list(certificaciones),
            'superficiePredio': superficie, 'prediosGrupo': predios,
        })

    def test_pmf_maderable_segun_superficie(self):
        self.assertEqual(self.calcular(['Maderable'], superficie=300)['total'], 165000)
        self.assertEqual(self.calcular(['Maderable'], superficie=250)['total'], 65000)  # 250 ya no es "mayor a 250"
        self.assertEqual(self.calcular(['Maderable'], superficie='96')['total'], 65000)
        self.assertEqual(self.calcular(['Maderable'], superficie=95)['total'], 30000)
        self.assertEqual(self.calcular(['PMF Combinado'], superficie=251)['total'], 175000)
        self.assertEqual(self.calcular(['PMF Combinado'], superficie=100)['total'], 75000)

    def test_ministraciones_70_30_en_etf_y_50_50_en_fsc(self):
        apoyo = self.calcular(['Maderable'], ['Declaración de servicios ecosistémicos'], superficie=300)
        self.assertEqual(apoyo['total'], 165000 + 20000)
        self.assertEqual(apoyo['primera'], 115500 + 10000)  # 70% de 165,000 + 50% de 20,000
        self.assertEqual(apoyo['segunda'], 49500 + 10000)
        self.assertEqual([c['numero'] for c in apoyo['conceptos']], [1, 15])

    def test_montos_fijos(self):
        self.assertEqual(self.calcular(['No Maderable', 'Informe preventivo'])['total'], 25000 + 30000)
        self.assertEqual(self.calcular(['Documento Técnico Unificado (DTU)'])['total'], 175000)
        self.assertEqual(self.calcular(certificaciones=['Certificación para Manejo Forestal (de forma Grupal)'])['total'], 600000)
        self.assertEqual(self.calcular(certificaciones=['Mantenimiento a la Certificación para la Cadena de Custodia'])['total'], 95600)

    def test_fsc_grupal_pide_minimo_de_predios(self):
        grupal = 'Certificación para Manejo Forestal (de forma Grupal)'
        mantenimiento = 'Mantenimiento a la Certificación de manejo forestal en forma grupal'
        with self.assertRaisesMessage(ValueError, 'al menos 3 predios'):
            self.calcular(certificaciones=[grupal], predios=2)
        self.assertEqual(self.calcular(certificaciones=[mantenimiento], predios=2)['total'], 130000)
        with self.assertRaisesMessage(ValueError, 'al menos 2 predios'):
            self.calcular(certificaciones=[mantenimiento], predios=1)
        with self.assertRaisesMessage(ValueError, 'número de predios'):
            self.calcular(certificaciones=[grupal], predios='')
        # Cadena de custodia es individual: no pide predios
        self.assertEqual(self.calcular(certificaciones=['Certificación para la Cadena de Custodia FSC'], predios='')['total'], 140000)

    def test_reglas_que_rechazan(self):
        with self.assertRaisesMessage(ValueError, 'más de 7 hectáreas'):
            self.calcular(['Maderable'], superficie=7)
        with self.assertRaisesMessage(ValueError, 'solo el combinado'):
            self.calcular(['PMF Combinado', 'Maderable'], superficie=100)
        with self.assertRaisesMessage(ValueError, 'al menos un'):
            self.calcular()
        with self.assertRaisesMessage(ValueError, 'superficie'):
            self.calcular(['Maderable'])

    def test_la_api_calcula_el_monto_y_rechaza_lo_que_no_encaja(self):
        hoy = timezone.localdate()
        convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave='manejo-forestal'), texto='Prueba MFS',
            fecha_apertura=hoy - timedelta(days=1), fecha_clausura=hoy + timedelta(days=30),
        )
        datos = {
            'convocatoria': convocatoria.id, 'tipo_persona': 'Núcleo Agrario', 'nombres': 'Ejido',
            'primer_apellido': 'San Juan', 'telefono': '7221234567', 'correo': 'prueba@correo.mx',
            'delegacion': 'Toluca', 'municipio': 'Villa Victoria',
        }
        r = self.client.post('/api/solicitudes/', {
            **datos, 'datos_programa': {'estudiosTecnicos': ['Maderable'], 'superficiePredio': '120'},
        }, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['apoyo']['total'], 65000)
        # El monto es de solo lectura: aunque se mande, se ignora
        r = self.client.post('/api/solicitudes/', {
            **datos, 'correo': 'otro@correo.mx', 'nombres': 'Comunidad', 'apoyo': {'total': 1}, 'datos_programa': {'estudiosTecnicos': ['Maderable'], 'superficiePredio': 300},
        }, format='json')
        self.assertEqual(r.data['apoyo']['total'], 165000)
        r = self.client.post('/api/solicitudes/', {
            **datos, 'datos_programa': {'estudiosTecnicos': ['Maderable'], 'superficiePredio': 5},
        }, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('datos_programa', r.data)
        # FO-PB-501B, III: un solo concepto, a) estudios técnicos o b) certificación FSC
        r = self.client.post('/api/solicitudes/', {
            **datos, 'datos_programa': {'estudiosTecnicos': ['Maderable'], 'superficiePredio': 120,
                                        'certificacionesFsc': ['Declaración de servicios ecosistémicos']},
        }, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('solo un concepto', str(r.data))

    def test_el_comite_no_puede_aprobar_otro_monto_en_mfs(self):
        from django.core.exceptions import ValidationError as DjangoValidationError
        hoy = timezone.localdate()
        convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave='manejo-forestal'), texto='Prueba MFS',
            fecha_apertura=hoy - timedelta(days=1), fecha_clausura=hoy + timedelta(days=30),
        )
        s = Solicitud.objects.create(
            convocatoria=convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido', primer_apellido='X',
            telefono='7221234567', correo='x@correo.mx', delegacion='Toluca',
            datos_programa={'estudiosTecnicos': ['Maderable'], 'superficiePredio': 120},
            estado=Solicitud.Estado.JURIDICO_FAVORABLE,
        )
        with self.assertRaisesMessage(DjangoValidationError, '65,000.00'):
            s.aprobar_por_comite('MFS-2026-P001', 70000)
        s.aprobar_por_comite('MFS-2026-P001', 65000)
        self.assertEqual(s.estado, 'BENEFICIARIO')
