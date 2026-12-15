# Pruebas del flujo completo de Restauración Hidrológico-Forestal (RO RHF 2026):
#   registro (HU-1.2-01) → cotejo y desecho (HU-2.1-01) → visita de campo (HU-2.2-01) → dictamen técnico
#   (HU-2.3-01) → dictamen jurídico (HU-2.4-01) → listado (HU-2.5-01) → contrato (HU-2.7-01) → planta
#   (HU-3.3-01), más el PTRFI actualizado (RO RHF 8.1.1.2). La verificación final y el cierre (módulo 5) se
#   prueban en cierre/tests_restauracion.py.
# Correr con: docker compose exec backend python manage.py test aprobacion
import json
from io import StringIO
import shutil
import tempfile
from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from aprobacion.comite import sesion_de_prueba
from aprobacion.models import Contrato, CuentaBancaria, DiagnosticoTecnico, Formalizacion
from finanzas.models import Ministracion, Reintegro
from registro.models import Convocatoria, Programa, Solicitud
from seguimiento.models import Reporte

MEDIA_PRUEBAS = tempfile.mkdtemp()
CLABE = '002010077777777771'


def archivo(nombre, contenido=b'%PDF prueba'):
    return SimpleUploadedFile(nombre, contenido)


def foto():
    return SimpleUploadedFile('visita.jpg', b'\xff\xd8\xff foto', content_type='image/jpeg')


def geojson(*cuadros):
    """Polígonos cuadrados (lon, lat, lado en grados) cerca de Amecameca. 0.001° ≈ 105 m × 111 m ≈ 1.16 ha."""
    poligonos = [[[[x, y], [x + l, y], [x + l, y + l], [x, y + l], [x, y]]] for x, y, l in cuadros]
    datos = {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'MultiPolygon', 'coordinates': poligonos}}
    ]}
    return SimpleUploadedFile('poligonal.geojson', json.dumps(datos).encode())


# Un predio de unos 6.5 ha (0.0025° de lado) y otro chiquito de unas 0.1 ha
PREDIO = (-98.740, 19.116, 0.0025)
PEDACITO = (-98.730, 19.116, 0.0003)

RESPUESTAS_CAMPO = {'SELECCION': {'b': True, 'e': True}, 'PRIORIZACION': {'a': True, 'b': False, 'd': True, 'e': False}}


