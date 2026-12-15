"""N9 (suspensión y baja, RO MFS 8.1.9) y N21 (sustitución, RO MFS 10.2)."""
from decimal import Decimal

from aprobacion.models import Listado
from registro.models import Solicitud
from seguimiento.tests import pdf

from .models import Ministracion, Sancion
from .tests import BaseFinanzas

DATOS_REGISTRO = {'tipo_persona': 'Núcleo Agrario', 'nombres': 'Ejido', 'primer_apellido': 'Prueba',
                  'telefono': '7221234567', 'correo': 'p@correo.mx', 'delegacion': 'Toluca'}


class SancionesTests(BaseFinanzas):

    def sancionar(self, tipo, causa='INCUMPLIMIENTO', **extra):
        datos = {'solicitud': self.solicitud.id, 'tipo': tipo, 'causa': causa, 'motivo': 'No entregó el entregable.',
                 'determinacion': pdf('acuerdo.pdf'), 'fecha': self.hoy.isoformat(), **extra}
        return self.client.post('/api/sanciones/', datos, format='multipart')

    def registrar_otra(self):
        return self.client.post('/api/solicitudes/', {**DATOS_REGISTRO, 'convocatoria': self.solicitud.convocatoria_id},
                                format='json')

    def test_la_suspension_detiene_los_pagos_hasta_levantarla(self):
        self.asignar('PEG-4')
        primera = Ministracion.objects.get(solicitud=self.solicitud, numero=1)
        self.reportes_bloque_peg(1, 4)
        self.evaluar_peg()  # cada pago de Guardabosques pide también su evaluación
        self.assertIn('hasta', str(self.sancionar('SUSPENSION').data))  # sin plazo para subsanar
        r = self.sancionar('SUSPENSION', hasta=(self.hoy.replace(year=self.hoy.year + 1)).isoformat())
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIn('suspendido', str(self.preparar(primera.id).data))
        self.assertEqual(self.client.post(f'/api/sanciones/{r.data["id"]}/levantar/', {'nota': 'Ya entregó.'}).status_code, 200)
        self.assertEqual(self.client.post(f'/api/ministraciones/{primera.id}/turnar/').status_code, 200)
        self.assertIn('APOYO_SUSPENDIDO', self.eventos())

    def test_la_baja_por_incumplimiento_bloquea_pagos_y_nuevas_solicitudes(self):
        r = self.sancionar('BAJA')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data['bloquea'])
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.estado, 'BAJA')
        self.assertIn('Incumplidas', str(self.registrar_otra().data))
        # Comprueba que cumplió: sale del listado y ya puede volver a postularse; su solicitud sigue en baja
        self.client.post(f'/api/sanciones/{r.data["id"]}/levantar/', {'nota': 'Comprobó el cumplimiento.'})
        self.assertEqual(self.registrar_otra().status_code, 201)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.estado, 'BAJA')
        self.assertIn('ya no se le paga', str(self.asignar('PEG-4').data) + str(self._intentar_turnar()))

    def _intentar_turnar(self):
        Solicitud.objects.filter(pk=self.solicitud.pk).update(estado='BENEFICIARIO')
        self.asignar('PEG-1')
        Solicitud.objects.filter(pk=self.solicitud.pk).update(estado='BAJA')
        return Ministracion.objects.get(solicitud=self.solicitud).revisar_turno()

    def test_el_desistimiento_no_mete_al_listado_de_incumplidas(self):
        r = self.sancionar('BAJA', causa='DESISTIMIENTO')
        self.assertFalse(r.data['bloquea'])
        self.assertEqual(self.registrar_otra().status_code, 201)

    def test_sustituciones(self):
        # a) La segunda persona beneficiaria asume
        r = self.client.post('/api/sustituciones/', {'tipo': 'SEGUNDA', 'sale': self.solicitud.id,
                                                     'nueva_titular': 'María Pérez', 'acuerdo': pdf('poder.pdf')},
                             format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        # b) Se da de baja y entra una solicitud de la lista de espera de la misma convocatoria
        Listado.objects.create(convocatoria=self.solicitud.convocatoria, techo=25550, aprobado_el=self.hoy, filas=[])
        espera = Solicitud.objects.create(convocatoria=self.solicitud.convocatoria, tipo_persona='Propietario',
                                          nombres='Ana', primer_apellido='Espera', telefono='7221234567',
                                          correo='espera@correo.mx', delegacion='Toluca')
        Solicitud.objects.filter(pk=espera.pk).update(estado='JURIDICO_FAVORABLE')
        sustituir = lambda monto: self.client.post('/api/sustituciones/', {
            'tipo': 'LISTA_ESPERA', 'sale': self.solicitud.id, 'entra': espera.id, 'monto': monto,
            'acuerdo': pdf('acuerdo.pdf')}, format='multipart')
        self.assertIn('dada de baja', str(sustituir('25550').data))
        self.sancionar('BAJA', causa='DESISTIMIENTO')
        self.assertIn('No alcanza', str(sustituir('30000').data))
        r = sustituir('25550')
        self.assertEqual(r.status_code, 201, r.data)
        espera.refresh_from_db()
        self.assertEqual(espera.estado, 'BENEFICIARIO')
        self.assertEqual(espera.monto_aprobado, Decimal('25550'))
        self.assertTrue(espera.folio_proyecto.startswith(f'PEG-{self.hoy.year}-P'))
        self.assertEqual(Listado.objects.get(convocatoria=self.solicitud.convocatoria).filas[-1]['sustituyeA'], self.solicitud.folio)
        self.assertEqual(sustituir('100').status_code, 400)  # ese lugar ya se asignó
