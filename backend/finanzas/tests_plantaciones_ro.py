"""Reglas propias de Plantaciones Sustentables (RO PS 2026) y de su lista de 38 necesidades que no tienen los
demás programas. Cada prueba cita el numeral o la necesidad que revisa."""
from datetime import time, timedelta
from decimal import Decimal

from django.contrib.gis.geos import MultiPolygon, Polygon
from django.core import mail
from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone

from aprobacion.models import CuentaBancaria, Dictamen, Sustitucion, ZonaEspecial, siguiente_en_espera_ps
from cierre.models import Certificado, expediente_de
from registro.apoyos import plantas_ps
from registro.models import Solicitud
from seguimiento.models import ExistenciaPlanta, Reporte, ValePlanta
from seguimiento.tests import pdf

from .models import Ministracion, Sancion
from .tests import CLABE, BaseFinanzas
from .tests_plantaciones import BaseVisitaPlantaciones

CUADRO = [(-99.70, 19.30, 0.0025)]  # ~6.5 ha


class VisitaPorConceptoTests(BaseVisitaPlantaciones):
    """RO PS 7.2 conceptos II y III, y 9.4.3 · Lo que se mide en la visita de campo."""

    def mantenimiento(self):
        return self.en_dictamen(concepto='mantenimiento', superficie=2, plantacionMaderable='')

    def test_la_reposicion_sale_de_la_sobrevivencia(self):
        s = self.mantenimiento()
        self.assertIn('sobrevivencia', self.visita(s, 2, CUADRO).data)  # obligatoria en el concepto II
        r = self.visita(s, 2, CUADRO, sobrevivencia='80')
        self.assertEqual(r.data['resultado'], 'FACTIBLE', r.data)
        # 20% de planta muerta × 2,500 por ha × 2 ha
        self.assertEqual(Solicitud.objects.get(pk=s.pk).planta['maximo'], 1_000)
        datos = {'concepto': 'mantenimiento', 'superficie': 1}
        self.assertEqual(plantas_ps({**datos, 'sobrevivencia': 30})['maximo'], 1_250)  # nunca más del 50%
        self.assertEqual(plantas_ps({**datos, 'sobrevivencia': 100})['maximo'], 0)

    def test_menos_de_50_solo_con_acuerdo_del_comite(self):
        s = self.mantenimiento()
        r = self.visita(s, 2, CUADRO, sobrevivencia='49.9')
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE', r.data)
        self.assertIn('9.4.3', r.data['motivos'][0])
        r = self.visita(s, 2, CUADRO, sobrevivencia='49.9', acuerdo_sobrevivencia=pdf('acuerdo.pdf'))
        self.assertEqual(r.data['resultado'], 'FACTIBLE', r.data)

    def test_navidenas_en_comercializacion_o_con_siniestro(self):
        s = self.en_dictamen(concepto='navideno', superficie=1, plantacionMaderable='')
        lista = {'SELECCION': {'a': True, 'b': True, 'e': True, 'f': True, 'i': False}, 'PRIORIZACION': {'a': True, 'd': False}}
        r = self.visita(s, 1, CUADRO, lista)
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE', r.data)
        self.assertIn('comercialización', r.data['motivos'][0])

    def test_agenda_de_la_visita(self):
        """Necesidad 11: se programa, se avisa por correo y se puede cambiar hasta que se hace la visita."""
        s = self.mantenimiento()
        cita = {'solicitud': s.id, 'fecha': self.hoy.isoformat(), 'hora': '10:30', 'lugar': 'Palacio municipal', 'tecnico': 'Ing. Campo'}

        def programar(**cambios):
            return self.client.post('/api/diagnosticos/programar/', {**cita, **cambios}, format='json')
        self.assertIn('fecha', programar(fecha=(self.hoy - timedelta(days=1)).isoformat()).data)
        mail.outbox.clear()
        r = programar()
        self.assertEqual((r.status_code, r.data['correo_enviado']), (200, True), r.data)
        self.assertIn('Palacio municipal', mail.outbox[0].body)
        self.assertEqual(programar(hora='12:00').status_code, 200)
        self.assertEqual(self.client.get('/api/diagnosticos/visitas/').data[0]['hora'], str(time(12, 0)))
        self.visita(s, 2, CUADRO, sobrevivencia='80')
        self.assertIn('ya se hizo', str(programar().data))


