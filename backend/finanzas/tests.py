from datetime import timedelta
from decimal import Decimal

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile

from aprobacion.models import CuentaBancaria
from registro.models import Convocatoria, Programa, Solicitud
from seguimiento.models import Inspeccion, Reporte, mes_de, periodos_del_contrato
from seguimiento.tests import BaseSeguimiento, pdf

from .models import Ministracion, soportes_requeridos

CLABE = '002010077777777771'  # CLABE de ejemplo con dígito de control válido


class BaseFinanzas(BaseSeguimiento):
    """Persona beneficiaria con contrato formalizado y datos bancarios (lo que dejan los módulos 2 y 3)."""

    def setUp(self):
        super().setUp()
        self.formalizar()
        CuentaBancaria.objects.create(solicitud=self.solicitud, clabe=CLABE, titular='Ejido Prueba', estado_cuenta=pdf())

    def asignar(self, esquema):
        return self.client.post('/api/ministraciones/asignar/', {'solicitud': self.solicitud.id, 'esquema': esquema}, format='json')

    def subir(self, ministracion, tipo):
        return self.client.post(f'/api/ministraciones/{ministracion}/soportes/', {'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')}, format='multipart')

    def preparar(self, ministracion, tipos=None):
        if tipos is None:  # los que piden las RO de su programa
            tipos = soportes_requeridos(Ministracion.objects.get(pk=ministracion))
        for tipo in tipos:
            r = self.subir(ministracion, tipo)
            if r.status_code == 400 and tipo != 'OTRO':
                return r  # todavía no procede tramitarla: el motivo viene en la respuesta
            self.assertEqual(r.status_code, 200)
        return self.client.post(f'/api/ministraciones/{ministracion}/turnar/')

    def pagar(self, ministracion, **cambios):
        datos = {
            'forma_pago': 'TRANSFERENCIA', 'importe': str(Ministracion.objects.get(pk=ministracion).monto),
            'referencia': 'RASTREO123', 'pagada_el': self.hoy.isoformat(), 'comprobante': pdf('comprobante.pdf'),
            **cambios,
        }
        return self.client.post(f'/api/ministraciones/{ministracion}/pagar/', datos, format='multipart')

    def reporte_mensual(self, periodo=None):
        Reporte.objects.create(solicitud=self.solicitud, periodo=periodo or mes_de(self.hoy), actividades='Recorridos', archivo=pdf())

    def reportes_bloque_peg(self, numero, de_total):
        periodos = periodos_del_contrato(self.solicitud.formalizacion)
        requeridos = min(len(periodos), (numero * len(periodos) + de_total - 1) // de_total)
        existentes = set(self.solicitud.reportes.filter(tipo=Reporte.Tipo.PERIODICO).values_list('periodo', flat=True))
        for periodo in periodos[:requeridos]:
            if periodo not in existentes:
                self.reporte_mensual(periodo)

    def evaluar_peg(self, final=False):
        if final:
            if not self.solicitud.reportes.filter(tipo=Reporte.Tipo.FINAL).exists():
                Reporte.objects.create(solicitud=self.solicitud, tipo=Reporte.Tipo.FINAL, actividades='Cierre', archivo=pdf())
            Inspeccion.objects.create(
                solicitud=self.solicitud, modalidad='GABINETE', obligacion='FINAL',
                fecha=self.hoy, resultado='CUMPLE', formato=pdf('fo_pb_509a.pdf'),
            )
        else:
            Inspeccion.objects.create(
                solicitud=self.solicitud, modalidad='GABINETE', obligacion='INTERMEDIA',
                fecha=self.hoy, resultado='CUMPLE',
            )


class MinistracionesGuardabosquesTests(BaseFinanzas):
    """HU-4.1-01 a 4.1-04 con Guardabosques: hasta 4 ministraciones de $25,550 en total (RO PEG 7.2.1)."""

    def test_esquemas_de_guardabosques_hasta_cuatro_ministraciones(self):
        esquemas = self.client.get(f'/api/ministraciones/esquemas/?solicitud={self.solicitud.id}').data
        self.assertEqual([e['clave'] for e in esquemas], ['PEG-4', 'PEG-3', 'PEG-2', 'PEG-1'])
        tres = esquemas[1]['montos']
        self.assertEqual(sum(Decimal(m) for m in tres), Decimal('25550'))  # los centavos del redondeo van a la última
        self.assertEqual(tres, ['8516.67', '8516.67', '8516.66'])

    def test_comite_asigna_y_puede_cambiar_mientras_no_avance(self):
        r = self.asignar('PEG-4')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([m['monto'] for m in r.data], ['6387.50'] * 4)
        self.assertIn('MINISTRACIONES_ASIGNADAS', self.eventos())
        self.assertEqual(self.asignar('PEG-2').status_code, 201)
        self.assertEqual(Ministracion.objects.filter(solicitud=self.solicitud).count(), 2)
        # Con un soporte ya no se cambia
        self.subir(Ministracion.objects.get(solicitud=self.solicitud, numero=1).id, 'SOLICITUD_CHEQUE')
        r = self.asignar('PEG-1')
        self.assertEqual(r.status_code, 400)
        self.assertIn('ya no se cambia', str(r.data))

    def test_esquema_de_otro_programa_o_sin_formalizar_se_rechaza(self):
        self.assertIn('no aplica', str(self.asignar('70-30').data))
        self.solicitud.formalizacion.delete()
        self.assertIn('formaliza', str(self.asignar('PEG-4').data))

    def test_turnar_pide_soportes_reportes_y_evaluacion(self):
        primera = self.asignar('PEG-2').data[0]['id']
        consulta = self.client.get(f'/api/ministraciones/?solicitud={self.solicitud.id}').data[0]
        self.assertTrue(any('Faltan soportes' in p for p in consulta['pendientes']))
        r = self.preparar(primera)
        self.assertEqual(r.status_code, 400)
        self.assertIn('reportes mensuales', str(r.data))
        self.reportes_bloque_peg(1, 2)
        r = self.client.post(f'/api/ministraciones/{primera}/turnar/')
        self.assertEqual(r.status_code, 400)
        self.assertIn('evaluación favorable del Área Técnica', str(r.data))
        self.evaluar_peg(final=False)
        r = self.client.post(f'/api/ministraciones/{primera}/turnar/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['estado'], 'EN_TRAMITE')
        self.assertEqual(self.subir(primera, 'OTRO').status_code, 400)  # ya turnada: no se agregan soportes

    def test_flujo_completo_pago_y_notificacion(self):
        self.reportes_bloque_peg(1, 2)
        self.evaluar_peg(final=False)
        primera, segunda = [m['id'] for m in self.asignar('PEG-2').data]
        self.assertIn('Primero se paga la ministración 1', str(self.preparar(segunda).data))
        self.assertEqual(self.preparar(primera).status_code, 200)

        # Finanzas: el importe debe ser el de la ministración y lleva comprobante
        r = self.pagar(primera, importe='100.00')
        self.assertIn('importe', r.data)
        r = self.pagar(primera, pagada_el=(self.hoy + timedelta(days=1)).isoformat())
        self.assertIn('pagada_el', r.data)
        r = self.pagar(primera)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['estado'], 'PAGADA')
        self.assertIn('PAGO_REGISTRADO', self.eventos())
        # Al pagar, la persona recibe el aviso por correo en automático
        self.assertTrue(r.data['correo_enviado'])
        self.assertIn('Pago realizado', mail.outbox[-1].subject)
        self.assertIn('RASTREO123', mail.outbox[-1].body)
        self.assertIn('pestana=pagos', mail.outbox[-1].body)
        self.assertIn('PAGO_AVISADO', self.eventos())

        # Ventanilla: avisa por correo con el importe y la CLABE enmascarada
        r = self.client.post(f'/api/ministraciones/{primera}/notificar/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['notificada_el'], self.hoy.isoformat())
        self.assertIn('$12,775.00', mail.outbox[-1].body)
        self.assertIn('terminada en 7771', mail.outbox[-1].body)
        self.assertIn('PAGO_NOTIFICADO', self.eventos())

        # La segunda exige completar reportes y la evaluación final favorable
        self.assertIn('evaluación final', str(self.client.post(f'/api/ministraciones/{segunda}/turnar/').data))
        self.reportes_bloque_peg(2, 2)
        self.evaluar_peg(final=True)
        self.assertEqual(self.client.post(f'/api/ministraciones/{segunda}/turnar/').status_code, 200)

    def test_la_persona_consulta_sus_pagos_con_sus_documentos(self):
        self.reportes_bloque_peg(1, 2)
        self.evaluar_peg(final=False)
        primera = self.asignar('PEG-2').data[0]['id']
        self.assertEqual(self.preparar(primera).status_code, 200)
        self.assertEqual(self.pagar(primera).status_code, 200)
        self.assertIn(self.client.get('/api/ministraciones/mias/').status_code, (401, 403))  # sin token no
        self.entrar_como_beneficiario()
        mias = self.client.get('/api/ministraciones/mias/').data
        self.assertEqual([m['estado'] for m in mias], ['PAGADA', 'PROGRAMADA'])
        self.assertTrue(mias[0]['comprobante'].endswith('.pdf'))
        self.assertEqual({s['tipo'] for s in mias[0]['soportes']}, {'SOLICITUD_CHEQUE'})

    def test_si_el_correo_falla_el_pago_queda_registrado(self):
        from unittest.mock import patch
        self.reportes_bloque_peg(1, 2)
        self.evaluar_peg(final=False)
        primera = self.asignar('PEG-2').data[0]['id']
        self.assertEqual(self.preparar(primera).status_code, 200)
        with patch('finanzas.notificaciones.send_mail', side_effect=OSError('SMTP caído')):
            r = self.pagar(primera)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(r.data['correo_enviado'])
        self.assertEqual(Ministracion.objects.get(pk=primera).estado, 'PAGADA')
        self.assertNotIn('PAGO_AVISADO', self.eventos())

    def test_un_solo_oficio_de_la_delegacion_por_ministracion(self):
        primera = self.asignar('PEG-2').data[0]['id']
        self.assertEqual(self.subir(primera, 'OFICIO_DELEGACION').status_code, 200)
        r = self.subir(primera, 'OFICIO_DELEGACION')
        self.assertEqual(r.status_code, 400)
        self.assertIn('ya emitió el oficio', str(r.data))

    def test_guardabosques_no_pide_oficio_de_la_delegacion_ni_recibo(self):
        # RO PEG 10.1 XIII: la solicitud del recurso sale de la evaluación interna; el acuse va después del depósito
        primera = Ministracion.objects.get(pk=self.asignar('PEG-2').data[0]['id'])
        self.assertEqual(soportes_requeridos(primera), ['SOLICITUD_CHEQUE'])

    def test_no_se_paga_sin_turnar_ni_se_notifica_sin_pagar(self):
        primera = self.asignar('PEG-1').data[0]['id']
        self.assertEqual(self.pagar(primera).status_code, 400)
        self.assertEqual(self.client.post(f'/api/ministraciones/{primera}/notificar/').status_code, 400)


class MinistracionesSetentaTreintaTests(BaseFinanzas):
    """Plantaciones: 70% y 30%; la segunda necesita la evaluación final que cumple (informe final revisado)."""
    programa = 'plantaciones'

    def test_segunda_ministracion_pide_evaluacion_final(self):
        esquemas = self.client.get(f'/api/ministraciones/esquemas/?solicitud={self.solicitud.id}').data
        self.assertEqual(esquemas[0]['montos'], ['17885.00', '7665.00'])  # 70% y 30% de 25,550
        primera, segunda = [m['id'] for m in self.asignar('70-30').data]
        # RO PS 10.1 k: la solicitud del recurso va después del oficio de solicitud de pago de la Delegación
        r = self.preparar(primera, ('SOLICITUD_CHEQUE',))
        self.assertIn('Oficio de solicitud de pago de la Delegación Regional Forestal', str(r.data))
        self.assertEqual(self.preparar(primera, ('OFICIO_DELEGACION',)).status_code, 200)  # sin reportes: regla solo de PEG
        self.assertIn('OFICIO_PAGO_EMITIDO', self.eventos())
        self.assertEqual(self.pagar(primera).status_code, 200)
        r = self.preparar(segunda)
        self.assertIn('evaluación final', str(r.data))
        Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Listo', archivo=pdf())
        Inspeccion.objects.create(solicitud=self.solicitud, modalidad='CAMPO', obligacion='FINAL', fecha=self.hoy,
                                  resultado='CUMPLE', formato=pdf())
        self.assertEqual(self.preparar(segunda).status_code, 200)


class ReintegrosTests(BaseFinanzas):
    """HU-4.2-01 y HU-4.2-02 · Reintegros y bloqueo."""

    def pagar_primera(self):
        self.reportes_bloque_peg(1, 2)
        self.evaluar_peg(final=False)
        primera = self.asignar('PEG-2').data[0]['id']
        self.preparar(primera)
        self.assertEqual(self.pagar(primera).status_code, 200)

    def registrar(self, **cambios):
        datos = {
            'solicitud': self.solicitud.id, 'causa': 'INCUMPLIMIENTO', 'motivo': 'No entregó los reportes de 3 meses.',
            'importe': '12775.00', 'banco': 'BBVA', 'clabe': CLABE, 'titular': 'PROBOSQUE',
            'soportes': [pdf('acuerdo_caspeg.pdf')], **cambios,
        }
        return self.client.post('/api/reintegros/', datos, format='multipart')

    def test_sin_pagos_no_hay_reintegro(self):
        r = self.registrar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('no hay nada que reintegrar', str(r.data))

    def test_reglas_del_reintegro(self):
        self.pagar_primera()
        self.assertIn('mayor que lo pagado', str(self.registrar(importe='20000').data))
        self.assertIn('clabe', self.registrar(clabe='123').data)
        self.assertIn('determinacion', self.registrar(bloqueo='true').data)
        self.assertIn('al menos un soporte', str(self.registrar(soportes=[]).data))

    def test_registra_notifica_y_el_beneficiario_lo_consulta(self):
        self.pagar_primera()
        r = self.registrar()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data['correo_enviado'])
        self.assertIn('CLABE: ' + CLABE, mail.outbox[-1].body)
        self.assertIn('REINTEGRO_NOTIFICADO', self.eventos())
        # HU-4.2-02: sin token no; con su token ve el motivo, el importe y la cuenta de PROBOSQUE
        self.assertIn(self.client.get('/api/reintegros/mios/').status_code, (401, 403))
        self.entrar_como_beneficiario()
        mios = self.client.get('/api/reintegros/mios/').data
        self.assertEqual(len(mios), 1)
        self.assertEqual(mios[0]['importe'], '12775.00')
        self.assertEqual(mios[0]['clabe'], CLABE)
        self.assertEqual(len(mios[0]['soportes']), 1)

    def test_bloqueo_impide_nuevas_postulaciones(self):
        self.pagar_primera()
        r = self.registrar(bloqueo='true', determinacion=pdf('determinacion.pdf'))
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIn('no podrá presentar nuevas solicitudes', mail.outbox[-1].body)
        convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave='plantaciones'), texto='Otra',
            fecha_apertura=self.hoy - timedelta(days=5), fecha_clausura=self.hoy + timedelta(days=30),
        )
        otra = Solicitud(
            convocatoria=convocatoria, tipo_persona='Persona física', nombres='EJIDO', primer_apellido='prueba',
            telefono='7220000000', correo='otro@correo.mx', delegacion='Toluca',
            datos_programa={'concepto': 'plantacion', 'superficie': 5},  # RO PS 7.2: Plantaciones pide concepto y superficie
        )
        with self.assertRaisesMessage(Exception, 'bloqueo por el reintegro'):
            otra.full_clean()
        otra.nombres = 'Otra persona'
        otra.full_clean()  # otra persona sí puede