@override_settings(MEDIA_ROOT=MEDIA_PRUEBAS)
class BaseRestauracion(APITestCase):
    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(MEDIA_PRUEBAS, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.hoy = timezone.localdate()
        self.convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave='restauracion'), texto='Prueba',
            fecha_apertura=self.hoy - timedelta(days=200), fecha_clausura=self.hoy + timedelta(days=60),
        )
        # Pide 4 ha de Bosques de agua y 2 ha de Preservación: $3,500 × 4 + $3,000 × 2 = $20,000 (RO 7.2.2 y 7.2.3)
        self.solicitud = self.nueva_solicitud({
            'superficieTotal': 6, 'bosquesAgua': 4, 'preservacionReforestacion2024': 2,
            'gruposPrioritarios': ['Mujeres o grupo de mujeres'],
        })
        Solicitud.objects.filter(pk=self.solicitud.pk).update(fecha_registro=self.hoy - timedelta(days=30))
        self.solicitud.refresh_from_db()
        self.solicitud.aceptar_expediente()  # HU-2.1-01: la ventanilla cotejó; pasa a EN_DICTAMEN

    def nueva_solicitud(self, datos, correo='rhf@correo.mx'):
        solicitud = Solicitud(
            convocatoria=self.convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido', primer_apellido='Nexapa',
            telefono='7221234567', correo=correo, delegacion='Amecameca', datos_programa=datos,
        )
        solicitud.full_clean()
        solicitud.save()
        return solicitud

    def diagnosticar(self, superficies=None, poligono='nuevo', fotos=1, **cambios):
        datos = {
            'solicitud': self.solicitud.id, 'fecha_visita': (self.hoy - timedelta(days=2)).isoformat(),
            'tecnico': 'Ing. Laura Pérez', 'zona_climatica': 'TEMPLADA', 'tipo_vegetacion': 'Bosque de oyamel',
            'cobertura_arborea': '25', 'sobrevivencia': '80',
            'respuestas': json.dumps(RESPUESTAS_CAMPO),
            'superficies': json.dumps(superficies or {'BOSQUES_AGUA': 4, 'PRESERVACION': 2}),
            'archivo_poligono': geojson(PREDIO) if poligono == 'nuevo' else poligono,
            'fotos': [foto() for _ in range(fotos)],
            **cambios,
        }
        datos = {campo: valor for campo, valor in datos.items() if valor is not None}  # None = no se manda
        return self.client.post('/api/diagnosticos/registrar/', datos, format='multipart')

    def dictaminar(self, tipo, resultado, evaluacion=None, observaciones='Revisado.'):
        return self.client.post('/api/dictamenes/', {
            'solicitud': self.solicitud.id, 'tipo': tipo, 'resultado': resultado,
            'observaciones': observaciones, 'evaluacion': evaluacion or {},
        }, format='json')

    TECNICO_OK = {'SELECCION': {'l': True, 'm': True},
                  'PRIORIZACION': {'f': True, 'h': False, 'l': True, 'm': True, 'n': True}}
    JURIDICO_OK = {'JURIDICA': {'e': True, 'g': True, 'h': True, 'c2': True, 'i': True, 'k': True, 'n': True, 'o': True}}

    def llevar_a_factible(self):
        self.assertEqual(self.diagnosticar().status_code, 200)
        self.assertEqual(self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK).status_code, 201)
        r = self.dictaminar('JURIDICO', 'FAVORABLE', self.JURIDICO_OK)
        self.assertEqual(r.status_code, 201, r.data)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.estado, 'JURIDICO_FAVORABLE')


