# HU-2.5-01 · Sesión del Comité que aprueba el listado definitivo (RO 9.4 de cada programa).
# Correr con: docker compose exec backend python manage.py test aprobacion.tests_comite
from datetime import date

from django.core.exceptions import ValidationError
from django.test import SimpleTestCase
from django.utils import timezone

from .comite import COMITES, comite_de, revisar_sesion, sesion_de_prueba
from . import tests as pruebas_aprobacion  # el módulo, no la clase: así el runner no repite sus pruebas

HOY = date(2026, 12, 15)  # martes


class ReglasDeLaSesionTests(SimpleTestCase):
    """revisar_sesion(): quórum, presencias obligatorias y anticipación de la convocatoria (RO 9.4.2)."""

    def sesion(self, programa='manejo-forestal', quitar=(), **cambios):
        s = sesion_de_prueba(programa, HOY)
        s['asistentes'] = [a for a in s['asistentes'] if a['clave'] not in quitar]
        return {**s, **cambios}

    def error(self, programa='manejo-forestal', **kwargs):
        with self.assertRaises(ValidationError) as caso:
            revisar_sesion(programa, self.sesion(programa, **kwargs), hoy=HOY)
        return caso.exception.message_dict

    def test_los_seis_programas_tienen_comite(self):
        self.assertEqual(set(COMITES), {'manejo-forestal', 'restauracion', 'plantaciones', 'capturando-carbono',
                                        'guardabosques', 'servicios-ambientales'})
        for programa in COMITES:
            limpia = revisar_sesion(programa, self.sesion(programa), hoy=HOY)
            self.assertEqual(limpia['quorum']['presentes'], limpia['quorum']['base'])

    def test_quorum_es_la_mitad_mas_uno_sin_contar_invitados(self):
        mfs = comite_de('manejo-forestal')  # Presidencia + Secretaría Técnica + 7 vocales = 9 → 5
        self.assertEqual((mfs['base_quorum'], mfs['quorum']), (9, 5))
        # Faltan 5 de los 7 vocales: quedan 4 de 9
        errores = self.error(quitar=['VOCAL_1', 'VOCAL_2', 'VOCAL_3', 'VOCAL_4', 'VOCAL_5'])
        self.assertIn('asistieron 4 de 9', errores['quorum'][0])
        # Con 5 de 9 sí hay quórum
        revisar_sesion('manejo-forestal', self.sesion(quitar=['VOCAL_1', 'VOCAL_2', 'VOCAL_3', 'VOCAL_4']), hoy=HOY)

    def test_sin_contraloria_no_es_valida_aunque_haya_mayoria(self):
        self.assertIn('Órgano Interno de Control', self.error(quitar=['OIC'])['quorum'][0])
        self.assertIn('Presidencia', self.error('restauracion', quitar=['PRESIDENCIA'])['quorum'][0])

    def test_guardabosques_basta_presidencia_o_secretaria(self):
        revisar_sesion('guardabosques', self.sesion('guardabosques', quitar=['SECRETARIA']), hoy=HOY)
        errores = self.error('guardabosques', quitar=['SECRETARIA', 'PRESIDENCIA'])
        self.assertIn('Presidencia o Secretaría Técnica', errores['quorum'][0])

    def test_anticipacion_de_la_convocatoria(self):
        # Ordinaria: 3 días hábiles. Convocada el viernes 11 → la sesión puede ser desde el miércoles 16
        errores = self.error(convocada_el='2026-12-11')
        self.assertIn('3 días hábiles', errores['convocada_el'][0])
        revisar_sesion('manejo-forestal', self.sesion(convocada_el='2026-12-10'), hoy=HOY)
        # Extraordinaria: 24 horas
        revisar_sesion('manejo-forestal', self.sesion(tipo='EXTRAORDINARIA', convocada_el='2026-12-14'), hoy=HOY)
        self.assertIn('24 horas', self.error(tipo='EXTRAORDINARIA', convocada_el='2026-12-15')['convocada_el'][0])
        # Guardabosques: 5 días hábiles
        self.assertIn('5 días hábiles', self.error('guardabosques', convocada_el='2026-12-10')['convocada_el'][0])

    def votar(self, votos):
        s = self.sesion('plantaciones')
        for a in s['asistentes']:
            a['voto'] = votos.get(a['clave'], 'ABSTENCION')
        return revisar_sesion('plantaciones', s, hoy=HOY)

    def test_se_aprueba_por_mayoria_y_el_empate_lo_decide_la_presidencia(self):
        limpia = self.votar({'PRESIDENCIA': 'EN_CONTRA', 'SECRETARIA': 'A_FAVOR', 'VOCAL_1': 'A_FAVOR'})
        self.assertEqual((limpia['votacion']['A_FAVOR'], limpia['votacion']['EN_CONTRA']), (2, 1))
        self.assertFalse(limpia['votacion']['voto_de_calidad'])
        # 1 a 1: cuenta el voto de calidad de la Presidencia (RO PS 9.4.1)
        self.assertTrue(self.votar({'PRESIDENCIA': 'A_FAVOR', 'SECRETARIA': 'EN_CONTRA'})['votacion']['voto_de_calidad'])
        for votos in ({'PRESIDENCIA': 'EN_CONTRA', 'SECRETARIA': 'A_FAVOR'}, {'SECRETARIA': 'EN_CONTRA'}, {}):
            with self.assertRaisesMessage(ValidationError, 'El listado no se aprobó'):
                self.votar(votos)

    def test_todos_votan_menos_las_personas_invitadas(self):
        s = self.sesion('plantaciones')
        s['asistentes'][0]['voto'] = ''
        with self.assertRaisesMessage(ValidationError, 'Falta el voto de: Presidencia'):
            revisar_sesion('plantaciones', s, hoy=HOY)
        limpia = revisar_sesion('plantaciones', self.sesion('plantaciones'), hoy=HOY)
        self.assertLessEqual({a['voto'] for a in limpia['asistentes'] if a['calidad'] != 'VOZ_Y_VOTO'}, {''})

    def test_datos_obligatorios_y_fecha_ya_celebrada(self):
        errores = self.error(numero='', lugar='', hora='', fecha='2026-12-16')
        self.assertLessEqual({'numero', 'lugar', 'hora', 'fecha'}, set(errores))
        sin_nombre = self.sesion()
        sin_nombre['asistentes'][0]['nombre'] = ''
        with self.assertRaisesMessage(ValidationError, 'Escribe el nombre de quien asistió por: Presidencia'):
            revisar_sesion('manejo-forestal', sin_nombre, hoy=HOY)
        ajeno = self.sesion()
        ajeno['asistentes'].append({'clave': 'VOCAL_99', 'nombre': 'X'})
        with self.assertRaisesMessage(ValidationError, 'no es integrante'):
            revisar_sesion('manejo-forestal', ajeno, hoy=HOY)