class ViveroTests(BaseFinanzas):
    """Necesidades 37 y 38 · Inventario, plazo de recolección y especie prohibida."""
    programa = 'plantaciones'

    def setUp(self):
        super().setUp()
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 2, 'plantacionMaderable': 2}  # 2,200
        self.solicitud.save(update_fields=['datos_programa'])
        self.greggii = self.entrada('Pinus greggii', 1_500).data['id']

    def entrada(self, especie, cantidad):
        return self.client.post('/api/existencias-planta/', {'vivero': 'Metepec', 'especie': especie, 'cantidad': cantidad}, format='json')

    def vale(self, existencia, cantidad):
        return self.client.post('/api/vales-planta/', {'solicitud': self.solicitud.id, 'existencia': existencia,
                                                       'cantidad': cantidad}, format='multipart')

    def test_el_vale_aparta_planta_del_inventario(self):
        self.assertIn('solo tiene 1,500', str(self.vale(self.greggii, 1_501).data))
        r = self.vale(self.greggii, 1_000)
        self.assertEqual((r.status_code, r.data['especies'], r.data['vivero']), (201, 'Pinus greggii', 'Metepec'), r.data)
        self.assertEqual(self.client.get('/api/existencias-planta/').data[0]['disponible'], 500)
        self.assertEqual(self.entrada('Pinus greggii', -501).status_code, 400)  # ya está apartada
        self.assertEqual(self.entrada('pinus greggii', 100).data['cantidad'], 1_600)  # misma especie: se suma
        # Otra especie con otro vale vigente: sí se puede, dentro del tope de 2,200
        otra = self.entrada('Cupressus lusitanica', 5_000).data['id']
        self.assertIn('hasta 1,200', str(self.vale(otra, 1_201).data))
        self.assertEqual(self.vale(otra, 1_200).status_code, 201)

    def test_sin_inventario_no_hay_vale(self):
        r = self.client.post('/api/vales-planta/', {'solicitud': self.solicitud.id, 'vivero': 'X', 'especies': 'Y', 'cantidad': 5})
        self.assertIn('existencia', r.data)

    def test_el_vale_vencido_pierde_la_planta_y_regresa_al_vivero(self):
        vale = self.vale(self.greggii, 1_000).data['id']
        ValePlanta.objects.filter(pk=vale).update(emitido_el=timezone.localdate() - timedelta(days=31))
        self.assertEqual(ExistenciaPlanta.objects.get(pk=self.greggii).disponible, 1_500)
        self.assertIn('se pierden a los 30 días', str(self.vale(self.greggii, 1_201).data))

    def test_pinus_patula_no_va_en_area_natural_protegida(self):
        self.solicitud.poligono = MultiPolygon(Polygon.from_bbox((-99.70, 19.30, -99.69, 19.31)), srid=4326)
        self.solicitud.save(update_fields=['poligono'])
        patula = self.entrada('Pinus patula', 5_000).data['id']
        self.assertEqual(self.vale(patula, 10).status_code, 201)  # fuera de un ANP sí se puede
        ZonaEspecial.objects.create(nombre='ANP federal', tipo='ANP',
                                    geometria=MultiPolygon(Polygon.from_bbox((-99.8, 19.2, -99.6, 19.4)), srid=4326))
        self.assertIn('Pinus patula', str(self.vale(patula, 10).data))
        self.assertEqual(self.vale(self.greggii, 10).status_code, 201)


