"""HU-2.8-01 · La persona beneficiaria firma su contrato de adhesión con un botón desde su cuenta."""
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile

from aprobacion.models import CuentaBancaria, FirmaContrato, Formalizacion
from finanzas.tests import CLABE
from seguimiento.tests import BaseSeguimiento, pdf


class FirmaContratoTests(BaseSeguimiento):

    def enviar(self):
        self.client.credentials()  # el Comité envía sin token
        r = self.client.post(f'/api/expedientes/{self.solicitud.id}/enviar-contrato/', {
            'contrato': SimpleUploadedFile('contrato.pdf', b'%PDF contrato de prueba'),
            'numero': 'CA-PEG-2026-P001', 'folio_proyecto': self.solicitud.folio_proyecto,
        }, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)

    def firmar(self, acepto=True):
        return self.client.post('/api/firma-contrato/firmar/', {'acepto': acepto}, format='json')

    def test_la_persona_firma_y_la_instancia_ejecutora_lo_ve(self):
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').status_code, 204)  # aún no se envía
        token = self.client._credentials
        self.enviar()
        self.client.credentials(**token)

        mio = self.client.get('/api/firma-contrato/mio/').data
        self.assertEqual(mio['numero'], 'CA-PEG-2026-P001')
        self.assertTrue(mio['contrato'].endswith('.pdf'))
        self.assertIsNone(mio['firmado_el'])

        self.assertIn('aceptas', str(self.firmar(acepto=False).data))
        r = self.firmar()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(len(r.data['huella']), 64)
        self.assertIn('Ya firmaste', str(self.firmar().data))
        self.assertIn('CONTRATO_FIRMADO_BENEFICIARIO', self.eventos())

        # Instancia Ejecutora: lo ve en los soportes y formaliza sin volver a subir el PDF
        self.client.credentials()
        soportes = self.client.get(f'/api/formalizaciones/soportes/?solicitud={self.solicitud.id}').data
        self.assertIsNotNone(soportes['firma_contrato']['firmado_el'])
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=pdf())
        r = self.client.post('/api/formalizaciones/registrar/', {
            'solicitud': self.solicitud.id, 'firmado_el': self.hoy.isoformat(),
            'fecha_limite_obligaciones': (self.hoy + timedelta(days=300)).isoformat(),
        }, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        firma = FirmaContrato.objects.get(solicitud=self.solicitud)
        self.assertEqual(Formalizacion.objects.get(solicitud=self.solicitud).contrato_firmado.name, firma.contrato.name)

    def test_contrato_enviado_antes_de_la_firma_en_linea(self):
        self.solicitud.anotar('Contrato de adhesión CA-VIEJO-1 enviado a p@correo.mx. La persona ya forma parte.',
                              evento='CONTRATO_ENVIADO')
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').data['numero'], 'CA-VIEJO-1')
        self.assertEqual(self.firmar().status_code, 200)