class ListadoConSesionTests(pruebas_aprobacion.FlujoAprobacionTests):
    """La API no aprueba el listado sin una sesión válida y guarda la sesión para el acta."""

    def test_sin_quorum_no_se_aprueba_y_la_solicitud_no_cambia(self):
        self.client.post(self.url('aceptar'))
        self.dictaminar('FAVORABLE')
        sesion = sesion_de_prueba(self.convocatoria.programa.clave)
        sesion['asistentes'] = sesion['asistentes'][:2]
        r = self.client.post('/api/listados/aprobar/', {
            'convocatoria': self.convocatoria.id, 'techo': '100000.00', 'comprometido': '25550.00',
            'disponible': '74450.00', 'filas': [],
            'aprobadas': [{'solicitud': self.solicitud.id, 'folio_proyecto': 'P', 'monto': '25550.00'}],
            'sesion': sesion,
        }, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('No hubo quórum', str(r.data['sesion']))
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.estado, 'JURIDICO_FAVORABLE')

    def test_guarda_la_sesion_y_reabrir_la_borra(self):
        r = self.llevar_a_beneficiario()
        sesion = r.data['listado']['sesion']
        self.assertEqual(sesion['organo'], COMITES[self.convocatoria.programa.clave]['organo'])
        self.assertEqual(sesion['fecha'], timezone.localdate().isoformat())
        self.assertGreaterEqual(sesion['quorum']['presentes'], sesion['quorum']['requerido'])
        r = self.client.post('/api/listados/reabrir/', {'convocatoria': self.convocatoria.id}, format='json')
        self.assertEqual(r.data['listado']['sesion'], {})

    def firmar(self, *claves):
        return self.client.post('/api/listados/firmar-acta/',
                                {'convocatoria': self.convocatoria.id, 'claves': claves}, format='json')

    def test_firman_el_acta_quienes_asistieron(self):
        self.assertEqual(self.firmar('PRESIDENCIA').status_code, 400)  # todavía no hay sesión
        asistentes = self.llevar_a_beneficiario().data['listado']['sesion']['asistentes']
        self.assertEqual([a['clave'] for a in asistentes if a.get('firmada_el')], ['SECRETARIA'])  # levanta el acta
        r = self.firmar('PRESIDENCIA', 'VOCAL_1')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(sum(1 for a in r.data['sesion']['asistentes'] if a.get('firmada_el')), 3)
        self.assertIn('ya firmaron', str(self.firmar('PRESIDENCIA').data))
        self.assertIn('quien asistió', str(self.firmar('VOCAL_99').data))

    def test_la_pantalla_pide_la_integracion_del_comite(self):
        r = self.client.get('/api/listados/comite/?programa=restauracion')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['quorum'], 4)  # Presidencia, Secretaría y 5 vocales = 7 → 4
        self.assertEqual(self.client.get('/api/listados/comite/?programa=otro').status_code, 400)


# Que el runner no vuelva a correr aquí las pruebas heredadas de FlujoAprobacionTests
for _nombre in [n for n in dir(pruebas_aprobacion.FlujoAprobacionTests) if n.startswith('test_')]:
    setattr(ListadoConSesionTests, _nombre, None)
del _nombre