class SoloPlantaTests(BaseFinanzas):
    """RO PS 7.2 II · Sin disponibilidad presupuestal el Mantenimiento se apoya solo con planta."""
    programa = 'plantaciones'

    def test_el_mantenimiento_sin_presupuesto_llega_hasta_el_cierre(self):
        s = self.solicitud
        s.datos_programa = {'concepto': 'mantenimiento', 'superficie': 2}
        s.estado, s.monto_aprobado = Solicitud.Estado.JURIDICO_FAVORABLE, None
        s.save(update_fields=['datos_programa', 'estado', 'monto_aprobado'])
        with self.assertRaises(ValidationError):
            s.aprobar_por_comite('PS-2026-P009', Decimal('500'))
        s.aprobar_por_comite('PS-2026-P009', Decimal('0'))
        self.assertEqual(s.apoyo['total'], 0)  # así sale también en el contrato
        self.assertIn('no recibe recurso económico', str(self.asignar('70-30').data))
        punto = next(p for p in expediente_de(s) if 'Planta entregada' in p['documento'])
        self.assertFalse(punto['listo'])
        ValePlanta.objects.create(solicitud=s, vivero='V', especies='E', cantidad=100, entregado_el=self.hoy)
        puntos = expediente_de(s)
        self.assertTrue(next(p for p in puntos if 'Planta entregada' in p['documento'])['listo'])
        self.assertNotIn('Ministraciones pagadas', [p['documento'] for p in puntos])

    def test_el_concepto_i_no_se_aprueba_sin_recurso(self):
        s = self.solicitud
        s.datos_programa, s.estado, s.monto_aprobado = {'concepto': 'plantacion', 'superficie': 2}, 'JURIDICO_FAVORABLE', None
        with self.assertRaisesMessage(ValidationError, 'el monto debe ser'):
            s.aprobar_por_comite('PS-2026-P009', Decimal('0'))


class PagosYReintegrosTests(BaseFinanzas):
    programa = 'plantaciones'

    def setUp(self):
        super().setUp()
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 2}
        self.solicitud.monto_aprobado = Decimal('20000')
        self.solicitud.save(update_fields=['datos_programa', 'monto_aprobado'])

    def test_el_cheque_es_excepcional(self):
        """RO PS 7.1 y necesidad 34."""
        primera = self.asignar('70-30').data[0]['id']
        self.preparar(primera)
        r = self.pagar(primera, forma_pago='CHEQUE')
        self.assertEqual(set(r.data), {'justificacion_cheque', 'visto_bueno_cheque'}, r.data)
        r = self.pagar(primera, forma_pago='CHEQUE', justificacion_cheque='No hay banco en la localidad.',
                       visto_bueno_cheque=pdf('visto.pdf'))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Ministracion.objects.get(pk=primera).estado, 'PAGADA')

    def test_la_clabe_se_valida(self):
        """Necesidad 33."""
        s = Solicitud(convocatoria=self.solicitud.convocatoria, estado='BENEFICIARIO')
        cuenta = CuentaBancaria(titular='X', clabe='123456789012345678')
        s.pk = 10 ** 6
        cuenta.solicitud = s
        with self.assertRaisesMessage(ValidationError, 'dígito de control'):
            cuenta.clean()
        cuenta.clabe = CLABE
        cuenta.clean()

    def test_el_ajuste_lleva_justificacion(self):
        """RO PS 7.2, criterio general 10."""
        Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Listo.', archivo=pdf())
        datos = {'solicitud': self.solicitud.id, 'modalidad': 'CAMPO', 'obligacion': 'FINAL', 'fecha': self.hoy.isoformat(),
                 'resultado': 'CUMPLE', 'porcentaje_ejecutado': '85', 'planta_distribuida': 'true'}
        r = self.client.post('/api/inspecciones/', {**datos, 'formato': pdf('f.pdf')}, format='multipart')
        self.assertIn('justificación', str(r.data['observaciones']))
        r = self.client.post('/api/inspecciones/', {**datos, 'formato': pdf('f.pdf'), 'observaciones': 'Sequía.'}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)

    def test_reintegro_de_la_planta_no_establecida(self):
        """RO PS 8.1.9 c, inciso d: aunque no haya recibido dinero."""
        ValePlanta.objects.create(solicitud=self.solicitud, vivero='V', especies='E', cantidad=1_000, entregado_el=self.hoy)

        def pedir(plantas):
            return self.client.post('/api/reintegros/', {
                'solicitud': self.solicitud.id, 'causa': 'PLANTA_SIN_PLANTAR', 'motivo': 'Se quedó en el patio.',
                'plantas_no_establecidas': plantas, 'precio_planta': '8.50', 'banco': 'Banamex', 'clabe': CLABE,
                'titular': 'PROBOSQUE', 'soportes': [pdf('acta.pdf')]}, format='multipart')
        self.assertIn('1,000', str(pedir(1_001).data))
        r = pedir(400)
        self.assertEqual((r.status_code, r.data['importe']), (201, '3400.00'), r.data)

    def test_la_baja_por_no_firmar_espera_el_plazo(self):
        """RO PS 8.1.9 b, inciso d, y necesidad 14."""
        baja = Sancion(solicitud=self.solicitud, tipo='BAJA', causa='SIN_FIRMA', motivo='No firmó.', determinacion=pdf())
        self.solicitud.fecha_aprobacion_comite = self.hoy
        with self.assertRaisesMessage(ValidationError, 'Todavía está en plazo'):
            baja.clean()
        self.solicitud.fecha_aprobacion_comite = self.hoy - timedelta(days=30)
        baja.clean()

    def test_no_hay_certificado(self):
        with self.assertRaisesMessage(ValidationError, 'no prevén certificado'):
            Certificado(solicitud=self.solicitud).clean()


