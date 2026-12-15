from datetime import date, timedelta

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.test import APITestCase

from aprobacion.models import Formalizacion
from registro.models import Convocatoria, Programa, Solicitud
from registro.plazos import sumar_dias_habiles

from .models import (
    ExistenciaPlanta, Reporte, ValePlanta, mes_de, mes_largo, meses_de_cumplimiento, periodos_del_contrato,
)


def pdf(nombre='archivo.pdf'):
    return SimpleUploadedFile(nombre, b'%PDF prueba')


class BaseSeguimiento(APITestCase):
    """Deja lista una persona beneficiaria (estado BENEFICIARIO) del programa indicado.
    No recorre los módulos 1 y 2: eso ya lo prueban registro y aprobacion."""
    programa = 'guardabosques'

    def setUp(self):
        self.hoy = timezone.localdate()
        convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave=self.programa), texto='Prueba',
            fecha_apertura=self.hoy - timedelta(days=200), fecha_clausura=self.hoy + timedelta(days=60),
        )
        self.solicitud = Solicitud.objects.create(
            convocatoria=convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido', primer_apellido='Prueba',
            telefono='7221234567', correo='p@correo.mx', delegacion='Toluca',
        )
        Solicitud.objects.filter(pk=self.solicitud.pk).update(
            estado=Solicitud.Estado.BENEFICIARIO, folio_proyecto=f'{self.solicitud.folio}-P', monto_aprobado=25550,
        )
        self.solicitud.refresh_from_db()

    def formalizar(self, firmado=None):
        return Formalizacion.objects.create(
            solicitud=self.solicitud, firmado_el=firmado or self.hoy - timedelta(days=90),
            contrato_firmado=pdf('contrato.pdf'), fecha_limite_obligaciones=self.hoy + timedelta(days=270),
        )

    def entrar_como_beneficiario(self):
        usuario = User.objects.create_user(username='p@correo.mx', password='clave-segura')
        Solicitud.objects.filter(pk=self.solicitud.pk).update(usuario=usuario)
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {Token.objects.create(user=usuario).key}')

    def eventos(self):
        self.solicitud.refresh_from_db()
        return [h.get('evento') for h in self.solicitud.historial]


