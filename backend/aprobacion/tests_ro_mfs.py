"""Ajustes a la RO de Manejo Forestal: plazo de firma, cuenta mancomunada, entregable e inelegibles."""
from datetime import timedelta

from django.core.exceptions import ValidationError
from rest_framework.test import APITestCase

from aprobacion.models import CuentaBancaria, Formalizacion
from finanzas.tests import CLABE
from registro.models import Convocatoria, Programa, Solicitud
from registro.plazos import sumar_dias_habiles
from seguimiento.models import Reporte
from seguimiento.tests import BaseSeguimiento, pdf


class MfsBase(BaseSeguimiento):
    programa = 'manejo-forestal'


class PlazoDeFirmaTests(MfsBase):
    def test_firmar_despues_de_10_dias_habiles_pide_causa(self):
        aprobada = self.hoy - timedelta(days=40)
        Solicitud.objects.filter(pk=self.solicitud.pk).update(fecha_aprobacion_comite=aprobada)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.fecha_limite_firma, sumar_dias_habiles(aprobada, 10))
        self.solicitud.anotar('Contrato enviado', evento='CONTRATO_ENVIADO')
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='X', estado_cuenta=pdf(),
                                      contrato_mancomunado=pdf())
        f = Formalizacion(solicitud=self.solicitud, firmado_el=self.hoy, contrato_firmado=pdf(),
                          fecha_limite_obligaciones=self.hoy + timedelta(days=200))
        with self.assertRaisesMessage(ValidationError, 'causa justificada'):
            f.full_clean()
        f.causa_firma_tardia = 'La asamblea se pospuso por contingencia.'
        f.full_clean()


class CuentaMancomunadaTests(MfsBase):
    def test_nucleo_agrario_de_mfs_entrega_contrato_mancomunado(self):
        cuenta = CuentaBancaria(solicitud=self.solicitud, clabe=CLABE, titular='Ejido', estado_cuenta=pdf())
        with self.assertRaisesMessage(ValidationError, 'mancomunada'):
            cuenta.full_clean()
        cuenta.contrato_mancomunado = pdf('mancomunada.pdf')
        cuenta.full_clean()
        Solicitud.objects.filter(pk=self.solicitud.pk).update(tipo_persona='Propietario')
        cuenta.solicitud.refresh_from_db()
        cuenta.contrato_mancomunado = ''
        cuenta.full_clean()  # un particular no la necesita


class EntregableMfsTests(MfsBase):
    def enviar(self, tipo):
        datos = {'tipo': tipo, 'actividades': 'Bitácora del PMF.', 'archivo': pdf('bitacora.pdf'), 'periodo': '2026-01'}
        return self.client.post('/api/reportes/mios/', datos, format='multipart')

    def test_mfs_entrega_el_entregable_en_vez_de_reportes_mensuales(self):
        self.formalizar()
        self.entrar_como_beneficiario()
        self.assertEqual(self.client.get('/api/reportes/mios/').data['tipos'], ['ENTREGABLE', 'FINAL'])
        self.assertIn('no recibe', str(self.enviar('PERIODICO').data))
        self.assertIn('entregable', str(self.enviar('FINAL').data))  # sin entregable no hay informe final
        self.assertEqual(self.enviar('ENTREGABLE').status_code, 200)
        self.assertIn('Ya enviaste', str(self.enviar('ENTREGABLE').data))
        self.assertEqual(self.enviar('FINAL').status_code, 200)  # con el entregable ya se recibe el final
        from cierre.models import expediente_de
        punto = next(p for p in expediente_de(self.solicitud) if 'Entregable' in p['documento'])
        self.assertTrue(punto['listo'])


class InelegiblesMfsTests(APITestCase):
    def setUp(self):
        from django.utils import timezone
        hoy = timezone.localdate()
        programa = Programa.objects.get(clave='manejo-forestal')
        self.anterior = Convocatoria.objects.create(programa=programa, texto='2025', fecha_apertura=hoy - timedelta(days=400),
                                                    fecha_clausura=hoy - timedelta(days=300))
        self.actual = Convocatoria.objects.create(programa=programa, texto='2026', fecha_apertura=hoy - timedelta(days=5),
                                                  fecha_clausura=hoy + timedelta(days=30))
        self.persona = {'tipo_persona': 'Núcleo Agrario', 'nombres': 'Ejido', 'primer_apellido': 'Repetido',
                        'telefono': '7221234567', 'correo': 'repetido@correo.mx', 'delegacion': 'Toluca'}

    def registrar(self, datos):
        base = {'superficiePredio': 120, 'apoyoConafor': 'No', 'predioPublico': 'No'}
        return self.client.post('/api/solicitudes/', {**self.persona, 'convocatoria': self.actual.id,
                                                      'datos_programa': {**base, **datos}}, format='json')

    def test_conafor_y_misma_modalidad_no_son_elegibles(self):
        self.assertIn('CONAFOR', str(self.registrar({'estudiosTecnicos': ['Maderable'], 'apoyoConafor': 'Sí'}).data))
        vieja = Solicitud.objects.create(convocatoria=self.anterior, datos_programa={'estudiosTecnicos': ['Maderable']},
                                         **self.persona)
        Solicitud.objects.filter(pk=vieja.pk).update(estado='BENEFICIARIO')
        self.assertIn('misma modalidad', str(self.registrar({'estudiosTecnicos': ['Maderable']}).data))
        # Otra modalidad sí se puede pedir
        self.assertEqual(self.registrar({'estudiosTecnicos': ['No Maderable']}).status_code, 201)