class RegistroRestauracionTests(BaseRestauracion):
    """HU-1.2-01 y HU-2.1-01."""

    def test_superficie_minima_modalidad_y_suma_de_conceptos(self):
        with self.assertRaisesMessage(ValidationError, '0.5 ha'):
            self.nueva_solicitud({'superficieTotal': 0.3, 'bosquesAgua': 0.3})
        with self.assertRaisesMessage(ValidationError, 'modalidad'):
            self.nueva_solicitud({'superficieTotal': 5, 'restauracionIntegral': 5})
        with self.assertRaisesMessage(ValidationError, 'no pueden sumar más'):
            self.nueva_solicitud({'superficieTotal': 3, 'bosquesAgua': 2, 'preservacionReforestacion2023': 2})
        with self.assertRaisesMessage(ValidationError, 'al menos un concepto'):
            self.nueva_solicitud({'superficieTotal': 3})

    def test_monto_sale_de_la_tabla_de_las_ro(self):
        apoyo = self.solicitud.apoyo
        self.assertEqual(apoyo['total'], 20000.0)
        self.assertEqual(apoyo['primera'], 14000.0)  # 70% al firmar
        self.assertEqual(apoyo['segunda'], 6000.0)   # 30% al concluir
        uno = self.nueva_solicitud({'superficieTotal': 2, 'restauracionIntegral': 2,
                                    'modalidadRestauracion': 'Modalidad uno'}, correo='otra@correo.mx')
        self.assertEqual(uno.apoyo['total'], 60000.0)  # $30,000 por ha (RO 7.2.1.1)

    def test_desechar_solo_cuando_vence_la_subsanacion(self):
        otra = self.nueva_solicitud({'superficieTotal': 1, 'bosquesAgua': 1}, correo='otra@correo.mx')
        otra.pedir_subsanacion('Falta la CURP.')
        r = self.client.post(f'/api/expedientes/{otra.id}/desechar/')
        self.assertEqual(r.status_code, 400)
        self.assertIn('todavía no vence', str(r.data))
        Solicitud.objects.filter(pk=otra.pk).update(limite_subsanacion=self.hoy - timedelta(days=1))
        r = self.client.post(f'/api/expedientes/{otra.id}/desechar/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['estado'], 'NO_FACTIBLE')
        self.assertIn('desechada', r.data['historial'][-1]['nota'])


class DiagnosticoTecnicoTests(BaseRestauracion):
    """HU-2.2-01 · Visita técnica y evaluación espacial."""

    def test_pide_poligonal_fotos_y_toda_la_lista_de_campo(self):
        r = self.diagnosticar(fotos=0)
        self.assertEqual(r.status_code, 400)
        self.assertIn('fotografía', str(r.data))
        r = self.diagnosticar(respuestas=json.dumps({'SELECCION': {'b': True}}))
        self.assertEqual(r.status_code, 400)
        self.assertIn('inciso e', str(r.data))
        r = self.diagnosticar(poligono=archivo('poligono.kml', b'no es un kml'))
        self.assertEqual(r.status_code, 400)
        self.assertFalse(DiagnosticoTecnico.objects.exists())  # todo o nada

    def test_no_verifica_mas_de_lo_pedido_ni_conceptos_que_no_pidio(self):
        r = self.diagnosticar(superficies={'BOSQUES_AGUA': 5})
        self.assertIn('solo pidió 4', str(r.data))
        r = self.diagnosticar(superficies={'RFI_UNO': 1})
        self.assertIn('no pidió', str(r.data))

    def test_preservacion_exige_sobrevivencia(self):
        r = self.diagnosticar(sobrevivencia='')
        self.assertEqual(r.status_code, 400)
        self.assertIn('sobrevivencia', r.data)

    def test_factible_fija_superficie_monto_y_planta(self):
        r = self.diagnosticar(superficies={'BOSQUES_AGUA': 3, 'PRESERVACION': 2})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['resultado'], 'FACTIBLE')
        self.assertEqual(Decimal(r.data['superficie_verificada']), Decimal('5'))
        # RO 10.1 s): cobertura de 0 a 30% en clima templado → de 600 a 800 plantas por ha
        self.assertEqual(r.data['plantas']['minimo'], 3000)
        self.assertEqual(r.data['plantas']['maximo'], 4000)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.apoyo['total'], 16500.0)  # ya con lo verificado: 3 × 3,500 + 2 × 3,000
        self.assertIsNotNone(self.solicitud.poligono)  # la poligonal de campo es la definitiva

    def test_guarda_el_poligono_declarado_y_cuanto_coincide_con_el_de_campo(self):
        from registro.geo import leer_poligono_subido
        Solicitud.objects.filter(pk=self.solicitud.pk).update(poligono=leer_poligono_subido(geojson(PREDIO)))
        r = self.diagnosticar(desviaciones='La cerca del lado norte está 20 m adentro.')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNotNone(r.data['poligono_declarado'])  # capa 1: lo que se declaró
        self.assertIsNotNone(r.data['poligono'])  # capa 2: lo levantado en campo
        self.assertEqual(r.data['coincidencia'], 100.0)  # mismo polígono: coincide completo
        self.assertEqual(r.data['desviaciones'], 'La cerca del lado norte está 20 m adentro.')

    def test_cobertura_alta_y_sobrevivencia_baja_no_son_factibles(self):
        r = self.diagnosticar(cobertura_arborea='60', sobrevivencia='50')
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE')
        motivos = ' '.join(r.data['motivos'])
        self.assertIn('a) El predio tiene cobertura arbórea máxima del 49%', motivos)
        self.assertIn('d) Preservación', motivos)

    def test_poligono_menor_a_un_cuarto_de_hectarea_no_es_factible(self):
        r = self.diagnosticar(poligono=geojson(PREDIO, PEDACITO))
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE')
        self.assertIn('0.25 ha', ' '.join(r.data['motivos']))

    def test_se_corrige_hasta_que_hay_dictamen_tecnico(self):
        self.assertEqual(self.diagnosticar().status_code, 200)
        r = self.diagnosticar(fotos=0, poligono=None, cobertura_arborea='20')  # corrección: conserva fotos y polígono
        self.assertEqual(r.status_code, 200, r.data)
        self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK)
        r = self.diagnosticar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('ya emitió el dictamen técnico', str(r.data))


