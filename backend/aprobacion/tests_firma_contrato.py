"""HU-2.8-01 · La persona beneficiaria firma su contrato de adhesión con un botón desde su cuenta."""
import json
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from aprobacion.models import Contrato, CuentaBancaria, FirmaContrato, Formalizacion
from finanzas.tests import CLABE
from seguimiento.tests import BaseSeguimiento, pdf


class FirmaContratoTests(BaseSeguimiento):

    def enviar(self):
        # HU-2.7-01: el contrato solo se envía si la Unidad Jurídica ya lo generó y validó
        Contrato.objects.get_or_create(solicitud=self.solicitud, defaults={
            'superficie': 10, 'fundamento': 'RO vigentes', 'validado_el': timezone.localdate()})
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
        self.assertIsNotNone(mio['firmado_comite_el'])  # se generó ya firmado por el Comité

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

    def test_al_firmar_se_guarda_el_pdf_con_su_firma_electronica(self):
        self.entrar_como_beneficiario()
        token = self.client._credentials
        self.client.credentials()
        Contrato.objects.get_or_create(solicitud=self.solicitud, defaults={
            'superficie': 10, 'fundamento': 'RO vigentes', 'validado_el': timezone.localdate()})
        modelo = {'titulo': 'Contrato de adhesión', 'firmas': ['Persona beneficiaria']}
        r = self.client.post(f'/api/expedientes/{self.solicitud.id}/enviar-contrato/', {
            'contrato': SimpleUploadedFile('contrato.pdf', b'%PDF contrato'), 'numero': 'CA-PEG-2026-P002',
            'folio_proyecto': self.solicitud.folio_proyecto, 'modelo': json.dumps(modelo),
        }, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        self.client.credentials(**token)
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').data['modelo'], modelo)  # para regenerarlo

        subir = lambda: self.client.post('/api/firma-contrato/pdf/', {
            'archivo': SimpleUploadedFile('firmado.pdf', b'%PDF firmado por la persona')}, format='multipart')
        self.assertIn('Primero firma', str(subir().data))
        self.firmar()
        r = subir()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn('/contratos/firmados/', r.data['contrato_firmado'])

        # La formalización usa el contrato con su firma electrónica, y aparece en el expediente
        self.client.credentials()
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=pdf())
        self.client.post('/api/formalizaciones/registrar/', {
            'solicitud': self.solicitud.id, 'firmado_el': self.hoy.isoformat(),
            'fecha_limite_obligaciones': (self.hoy + timedelta(days=300)).isoformat(),
        }, format='multipart')
        firma = FirmaContrato.objects.get(solicitud=self.solicitud)
        self.assertEqual(Formalizacion.objects.get(solicitud=self.solicitud).contrato_firmado.name,
                         firma.contrato_firmado.name)
        documentos = self.client.get(f'/api/cierres/documentos/?solicitud={self.solicitud.id}').data
        self.assertIn('(firmado en línea)', str(documentos))

    def test_contrato_enviado_antes_de_la_firma_en_linea(self):
        self.solicitud.anotar('Contrato de adhesión CA-VIEJO-1 enviado a p@correo.mx. La persona ya forma parte.',
                              evento='CONTRATO_ENVIADO')
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').data['numero'], 'CA-VIEJO-1')
        self.assertEqual(self.firmar().status_code, 200)


class SegundaPersonaFirmaTests(BaseSeguimiento):
    def test_la_segunda_persona_firma_con_su_propio_boton(self):
        self.solicitud.datos_programa = {'segundaPersonaNombres': 'Juana Pérez López'}
        self.solicitud.save(update_fields=['datos_programa'])
        self.solicitud.anotar('Contrato de adhesión CA-X-1 enviado a p@correo.mx.', evento='CONTRATO_ENVIADO')
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').data['segunda_persona'], 'Juana Pérez López')

        firmar = lambda como: self.client.post('/api/firma-contrato/firmar/', {'acepto': True, 'como': como}, format='json')
        r = firmar('SEGUNDA')  # puede firmar antes que la titular
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNotNone(r.data['firmado_segunda_el'])
        self.assertIsNone(r.data['firmado_el'])
        self.assertIn('segunda persona beneficiaria ya firmó', str(firmar('SEGUNDA').data))
        r = firmar('TITULAR')
        self.assertNotEqual(r.data['huella'], r.data['huella_segunda'])
        self.assertIn('CONTRATO_FIRMADO_SEGUNDA', self.eventos())

    def test_sin_segunda_persona_no_hay_segunda_firma(self):
        self.solicitud.anotar('Contrato de adhesión CA-X-2 enviado a p@correo.mx.', evento='CONTRATO_ENVIADO')
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/firma-contrato/mio/').data['segunda_persona'], '')
        r = self.client.post('/api/firma-contrato/firmar/', {'acepto': True, 'como': 'SEGUNDA'}, format='json')
        self.assertIn('no tiene segunda persona', str(r.data))

    def test_nucleo_agrario_usa_al_integrante_del_comisariado(self):
        self.solicitud.datos_programa = {'segundaPersonaCargo': 'Tesorero(a)', 'tesoreroNombres': 'Pedro',
                                         'tesoreroPrimerApellido': 'Ruiz', 'tesoreroSegundoApellido': ''}
        self.assertEqual(self.solicitud.segunda_persona, 'Pedro Ruiz · Tesorero(a)')