class MesesDeCumplimientoTests(BaseSeguimiento):
    def test_tantos_reportes_como_meses_de_cumplimiento(self):
        self.assertEqual(meses_de_cumplimiento(date(2026, 1, 15), date(2026, 6, 15)), 5)
        self.assertEqual(meses_de_cumplimiento(date(2026, 1, 15), date(2026, 6, 20)), 6)  # mes empezado cuenta
        self.assertEqual(meses_de_cumplimiento(date(2026, 11, 1), date(2027, 2, 1)), 3)
        self.assertEqual(meses_de_cumplimiento(date(2026, 3, 10), date(2026, 3, 30)), 1)
        f = self.formalizar(firmado=date(2026, 11, 20))
        f.fecha_limite_obligaciones = date(2027, 4, 20)
        self.assertEqual(periodos_del_contrato(f), ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03'])


class ReportesTests(BaseSeguimiento):
    """HU-3.1-01 · Reportes de cumplimiento."""

    def enviar(self, tipo='PERIODICO', periodo=None, soportes=(), actividades='Recorridos de vigilancia.'):
        datos = {'tipo': tipo, 'actividades': actividades, 'archivo': pdf('reporte.pdf'), 'soportes': list(soportes)}
        if tipo == 'PERIODICO':
            datos['periodo'] = periodo or mes_de(self.hoy)
        return self.client.post('/api/reportes/mios/', datos, format='multipart')

    def test_sin_token_no_se_envian_reportes(self):
        self.formalizar()
        self.assertIn(self.enviar().status_code, (401, 403))

    def test_antes_de_formalizar_no_se_reporta(self):
        self.entrar_como_beneficiario()
        r = self.enviar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('formalizar el contrato', str(r.data))

    def test_beneficiario_envia_y_consulta_su_reporte_con_soportes(self):
        self.formalizar()
        self.entrar_como_beneficiario()
        fotos = [SimpleUploadedFile('recorrido1.jpg', b'jpg'), SimpleUploadedFile('recorrido2.png', b'png')]
        r = self.enviar(soportes=fotos)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['periodo'], mes_de(self.hoy))
        self.assertEqual(len(r.data['soportes']), 2)
        self.assertIn('REPORTE_ENVIADO', self.eventos())

        mios = self.client.get('/api/reportes/mios/').data
        self.assertEqual(len(mios['reportes']), 1)
        self.assertEqual(mios['firmado_el'], self.hoy - timedelta(days=90))  # para calcular los meses que puede reportar
        # El área técnica consulta la bitácora sin token
        self.client.credentials()
        bitacora = self.client.get(f'/api/reportes/?solicitud={self.solicitud.id}').data
        self.assertEqual(bitacora[0]['tipo_texto'], 'Reporte periódico')

    def test_no_se_repite_y_solo_los_meses_del_contrato(self):
        formalizacion = self.formalizar()
        self.entrar_como_beneficiario()
        self.assertEqual(self.enviar().status_code, 200)
        r = self.enviar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('Ya enviaste el reporte', str(r.data['periodo']))
        siguiente = mes_de(self.hoy + timedelta(days=32))
        self.assertEqual(self.enviar(periodo=siguiente).status_code, 200)  # sin restricción de tiempo
        despues = mes_de(formalizacion.fecha_limite_obligaciones + timedelta(days=40))
        self.assertEqual(self.enviar(periodo=despues).status_code, 400)  # fuera de los meses de cumplimiento
        antes_de_firmar = mes_de(self.hoy - timedelta(days=150))
        self.assertEqual(self.enviar(periodo=antes_de_firmar).status_code, 400)
        self.assertEqual(self.enviar(periodo='2026-13').status_code, 400)

    def test_un_soporte_con_formato_no_permitido_no_guarda_nada(self):
        self.formalizar()
        self.entrar_como_beneficiario()
        r = self.enviar(soportes=[SimpleUploadedFile('virus.exe', b'MZ')])
        self.assertEqual(r.status_code, 400)
        self.assertIn('virus.exe', str(r.data['soportes']))
        self.assertFalse(Reporte.objects.exists())

    def test_informe_final_solo_una_vez(self):
        formalizacion = self.formalizar()
        self.entrar_como_beneficiario()
        meses = periodos_del_contrato(formalizacion)
        # Sin los mensuales no se recibe el informe final; dice cuáles faltan
        r = self.enviar(tipo='FINAL')
        self.assertEqual(r.status_code, 400)
        self.assertIn(meses[0], str(r.data))
        for mes in meses[:-1]:
            self.assertEqual(self.enviar(periodo=mes).status_code, 200)
        self.assertIn(meses[-1], str(self.enviar(tipo='FINAL').data))  # todavía falta el último
        self.enviar(periodo=meses[-1])
        r = self.enviar(tipo='FINAL')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['periodo'], '')
        r = self.enviar(tipo='FINAL')
        self.assertEqual(r.status_code, 400)
        self.assertIn('informe final', str(r.data))