class DictamenesRestauracionTests(BaseRestauracion):
    """HU-2.3-01 y HU-2.4-01 con las listas de las RO."""

    def test_sin_diagnostico_no_hay_dictamen_tecnico(self):
        r = self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK)
        self.assertEqual(r.status_code, 400)
        self.assertIn('Diagnóstico Técnico', str(r.data))
        guia = self.client.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={self.solicitud.id}').data
        self.assertIn('todavía no registra', guia['falta'])

    def test_criterio_de_seleccion_en_no_obliga_a_desfavorable(self):
        self.diagnosticar(cobertura_arborea='70')
        r = self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK)
        self.assertEqual(r.status_code, 400)
        self.assertIn('debe ser desfavorable', str(r.data))
        r = self.dictaminar('TECNICO', 'DESFAVORABLE', self.TECNICO_OK, 'Cobertura arbórea de 70%.')
        self.assertEqual(r.status_code, 201, r.data)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.estado, 'NO_FACTIBLE')

    def test_evaluacion_tecnica_trae_lo_de_campo_ya_contestado(self):
        self.diagnosticar()
        guia = self.client.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={self.solicitud.id}').data
        seleccion = {c['numero']: c for c in guia['tablas'][0]['criterios']}
        self.assertTrue(seleccion['a']['automatico'])  # cobertura del diagnóstico
        self.assertTrue(seleccion['b']['automatico'])  # contestado en campo
        self.assertFalse(seleccion['m']['automatico'])  # lo revisa el Área Técnica en el SIG
        priorizacion = {c['numero']: c for c in guia['tablas'][1]['criterios']}
        self.assertIn('e', priorizacion)      # aplica porque pidió Bosques de agua
        self.assertNotIn('i', priorizacion)   # áreas elegibles: solo Restauración Integral modalidad uno
        self.assertTrue(priorizacion['n']['sugerido'])  # marcó un grupo prioritario en el formulario

    def test_cruza_el_predio_con_las_capas_de_zonas(self):
        # HU-2.2-01: se carga la capa de ejemplo (ficticia) y el predio cae en el Bosque de Agua y el área elegible
        from django.conf import settings
        from aprobacion.models import ZonaEspecial
        ruta = settings.BASE_DIR.parent / 'docs' / 'pruebas' / 'zonas_ficticias.geojson'
        call_command('cargar_zonas', str(ruta), stdout=StringIO())
        self.assertEqual(ZonaEspecial.objects.count(), 4)
        guia = self.client.get(f'/api/diagnosticos/guia/?solicitud={self.solicitud.id}').data
        self.assertEqual(guia['zonas'], [])  # sin polígono todavía no hay cruce
        self.diagnosticar()
        guia = self.client.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={self.solicitud.id}').data
        self.assertEqual(sorted(z['tipo'] for z in guia['zonas']), ['AREA_ELEGIBLE', 'BOSQUE_DE_AGUA'])
        # --reemplazar no duplica las zonas del mismo archivo
        call_command('cargar_zonas', str(ruta), '--reemplazar', stdout=StringIO())
        self.assertEqual(ZonaEspecial.objects.count(), 4)

    def test_puntaje_de_priorizacion_y_factible_con_los_dos_dictamenes(self):
        self.llevar_a_factible()
        tecnico = self.solicitud.dictamenes.get(tipo='TECNICO')
        # Aplican a, b, c, d, e, f, h, l, m, n (10). Cumple a, c (cobertura 25%), d, f, l, m, n = 7 → 70%
        self.assertEqual(tecnico.puntaje, Decimal('70.00'))

    def test_juridico_pide_toda_la_lista_y_revisa_el_listado_de_incumplidos(self):
        self.diagnosticar()
        self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK)
        r = self.dictaminar('JURIDICO', 'FAVORABLE', {'JURIDICA': {'e': True}})
        self.assertEqual(r.status_code, 400)
        self.assertIn('Faltan', str(r.data))
        # Otra solicitud de la misma persona con un reintegro con bloqueo (HU-4.2-01)
        anterior = Solicitud.objects.create(
            convocatoria=self.convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido', primer_apellido='Nexapa',
            telefono='7221234567', correo='rhf@correo.mx', delegacion='Amecameca',
        )
        Reintegro.objects.create(solicitud=anterior, causa='INCUMPLIMIENTO', motivo='x', importe=100, banco='B',
                                 clabe=CLABE, titular='PROBOSQUE', bloqueo=True)
        guia = self.client.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={self.solicitud.id}').data
        self.assertIn(anterior.folio, guia['bloqueo'])
        r = self.dictaminar('JURIDICO', 'FAVORABLE', self.JURIDICO_OK)
        self.assertEqual(r.status_code, 400)
        self.assertIn('Listado de Personas Beneficiarias Incumplidas', str(r.data))