class PrelacionTests(BaseFinanzas):
    """Necesidad 31 y RO PS 10.2 · El lugar de una baja es de quien sigue en el orden de prelación."""
    programa = 'plantaciones'

    def en_espera(self, puntaje, superficie):
        s = Solicitud.objects.create(
            convocatoria=self.solicitud.convocatoria, tipo_persona='Propietario', nombres=f'Espera {puntaje} {superficie}',
            primer_apellido='X', telefono='7220000000', correo=f'e{puntaje}{superficie}@correo.mx', delegacion='Toluca',
            datos_programa={'concepto': 'plantacion', 'superficie': superficie})
        dictamen = Dictamen(solicitud=s, tipo='TECNICO', resultado='FAVORABLE', puntaje=puntaje)
        Dictamen.objects.bulk_create([dictamen])  # sin pasar por la lista: aquí solo importa el puntaje
        Solicitud.objects.filter(pk=s.pk).update(estado='JURIDICO_FAVORABLE')
        return Solicitud.objects.get(pk=s.pk)

    def test_entra_la_de_mayor_puntaje_que_alcanza(self):
        Solicitud.objects.filter(pk=self.solicitud.pk).update(estado='BAJA', monto_aprobado=30_000)
        sale = Solicitud.objects.get(pk=self.solicitud.pk)
        self.en_espera(90, 5)  # la mejor, pero pide $50,000 y solo se liberaron $30,000
        segunda, tercera = self.en_espera(70, 2), self.en_espera(50, 1)
        self.assertEqual(siguiente_en_espera_ps(sale.convocatoria, Decimal(30_000)), segunda)
        datos = {'tipo': 'LISTA_ESPERA', 'sale': sale, 'acuerdo': pdf('acuerdo.pdf')}
        with self.assertRaisesMessage(ValidationError, f'sigue {segunda.folio}'):
            Sustitucion(**datos, entra=tercera, monto=Decimal(10_000)).clean()
        Sustitucion(**datos, entra=segunda, monto=Decimal(20_000)).clean()


class DatosPsTests(TestCase):
    """datos_ps deja un expediente en cada etapa y --borrar quita solo los suyos."""

    def test_crea_por_etapa_no_repite_y_borra_solo_lo_suyo(self):
        from io import StringIO
        from django.core.management import call_command
        from aprobacion.management.commands.datos_ps import EXPEDIENTES
        call_command('escenario_plantaciones', stdout=StringIO())  # un expediente ajeno que debe quedarse
        ajeno = Solicitud.objects.get()
        call_command('datos_ps', stdout=StringIO())
        call_command('datos_ps', stdout=StringIO())
        self.assertEqual(Solicitud.objects.count(), 1 + len(EXPEDIENTES))
        call_command('datos_ps', borrar=True, stdout=StringIO())
        self.assertEqual(list(Solicitud.objects.all()), [ajeno])
        self.assertTrue(ajeno.ministraciones.exists())