class InspeccionesTests(BaseSeguimiento):
    """HU-3.2-01 · Seguimiento e inspecciones."""

    def registrar(self, obligacion='INTERMEDIA', resultado='CUMPLE', fecha=None, observaciones='', formato=None,
                  reporte='primero'):
        datos = {
            'solicitud': self.solicitud.id, 'modalidad': 'GABINETE', 'obligacion': obligacion,
            'fecha': (fecha or self.hoy).isoformat(), 'resultado': resultado, 'observaciones': observaciones,
        }
        if reporte == 'primero':  # el primer reporte mensual que envió la persona (lo crea si no hay)
            reporte = self.mensual().id if obligacion == 'INTERMEDIA' else None
        if reporte:
            datos['reporte'] = reporte
        if formato:
            datos['formato'] = formato
        return self.client.post('/api/inspecciones/', datos, format='multipart')

    def mensual(self, periodo=None):
        """Reporte mensual que envió la persona (directo en la base: aquí se prueba la evaluación)."""
        periodo = periodo or mes_de(self.hoy)
        return Reporte.objects.get_or_create(solicitud=self.solicitud, tipo='PERIODICO', periodo=periodo,
                                             defaults={'actividades': 'Recorridos', 'archivo': pdf()})[0]

    def test_antes_de_formalizar_no_hay_seguimiento(self):
        r = self.registrar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('formalizado', str(r.data))

    def test_registra_una_evaluacion_intermedia(self):
        self.formalizar()
        r = self.registrar()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['obligacion_texto'], 'Obligaciones intermedias')
        self.assertEqual(r.data['reporte_texto'], mes_largo(mes_de(self.hoy)))  # "Diciembre 2026"
        self.assertIn('INSPECCION_REGISTRADA', self.eventos())
        self.assertEqual(len(self.client.get(f'/api/inspecciones/?solicitud={self.solicitud.id}').data), 1)

    def test_no_cumple_pide_observaciones_y_la_fecha_no_es_futura(self):
        self.formalizar()
        r = self.registrar(resultado='NO_CUMPLE')
        self.assertIn('observaciones', r.data)
        r = self.registrar(fecha=self.hoy + timedelta(days=1))
        self.assertIn('fecha', r.data)
        r = self.registrar(fecha=self.hoy - timedelta(days=120))  # antes de la firma
        self.assertIn('fecha', r.data)

    def test_evaluacion_final_necesita_el_informe_final_y_el_fo_pb_509_a(self):
        self.formalizar()
        r = self.registrar(obligacion='FINAL', formato=pdf('FO-PB-509-A.pdf'))
        self.assertIn('informe final', str(r.data['obligacion']))
        final = Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Todo', archivo=pdf())
        r = self.registrar(obligacion='FINAL')
        self.assertIn('FO-PB-509-A', str(r.data['formato']))
        r = self.registrar(obligacion='FINAL', formato=pdf('FO-PB-509-A.pdf'))
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['reporte'], final.id)  # la final es la del informe final
        # Con el cumplimiento final verificado ya no se registran más evaluaciones
        r = self.registrar()
        self.assertEqual(r.status_code, 400)
        self.assertIn('cumplimiento final', str(r.data))

    def test_solo_se_evalua_un_mes_que_envio_y_una_sola_vez(self):
        self.formalizar()
        r = self.registrar(reporte=None)
        self.assertIn('Elige el reporte', str(r.data['reporte']))
        diciembre = self.mensual()
        self.assertEqual(self.registrar(reporte=diciembre.id).status_code, 201)
        r = self.registrar(reporte=diciembre.id)
        self.assertIn('ya está evaluado', str(r.data['reporte']))
        final = Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Todo', archivo=pdf())
        r = self.registrar(reporte=final.id)
        self.assertIn('evaluación final', str(r.data['reporte']))

    def test_la_final_va_despues_de_evaluar_todos_los_meses(self):
        self.formalizar()
        primero = self.mensual()
        segundo = self.mensual(mes_de(self.hoy + timedelta(days=32)))
        Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Todo', archivo=pdf())
        self.assertEqual(self.registrar(reporte=primero.id).status_code, 201)
        r = self.registrar(obligacion='FINAL', formato=pdf('FO-PB-509-A.pdf'))
        self.assertIn(f'Falta evaluar: {segundo.texto}', str(r.data['obligacion']))
        self.assertEqual(self.registrar(reporte=segundo.id, resultado='NO_CUMPLE', observaciones='Sin fotos').status_code, 201)
        self.assertEqual(self.registrar(obligacion='FINAL', formato=pdf('FO-PB-509-A.pdf')).status_code, 201)

    def test_no_se_editan_las_evaluaciones(self):
        self.formalizar()
        inspeccion = self.registrar().data['id']
        self.assertEqual(self.client.patch(f'/api/inspecciones/{inspeccion}/', {'resultado': 'NO_CUMPLE'}).status_code, 405)