class BeneficiarioRestauracionTests(BaseRestauracion):
    """HU-2.5-01, HU-2.7-01 y HU-3.3-01."""

    def setUp(self):
        super().setUp()
        self.llevar_a_factible()

    def aprobar(self, monto):
        return self.client.post('/api/listados/aprobar/', {
            'convocatoria': self.convocatoria.id, 'techo': '100000', 'comprometido': monto,
            'disponible': str(Decimal('100000') - Decimal(monto)), 'filas': [],
            'aprobadas': [{'solicitud': self.solicitud.id, 'folio_proyecto': 'RHF-2026-P001', 'monto': monto}],
            'sesion': sesion_de_prueba('restauracion'),
        }, format='json')

    def llevar_a_formalizado(self):
        self.assertEqual(self.aprobar('20000.00').status_code, 200)
        self.solicitud.refresh_from_db()
        Contrato.objects.create(solicitud=self.solicitud, superficie=6, fundamento='RO RHF')
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=archivo('ec.pdf'))
        Formalizacion.objects.create(solicitud=self.solicitud, firmado_el=self.hoy - timedelta(days=60),
                                     contrato_firmado=archivo('c.pdf'), fecha_limite_obligaciones=self.hoy + timedelta(days=60))
        r = self.client.post('/api/ministraciones/asignar/', {'solicitud': self.solicitud.id, 'esquema': '70-30'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)

    def test_comite_solo_aprueba_el_monto_de_las_ro(self):
        r = self.aprobar('25000.00')
        self.assertEqual(r.status_code, 400)
        self.assertIn('20,000.00', str(r.data))

    def test_contrato_lleva_la_superficie_verificada_en_campo(self):
        self.aprobar('20000.00')
        self.solicitud.refresh_from_db()
        contrato = Contrato(solicitud=self.solicitud, superficie=5, fundamento='RO RHF')
        with self.assertRaisesMessage(ValidationError, 'verificada en campo: 6 ha'):
            contrato.full_clean()

    def test_vale_de_planta_no_pasa_del_maximo_de_la_ro(self):
        self.aprobar('20000.00')
        vale = {'solicitud': self.solicitud.id, 'vivero': 'Vivero Amecameca', 'especies': 'Oyamel'}
        r = self.client.post('/api/vales-planta/', {**vale, 'cantidad': 6000}, format='multipart')
        self.assertEqual(r.status_code, 400)
        self.assertIn('4,800', str(r.data))  # 6 ha × 800
        r = self.client.post('/api/vales-planta/', {**vale, 'cantidad': 4000}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)


class PtrfiActualizadoTests(BaseRestauracion):
    """RO RHF 8.1.1.2 (último párrafo) y 8.1.9 b num. 4: Restauración Forestal Integral con superficie ajustada."""

    def setUp(self):
        super().setUp()
        # Pide 6 ha de Restauración Forestal Integral modalidad dos; en campo solo se verifican 5
        self.solicitud = self.nueva_solicitud({'superficieTotal': 6, 'restauracionIntegral': 6,
                                               'modalidadRestauracion': 'Modalidad dos'}, correo='rfi@correo.mx')
        Solicitud.objects.filter(pk=self.solicitud.pk).update(fecha_registro=self.hoy - timedelta(days=30))
        self.solicitud.refresh_from_db()
        self.solicitud.aceptar_expediente()
        self.assertEqual(self.diagnosticar(superficies={'RFI_DOS': 5}).status_code, 200)
        self.assertEqual(self.dictaminar('TECNICO', 'FAVORABLE', self.TECNICO_OK).status_code, 201)
        self.assertEqual(self.dictaminar('JURIDICO', 'FAVORABLE', self.JURIDICO_OK).status_code, 201)
        self.solicitud.refresh_from_db()
        monto = f"{self.solicitud.apoyo['total']:.2f}"  # 5 ha × $14,000 (RO 7.2.1.2)
        r = self.client.post('/api/listados/aprobar/', {
            'convocatoria': self.convocatoria.id, 'techo': '100000', 'comprometido': monto,
            'disponible': str(Decimal('100000') - Decimal(monto)), 'filas': [],
            'aprobadas': [{'solicitud': self.solicitud.id, 'monto': monto}],
            'sesion': sesion_de_prueba('restauracion'),
        }, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.solicitud.refresh_from_db()

    def test_sin_ptrfi_actualizado_no_se_elabora_el_contrato(self):
        ptrfi = self.client.get(f'/api/solicitudes/{self.solicitud.id}/').data['ptrfi_actualizado']
        self.assertEqual((ptrfi['solicitadas'], ptrfi['asignadas'], ptrfi['entregado']), (6.0, 5.0, False))
        contrato = Contrato(solicitud=self.solicitud, superficie=5, fundamento='RO RHF')
        with self.assertRaisesMessage(ValidationError, 'Falta el PTRFI actualizado'):
            contrato.full_clean()
        # Ya como beneficiaria solo se recibe ese documento (y en PDF)
        r = self.client.post('/api/documentos/', {'solicitud': self.solicitud.id, 'tipo': 'curp',
                                                   'archivo': archivo('curp.pdf')}, format='multipart')
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/documentos/', {'solicitud': self.solicitud.id, 'tipo': 'ptrfiActualizado',
                                                   'archivo': archivo('ptrfi.docx')}, format='multipart')
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/documentos/', {'solicitud': self.solicitud.id, 'tipo': 'ptrfiActualizado',
                                                   'archivo': archivo('ptrfi.pdf')}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(self.client.get(f'/api/solicitudes/{self.solicitud.id}/').data['ptrfi_actualizado']['entregado'])
        contrato.full_clean()  # ya se puede elaborar

    def test_sin_cambio_de_superficie_no_se_pide(self):
        self.assertIsNotNone(self.client.get(f'/api/solicitudes/{self.solicitud.id}/').data['ptrfi_actualizado'])
        DiagnosticoTecnico.objects.get(solicitud=self.solicitud).superficies.filter(concepto='RFI_DOS').update(hectareas=6)
        self.assertIsNone(self.client.get(f'/api/solicitudes/{self.solicitud.id}/').data['ptrfi_actualizado'])
