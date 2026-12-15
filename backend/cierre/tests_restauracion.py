# Pruebas del módulo 5 en Restauración Hidrológico-Forestal (RO RHF 2026):
#   HU-5.2-01 verificación final con superficie trabajada, porcentaje y ajuste (RO 7.2, 8.1.9 c num. 4, 10.1 n, t y u)
#   la segunda ministración se ajusta o se bloquea (RO 7.2 y 10.1 o), cierre concluido con ajuste (RO 8.2) y sin
#   certificado. Correr con: docker compose exec backend python manage.py test cierre
import json
from datetime import timedelta
from decimal import Decimal
from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.test import override_settings

from aprobacion.comite import sesion_de_prueba
from aprobacion.models import Contrato, CuentaBancaria, Formalizacion
from aprobacion.tests_restauracion import CLABE, MEDIA_PRUEBAS, BaseRestauracion, archivo
from finanzas.models import Ministracion
from registro.models import Documento, Solicitud
from registro.plazos import sumar_dias_habiles, ultimo_dia_habil
from seguimiento.models import Reporte

from .models import COMPROMISO_PLANTA_RHF, Cierre, compromisos_rhf


@override_settings(MEDIA_ROOT=MEDIA_PRUEBAS)
class VerificacionFinalRestauracionTests(BaseRestauracion):
    """Apoyo de $20,000 en 6 ha (4 de Bosques de agua y 2 de Preservación): 70% = $14,000 y 30% = $6,000."""

    def setUp(self):
        super().setUp()
        self.llevar_a_factible()
        r = self.client.post('/api/listados/aprobar/', {
            'convocatoria': self.convocatoria.id, 'techo': '100000', 'comprometido': '20000.00', 'disponible': '80000.00',
            'filas': [], 'aprobadas': [{'solicitud': self.solicitud.id, 'folio_proyecto': 'RHF-P', 'monto': '20000.00'}],
            'sesion': sesion_de_prueba('restauracion'),
        }, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.solicitud.refresh_from_db()
        Documento.objects.create(solicitud=self.solicitud, tipo='curp', archivo=archivo('curp.pdf'))
        Contrato.objects.create(solicitud=self.solicitud, superficie=6, fundamento='RO RHF')
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=archivo('ec.pdf'))
        Formalizacion.objects.create(solicitud=self.solicitud, firmado_el=self.hoy - timedelta(days=60),
                                     contrato_firmado=archivo('c.pdf'), fecha_limite_obligaciones=self.hoy + timedelta(days=60))
        r = self.client.post('/api/ministraciones/asignar/', {'solicitud': self.solicitud.id, 'esquema': '70-30'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        # La primera ministración ya se pagó (HU-4.1-03); se marca directo para no repetir todo el flujo de pago
        self.pagar(1)

    def pagar(self, numero):
        m = Ministracion.objects.get(solicitud=self.solicitud, numero=numero)
        Ministracion.objects.filter(pk=m.pk).update(
            estado='PAGADA', importe=m.monto, forma_pago='TRANSFERENCIA', referencia=f'R-{numero}',
            turnada_el=self.hoy, pagada_el=self.hoy)

    def segunda(self):
        return Ministracion.objects.filter(solicitud=self.solicitud, numero=2).first()

    def avisar_termino(self):
        """HU-3.1-01: la persona beneficiaria avisa que terminó (RO RHF 10.1 t)."""
        Reporte.objects.create(solicitud=self.solicitud, tipo=Reporte.Tipo.FINAL, actividades='Terminé las obras.',
                               archivo=archivo('final.pdf'))

    def guia(self):
        return self.client.get(f'/api/verificaciones-finales/guia/?solicitud={self.solicitud.id}').data

    def firmar(self, hectareas, resultado='CUMPLE', no_cumplidos=0, compromisos=None, **extra):
        textos = compromisos if compromisos is not None else self.guia()['compromisos']
        lista = [{'texto': t, 'cumplido': i >= no_cumplidos} for i, t in enumerate(textos)]
        datos = {'solicitud': self.solicitud.id, 'fecha': (self.hoy - timedelta(days=1)).isoformat(),
                 'compromisos': json.dumps(lista), 'resultado': resultado,
                 'firmante': 'Ing. Laura Pérez', 'cargo': 'Personal técnico de la Delegación', **extra}
        if hectareas is not None:
            datos['superficie_trabajada'] = str(hectareas)
        return self.client.post('/api/verificaciones-finales/firmar/', datos, format='multipart')

    def eventos(self):
        return [h.get('evento') for h in self.historial()]

    def historial(self):
        self.solicitud.refresh_from_db()
        return self.solicitud.historial

    # ---------- Antes de la visita ----------

    def test_sin_aviso_de_termino_se_espera_a_la_fecha_limite(self):
        with patch('cierre.models.fecha_limite_actividades', return_value=self.hoy + timedelta(days=30)):
            self.assertIn('término de sus actividades', self.guia()['motivo'])
            r = self.firmar(6, compromisos=compromisos_rhf(self.solicitud))
        self.assertEqual(r.status_code, 400)
        self.assertIn('término de sus actividades', str(r.data))

    def test_vencida_la_fecha_limite_se_verifica_aunque_no_haya_aviso(self):
        # RO RHF 10.1 n: la Delegación verifica todos los predios; no se queda atorado esperando el aviso
        with patch('cierre.models.fecha_limite_actividades', return_value=self.hoy - timedelta(days=1)):
            self.assertEqual(self.guia()['motivo'], '')
            r = self.firmar(0, resultado='NO_CUMPLE', observaciones='No se encontraron trabajos en el predio.')
        self.assertEqual(r.status_code, 200, r.data)
        notas = [h['nota'] for h in self.historial() if h.get('evento') == 'VERIFICACION_FINAL']
        self.assertIn('no dio aviso de término', notas[-1])
        self.assertIn('procede el reintegro', ' '.join(self.segunda().revisar_turno()))

    def test_guia_trae_compromisos_superficie_y_plazos_de_la_ro(self):
        self.avisar_termino()
        guia = self.guia()
        self.assertEqual(guia['motivo'], '')
        self.assertEqual(guia['superficie_asignada'], 6.0)
        self.assertEqual(guia['primera_ministracion'], 14000.0)
        # Bosques de agua y Preservación llevan planta: alternas y densidad sí; sin vale entregado no se pregunta la planta
        self.assertEqual(len(guia['compromisos']), 4)
        self.assertNotIn(COMPROMISO_PLANTA_RHF, guia['compromisos'])
        # RO 10.1 t: último día hábil de septiembre (sin modalidad uno) y 10 días hábiles para entregar el formato
        limite = ultimo_dia_habil(self.convocatoria.ejercicio, 9)
        self.assertEqual(guia['fecha_limite_actividades'], limite)
        self.assertEqual(guia['fecha_limite_verificacion'], sumar_dias_habiles(limite, 10))

    # ---------- Firma de la verificación ----------

    def test_pide_la_superficie_trabajada_y_todos_los_compromisos(self):
        self.avisar_termino()
        self.assertIn('superficie_trabajada', self.firmar(None).data)
        self.assertIn('superficie asignada (6 ha)', str(self.firmar('6.5').data))  # RO 8.1.8 j
        r = self.firmar(6, compromisos=self.guia()['compromisos'][1:])
        self.assertEqual(r.status_code, 400)
        self.assertIn('Falta revisar', str(r.data))

    def test_cien_por_ciento_paga_completa_la_segunda(self):
        self.avisar_termino()
        self.assertIn('verificación final', ' '.join(self.segunda().revisar_turno()))  # sin visita no se turna
        r = self.firmar(6)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['porcentaje'], r.data['con_ajuste']), ('100.00', False))
        self.assertTrue(r.data['sello_valido'])
        self.assertEqual(Decimal(r.data['segunda_ministracion']), Decimal('6000.00'))
        self.assertEqual(self.segunda().monto, Decimal('6000.00'))
        self.assertNotIn('verificación', ' '.join(self.segunda().revisar_turno()))

    def test_ajuste_paga_la_parte_proporcional(self):
        self.avisar_termino()
        r = self.firmar('5.10')  # 85% de 6 ha
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data['con_ajuste'])
        self.assertIn('ajuste (85%', r.data['resultado_texto'])
        self.assertEqual(Decimal(r.data['monto_final']), Decimal('17000.00'))  # $20,000 × 85%
        self.assertEqual(self.segunda().monto, Decimal('3000.00'))  # $17,000 − $14,000 de la primera
        self.assertIn('MINISTRACION_AJUSTADA', self.eventos())

    def test_con_setenta_por_ciento_el_apoyo_termina_con_la_primera(self):
        self.avisar_termino()
        r = self.firmar('4.20')  # 70% de 6 ha: $14,000, lo mismo que ya se pagó
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(self.segunda())
        self.assertEqual(Ministracion.objects.get(solicitud=self.solicitud, numero=1).de_total, 1)

    def test_menos_de_setenta_es_incumplimiento_y_bloquea_la_segunda(self):
        self.avisar_termino()
        r = self.firmar(4)  # 66.67%
        self.assertEqual(r.status_code, 400)
        self.assertIn('menos del 70%', str(r.data))
        r = self.firmar(4, resultado='NO_CUMPLE', observaciones='Faltó reforestar 2 ha.')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(r.data['monto_final'])
        self.assertEqual(Decimal(r.data['segunda_ministracion']), 0)
        self.assertIn('procede el reintegro', ' '.join(self.segunda().revisar_turno()))
        # Si termina dentro del plazo, una nueva visita reemplaza a la que no cumplió
        self.assertEqual(self.firmar(6).status_code, 200)

    def test_un_compromiso_sin_cumplir_no_cumple_aunque_haya_superficie(self):
        self.avisar_termino()
        self.assertIn('sin cumplir', str(self.firmar(6, no_cumplidos=1).data))
        r = self.firmar(6, resultado='NO_CUMPLE', no_cumplidos=1, observaciones='Fuera del polígono.')
        self.assertEqual(r.status_code, 200, r.data)

    # ---------- Cierre (HU-5.1-01) ----------

    def test_cierra_concluido_con_ajuste_y_sin_certificado(self):
        self.avisar_termino()
        self.assertEqual(self.firmar('5.10').status_code, 200)
        self.pagar(2)
        r = self.client.post('/api/cierres/cerrar/', {'solicitud': self.solicitud.id, 'resultado': 'CONCLUIDO'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)  # RO 8.2: concluido "o en su caso el ajuste respectivo"
        r = self.client.post('/api/certificados/generar/', {'solicitud': self.solicitud.id}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('no prevén certificado', str(r.data))

    def test_escenario_completo_con_ajuste_termina_cerrado_y_en_el_padron(self):
        salida = StringIO()
        call_command('escenario_completo', porcentaje=85, stdout=salida)
        self.assertIn('terminado: sí', salida.getvalue(), salida.getvalue())
        s = Solicitud.objects.get(correo__startswith='escenario-restauracion')
        pagado = sum(m.importe for m in s.ministraciones.filter(estado='PAGADA'))
        self.assertEqual(pagado, s.verificacion_final.monto_final)
        self.assertEqual(pagado, (s.monto_aprobado * Decimal('0.85')).quantize(Decimal('0.01')))
        cierre = Cierre.objects.get(solicitud=s)
        self.assertEqual(cierre.resultado, 'CONCLUIDO')
        self.assertIsNotNone(cierre.padron_enviado_el)