class ValePlantaTests(BaseSeguimiento):
    """HU-3.3-01 · Vale y entrega de planta."""
    programa = 'plantaciones'

    def emitir(self, carta=None):
        planta, _ = ExistenciaPlanta.objects.get_or_create(
            vivero='Vivero Santa Cruz', especie='Pinus greggii', defaults={'cantidad': 50_000})
        datos = {'solicitud': self.solicitud.id, 'existencia': planta.id, 'cantidad': 1100}
        if carta:
            datos['carta_compromiso'] = carta
        return self.client.post('/api/vales-planta/', datos, format='multipart')

    def entregar(self, vale, fecha=None, carta=None):
        datos = {'entregado_el': (fecha or self.hoy).isoformat()}
        if carta:
            datos['carta_compromiso'] = carta
        return self.client.post(f'/api/vales-planta/{vale}/entregar/', datos, format='multipart')

    def test_programa_sin_planta_no_emite_vale(self):
        guardabosques = Programa.objects.get(clave='guardabosques')
        Convocatoria.objects.filter(pk=self.solicitud.convocatoria_id).update(programa=guardabosques)
        r = self.emitir()
        self.assertEqual(r.status_code, 400)
        self.assertIn('no entrega planta', str(r.data))

    def test_emite_el_vale_con_30_dias_para_recoger(self):
        r = self.emitir()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['numero'], f'VP-{self.solicitud.folio}-1')
        self.assertEqual(r.data['fecha_limite'], (self.hoy + timedelta(days=30)).isoformat())
        self.assertEqual(r.data['estado'], 'VIGENTE')
        self.assertIn('VALE_PLANTA_EMITIDO', self.eventos())
        # En Plantaciones puede haber varios vigentes, uno por especie (finanzas/tests_plantaciones_ro.py)
        self.assertEqual(self.emitir().data['numero'], f'VP-{self.solicitud.folio}-2')

    def test_sin_contrato_formalizado_la_entrega_pide_carta_compromiso(self):
        vale = self.emitir().data['id']
        r = self.entregar(vale)
        self.assertIn('carta compromiso', str(r.data['carta_compromiso']))
        r = self.entregar(vale, carta=pdf('carta.pdf'))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['estado'], 'ENTREGADO')
        self.assertIn('PLANTA_ENTREGADA', self.eventos())
        self.assertEqual(self.entregar(vale, carta=pdf('carta.pdf')).status_code, 400)  # ya se entregó

    def test_con_contrato_formalizado_no_hace_falta_la_carta(self):
        self.formalizar()
        vale = self.emitir().data['id']
        self.assertEqual(self.entregar(vale).status_code, 200)

    def test_vale_vencido_no_se_entrega_y_se_emite_otro(self):
        self.formalizar()
        vale = self.emitir().data['id']
        ValePlanta.objects.filter(pk=vale).update(emitido_el=self.hoy - timedelta(days=31))
        self.assertEqual(self.client.get(f'/api/vales-planta/{vale}/').data['estado'], 'VENCIDO')
        r = self.entregar(vale, fecha=self.hoy)
        self.assertIn('venció', str(r.data['entregado_el']))
        r = self.emitir()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['numero'], f'VP-{self.solicitud.folio}-2')


class ValePlantaRestauracionTests(BaseSeguimiento):
    programa = 'restauracion'

    def test_restauracion_da_15_dias_habiles(self):
        datos = {'solicitud': self.solicitud.id, 'vivero': 'Vivero Toluca', 'especies': 'Encino', 'cantidad': 500}
        r = self.client.post('/api/vales-planta/', datos, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['fecha_limite'], sumar_dias_habiles(self.hoy, 15).isoformat())
        r = self.client.post('/api/vales-planta/', datos, format='multipart')  # ya tiene uno vigente
        self.assertEqual(r.status_code, 400)
        self.assertIn('vigente', str(r.data))


class ManejoForestalSinVisitasDeCampoTests(BaseSeguimiento):
    """Decisión del equipo: Manejo Forestal Sustentable no tiene visitas de campo."""
    programa = 'manejo-forestal'

    def registrar(self, modalidad):
        # En MFS lo intermedio que se evalúa es el entregable (no hay reportes mensuales)
        entregable = Reporte.objects.get_or_create(solicitud=self.solicitud, tipo='ENTREGABLE',
                                                   defaults={'actividades': 'Bitácora', 'archivo': pdf()})[0]
        return self.client.post('/api/inspecciones/', {
            'solicitud': self.solicitud.id, 'reporte': entregable.id, 'modalidad': modalidad, 'obligacion': 'INTERMEDIA',
            'fecha': self.hoy.isoformat(), 'resultado': 'CUMPLE',
        }, format='multipart')

    def test_solo_evaluaciones_de_gabinete(self):
        self.formalizar()
        r = self.registrar('CAMPO')
        self.assertEqual(r.status_code, 400)
        self.assertIn('no hay visitas de campo', str(r.data))
        self.assertEqual(self.registrar('GABINETE').status_code, 201)

    def test_sin_verificacion_final_en_el_expediente(self):
        from cierre.models import expediente_de, motivo_sin_verificacion
        self.formalizar()
        self.assertIn('no tiene verificación en campo', motivo_sin_verificacion(self.solicitud))
        documentos = [p['documento'] for p in expediente_de(self.solicitud)]
        self.assertNotIn('Verificación técnica final firmada', documentos)
