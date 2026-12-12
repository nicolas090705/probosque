"""HU-5.1-01 · Todos los documentos asociados a la persona beneficiaria."""
from aprobacion.models import CuentaBancaria
from finanzas.tests import CLABE
from registro.models import Documento
from seguimiento.models import Reporte, SoporteReporte, mes_de
from seguimiento.tests import BaseSeguimiento, pdf


class DocumentosDelExpedienteTests(BaseSeguimiento):
    def test_junta_los_archivos_de_todas_las_etapas_en_orden(self):
        Documento.objects.create(solicitud=self.solicitud, tipo='curp', archivo=pdf('curp.pdf'))
        self.formalizar()
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=pdf('edo.pdf'))
        reporte = Reporte.objects.create(solicitud=self.solicitud, periodo=mes_de(self.hoy), actividades='Recorridos', archivo=pdf())
        SoporteReporte.objects.create(reporte=reporte, archivo=pdf('foto.pdf'))

        r = self.client.get(f'/api/cierres/documentos/?solicitud={self.solicitud.id}')
        self.assertEqual(r.status_code, 200)
        self.assertEqual([d['etapa'] for d in r.data],
                         ['Solicitud', 'Contrato', 'Datos bancarios', 'Seguimiento', 'Seguimiento'])
        self.assertEqual(r.data[0]['tipo'], 'curp')
        self.assertTrue(r.data[0]['url'].startswith('http://testserver/media/'))
        self.assertIn('soporte 1', r.data[-1]['documento'])

    def test_persona_sin_tramite_avanzado(self):
        self.assertEqual(self.client.get(f'/api/cierres/documentos/?solicitud={self.solicitud.id}').data, [])
