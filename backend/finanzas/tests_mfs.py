"""Ministraciones de Manejo Forestal Sustentable (RO MFS 7.2 y 10.1.1 l-m)."""
from decimal import Decimal

from registro.apoyos import MADERABLE, calcular_apoyo_mfs
from registro.models import Solicitud
from seguimiento.models import Reporte
from seguimiento.tests import pdf

from .models import Ministracion
from .tests import BaseFinanzas


class MinistracionesMfsTests(BaseFinanzas):
    programa = 'manejo-forestal'

    def setUp(self):
        super().setUp()
        datos = {'superficiePredio': 120, 'estudiosTecnicos': [MADERABLE]}
        Solicitud.objects.filter(pk=self.solicitud.pk).update(
            datos_programa=datos, monto_aprobado=Decimal(str(calcular_apoyo_mfs(datos)['total'])))
        self.solicitud.refresh_from_db()
        clave = self.client.get(f'/api/ministraciones/esquemas/?solicitud={self.solicitud.id}').data[0]['clave']
        self.assertEqual(self.asignar(clave).status_code, 201)
        self.primera, self.segunda = Ministracion.objects.filter(solicitud=self.solicitud).order_by('numero')

    def pendientes(self, ministracion):
        return self.client.get(f'/api/ministraciones/{ministracion.id}/').data['pendientes']

    def test_nucleo_agrario_entrega_el_contrato_de_servicios_tecnicos_en_la_primera(self):
        self.subir(self.primera.id, 'SOLICITUD_CHEQUE')
        self.subir(self.primera.id, 'OFICIO_DELEGACION')
        self.assertIn('prestación de servicios técnicos', str(self.pendientes(self.primera)))
        self.subir(self.primera.id, 'CONTRATO_SERVICIOS')
        self.assertEqual(self.pendientes(self.primera), [])

    def test_un_particular_no_lo_necesita(self):
        Solicitud.objects.filter(pk=self.solicitud.pk).update(tipo_persona='Propietario')
        self.assertEqual(self.preparar(self.primera.id).status_code, 200)

    def test_la_segunda_usa_el_entregable_que_envio_la_persona(self):
        self.preparar(self.primera.id, ('SOLICITUD_CHEQUE', 'OFICIO_DELEGACION', 'CONTRATO_SERVICIOS'))
        self.assertEqual(self.pagar(self.primera.id).status_code, 200)
        self.subir(self.segunda.id, 'SOLICITUD_CHEQUE')
        self.subir(self.segunda.id, 'OFICIO_DELEGACION')
        self.assertIn('Entregable', str(self.pendientes(self.segunda)))
        Reporte.objects.create(solicitud=self.solicitud, tipo=Reporte.Tipo.ENTREGABLE, actividades='Bitácora del PMF',
                               archivo=pdf('bitacora.pdf'))
        self.assertEqual(self.pendientes(self.segunda), [])  # no hay que volver a subirlo
