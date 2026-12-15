"""Plantaciones Sustentables de punta a punta (RO PS 2026). Cada prueba cita la regla que revisa.
Está en finanzas porque es el último módulo de la cadena: usa registro, aprobacion y seguimiento."""
from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError

from registro.apoyos import ajuste_ps, calcular_apoyo_ps, plantas_ps
from registro.models import Solicitud
from registro.plazos import ultimo_dia_habil_de_septiembre
from seguimiento.models import ExistenciaPlanta, Reporte
from seguimiento.tests import pdf

from .models import Ministracion
from .tests import BaseFinanzas


class ApoyosPlantacionesTests(BaseFinanzas):
    """RO PS 7.2 · Conceptos de apoyo, montos y planta por hectárea (HU-1.2-01, HU-2.5-01 y HU-3.3-01)."""
    programa = 'plantaciones'

    def nueva(self, **datos):
        return Solicitud(
            convocatoria=self.solicitud.convocatoria, tipo_persona='Propietario', nombres='Otra', primer_apellido='Persona',
            telefono='7220000000', correo='otra@correo.mx', delegacion='Toluca', datos_programa=datos,
        )

    def test_monto_por_concepto(self):
        self.assertEqual(calcular_apoyo_ps({'concepto': 'plantacion', 'superficie': 20})['total'], 200_000)   # $10,000/ha
        mantenimiento = calcular_apoyo_ps({'concepto': 'mantenimiento', 'superficie': '0.5'})                 # $5,000/ha
        self.assertEqual((mantenimiento['total'], mantenimiento['primera'], mantenimiento['segunda']), (2500, 1750, 750))
        self.assertEqual(calcular_apoyo_ps({'concepto': 'navideno', 'superficie': 3})['total'], 0)            # sin recurso

    def test_superficie_minima_y_maxima_por_concepto(self):
        for datos, mensaje in [
            ({'concepto': 'plantacion', 'superficie': '0.9'}, 'mínima del concepto I es de 1 ha'),
            ({'concepto': 'plantacion', 'superficie': 151}, 'máxima del concepto I es de 150 ha'),
            ({'concepto': 'mantenimiento', 'superficie': '0.4'}, 'mínima del concepto II es de 0.5 ha'),
            ({'concepto': 'navideno', 'superficie': '0.4'}, 'mínima del concepto III es de 0.5 ha'),
            ({'superficie': 10}, 'Elige el concepto de apoyo'),
            ({'concepto': 'plantacion', 'superficie': 2, 'plantacionMaderable': 2, 'plantacionAgave': 1}, 'no pueden sumar más'),
        ]:
            with self.assertRaisesMessage(ValidationError, mensaje):
                self.nueva(**datos).full_clean()
        self.nueva(concepto='navideno', superficie=400).full_clean()  # el concepto III no tiene máximo

    def test_la_api_regresa_el_apoyo_y_la_planta(self):
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 3, 'plantacionMaderable': 2, 'plantacionNavidena': 1}
        self.solicitud.save(update_fields=['datos_programa'])
        datos = self.client.get(f'/api/solicitudes/{self.solicitud.id}/').data
        self.assertEqual(datos['apoyo']['total'], 30_000)
        # 2 ha maderables × 1,100 + 1 ha navideña × 2,000 a 2,500
        self.assertEqual((datos['planta']['minimo'], datos['planta']['maximo']), (4_200, 4_700))

    def test_planta_de_mantenimiento_es_solo_reposicion(self):
        self.assertEqual(plantas_ps({'concepto': 'mantenimiento', 'superficie': 2})['maximo'], 2_500)  # 1,250 por ha
        self.assertEqual(plantas_ps({'concepto': 'navideno', 'superficie': 1})['maximo'], 1_250)
        self.assertEqual(plantas_ps({'concepto': 'plantacion', 'superficie': 1})['maximo'], 2_500)     # sin desglose de tipos

    def test_el_comite_no_aprueba_un_monto_distinto_al_de_las_reglas(self):
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 2}
        self.solicitud.estado = Solicitud.Estado.JURIDICO_FAVORABLE
        self.solicitud.save(update_fields=['datos_programa', 'estado'])
        with self.assertRaisesMessage(ValidationError, 'el monto debe ser $20,000.00'):
            self.solicitud.aprobar_por_comite('PS-2026-P009', Decimal('25000'))
        self.solicitud.aprobar_por_comite('PS-2026-P009', Decimal('20000'))
        self.assertEqual(self.solicitud.estado, Solicitud.Estado.BENEFICIARIO)

    def test_el_vale_no_ampara_mas_planta_que_la_tabla(self):
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 2, 'plantacionMaderable': 2}
        self.solicitud.save(update_fields=['datos_programa'])
        planta = ExistenciaPlanta.objects.create(vivero='Vivero Santa Cruz', especie='Pinus greggii', cantidad=10_000)
        vale = {'solicitud': self.solicitud.id, 'existencia': planta.id}
        r = self.client.post('/api/vales-planta/', {**vale, 'cantidad': 2_201}, format='multipart')
        self.assertEqual(r.status_code, 400)
        self.assertIn('máximo 2,200 plantas', str(r.data))
        r = self.client.post('/api/vales-planta/', {**vale, 'cantidad': 2_000}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        # Entregado el primero, el segundo solo puede amparar las 200 que faltan
        self.client.post(f'/api/vales-planta/{r.data["id"]}/entregar/', {'entregado_el': self.hoy.isoformat()}, format='multipart')
        r = self.client.post('/api/vales-planta/', {**vale, 'cantidad': 201}, format='multipart')
        self.assertIn('puede amparar hasta 200', str(r.data))
        self.assertEqual(self.client.post('/api/vales-planta/', {**vale, 'cantidad': 200}, format='multipart').status_code, 201)

    def test_las_actividades_concluyen_el_ultimo_dia_habil_de_septiembre(self):
        formalizacion = self.solicitud.formalizacion
        tope = ultimo_dia_habil_de_septiembre(formalizacion.firmado_el)
        self.assertEqual((tope.month, tope.weekday() < 5), (9, True))
        self.solicitud.anotar('Contrato enviado.', evento='CONTRATO_ENVIADO')
        formalizacion.fecha_limite_obligaciones = tope + timedelta(days=1)
        with self.assertRaisesMessage(ValidationError, 'último día hábil de septiembre'):
            formalizacion.clean()
        formalizacion.fecha_limite_obligaciones = tope
        try:
            formalizacion.clean()
        except ValidationError as error:  # la firma de la base es anterior al envío; aquí solo importa la fecha límite
            self.assertNotIn('fecha_limite_obligaciones', error.message_dict)


class VerificacionYSegundaMinistracionTests(BaseFinanzas):
    """RO PS 7.2 (criterios generales 9 y 10) y 8.1.9 c) · Verificación final en campo y segunda ministración
    proporcional (HU-3.2-01 y HU-4.1-02)."""
    programa = 'plantaciones'

    def setUp(self):
        super().setUp()
        # 2 ha del concepto I: $20,000 → 70% $14,000 y 30% $6,000
        self.solicitud.datos_programa = {'concepto': 'plantacion', 'superficie': 2, 'plantacionMaderable': 2}
        self.solicitud.monto_aprobado = Decimal('20000')
        self.solicitud.save(update_fields=['datos_programa', 'monto_aprobado'])
        self.primera, self.segunda = [m['id'] for m in self.asignar('70-30').data]
        self.assertEqual(self.preparar(self.primera).status_code, 200)
        self.assertEqual(self.pagar(self.primera).status_code, 200)
        Reporte.objects.create(solicitud=self.solicitud, tipo='FINAL', actividades='Plantación concluida.', archivo=pdf())

    def verificar(self, **cambios):
        datos = {
            'solicitud': self.solicitud.id, 'modalidad': 'CAMPO', 'obligacion': 'FINAL', 'fecha': self.hoy.isoformat(),
            'resultado': 'CUMPLE', 'formato': pdf('FO-PB-509-A.pdf'), 'porcentaje_ejecutado': '100', 'planta_distribuida': 'true',
            **cambios,
        }
        return self.client.post('/api/inspecciones/', {k: v for k, v in datos.items() if v is not None}, format='multipart')

    def test_la_verificacion_pide_porcentaje_y_distribucion(self):
        r = self.verificar(porcentaje_ejecutado=None, planta_distribuida=None)
        self.assertEqual(r.status_code, 400)
        self.assertIn('porcentaje_ejecutado', r.data)
        self.assertIn('planta_distribuida', r.data)
        self.assertIn('en campo', str(self.verificar(modalidad='GABINETE').data))
        self.assertIn('va de 0 a 100', str(self.verificar(porcentaje_ejecutado='120').data))

    def test_menos_de_70_o_planta_concentrada_no_puede_cumplir(self):
        self.assertIn('procede el reintegro', str(self.verificar(porcentaje_ejecutado='69.5').data))
        self.assertIn('se concentró en una fracción', str(self.verificar(planta_distribuida='false').data))

    def test_al_100_se_paga_el_30_completo(self):
        self.assertEqual(self.verificar().status_code, 201)
        self.assertEqual(self.preparar(self.segunda).status_code, 200)
        self.assertEqual(Ministracion.objects.get(pk=self.segunda).monto, Decimal('6000.00'))

    def test_entre_70_y_99_se_paga_la_parte_proporcional(self):
        self.assertEqual(self.verificar(porcentaje_ejecutado='85', observaciones='La sequía detuvo la plantación.').status_code, 201)
        # Queda ajustada desde que se registra la verificación: el oficio y la solicitud de cheque ya salen con ese monto
        self.assertEqual(Ministracion.objects.get(pk=self.segunda).monto, Decimal('3000.00'))
        self.solicitud.refresh_from_db()
        self.assertIn('se ajustó de $6,000.00 a $3,000.00', self.solicitud.historial[-1]['nota'])
        r = self.preparar(self.segunda)
        self.assertEqual(r.status_code, 200, r.data)
        # Apoyo final: 85% de $20,000 = $17,000; ya se pagaron $14,000 → la segunda es de $3,000
        self.assertEqual(r.data['monto'], '3000.00')
        self.assertEqual(self.pagar(self.segunda).status_code, 200)  # Finanzas paga el monto ajustado

    def test_con_70_exacto_no_hay_segunda_ministracion(self):
        self.assertEqual(ajuste_ps(20_000, 70), Decimal('14000.00'))
        self.assertEqual(self.verificar(porcentaje_ejecutado='70', observaciones='La sequía detuvo la plantación.').status_code, 201)
        r = self.preparar(self.segunda)
        self.assertEqual(r.status_code, 400)
        self.assertIn('no hay segunda ministración que tramitar', str(r.data))

    def test_menos_de_70_bloquea_el_pago_y_manda_a_reintegro(self):
        r = self.verificar(resultado='NO_CUMPLE', porcentaje_ejecutado='55', observaciones='Solo se plantó la mitad del predio.')
        self.assertEqual(r.status_code, 201, r.data)
        r = self.preparar(self.segunda)
        self.assertEqual(r.status_code, 400)
        self.assertIn('se ejecutó el 55% de la superficie', str(r.data))
        self.assertIn('reintegro', str(r.data))

    def test_cada_documento_se_sube_una_sola_vez(self):
        self.verificar()
        self.assertEqual(self.subir(self.segunda, 'SOLICITUD_CHEQUE').status_code, 200)
        self.assertIn('Se sube una sola vez', str(self.subir(self.segunda, 'SOLICITUD_CHEQUE').data))

    def confirmar(self, ministracion, quien=None, **datos):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient
        cliente = APIClient()
        if quien is None:
            quien = get_user_model().objects.create_user(f'b{get_user_model().objects.count()}')
            Solicitud.objects.filter(pk=self.solicitud.pk).update(usuario=quien)
        cliente.force_authenticate(get_user_model().objects.get(pk=quien.pk))
        return cliente.post(f'/api/ministraciones/{ministracion}/confirmar/', datos, format='json')

    def test_la_persona_confirma_que_recibio_sus_pagos(self):
        self.assertIn('Todavía no hay un pago', str(self.confirmar(self.segunda, recibida=True).data))
        self.assertIn('Cuéntanos', str(self.confirmar(self.primera, recibida=False).data))
        self.assertEqual(self.confirmar(self.primera, recibida=False, nota='No aparece en mi cuenta.').status_code, 200)
        self.assertEqual(self.confirmar(self.primera, recibida=True).status_code, 200)  # después sí le llegó
        self.assertIn('Ya confirmaste', str(self.confirmar(self.primera, recibida=False, nota='x').data))
        self.assertNotIn('APOYO_RECIBIDO_COMPLETO', self.eventos())
        self.verificar()
        self.preparar(self.segunda)
        self.pagar(self.segunda)
        self.assertEqual(self.confirmar(self.segunda, recibida=True).status_code, 200)
        self.solicitud.refresh_from_db()
        self.assertIn('PAGO_NO_RECIBIDO', self.eventos())
        self.assertIn('recibió todo su apoyo: $20,000.00 en 2', self.solicitud.historial[-1]['nota'])

    def test_nadie_confirma_el_pago_de_otra_persona(self):
        from django.contrib.auth import get_user_model
        ajena = get_user_model().objects.create_user('ajena')
        self.assertEqual(self.confirmar(self.primera, quien=ajena, recibida=True).status_code, 403)
        self.assertEqual(self.client.post(f'/api/ministraciones/{self.primera}/confirmar/', {'recibida': True}).status_code, 401)

    def test_sin_verificacion_no_se_turna_la_segunda(self):
        self.assertIn('Falta la verificación final en campo', str(self.preparar(self.segunda).data))


class MantenimientoNavidenoTests(BaseFinanzas):
    """RO PS 7.2, concepto III: sin recurso económico; el apoyo es la planta."""
    programa = 'plantaciones'

    def test_no_se_asignan_ministraciones(self):
        self.solicitud.datos_programa = {'concepto': 'navideno', 'superficie': 1}
        self.solicitud.monto_aprobado = Decimal('0')
        self.solicitud.save(update_fields=['datos_programa', 'monto_aprobado'])
        r = self.asignar('70-30')
        self.assertEqual(r.status_code, 400)
        self.assertIn('no recibe recurso económico', str(r.data))


class EscenarioPlantacionesTests(BaseFinanzas):
    """El comando escenario_plantaciones recorre el trámite completo por la API (lo que se le enseña al profesor)."""
    programa = 'plantaciones'

    def correr(self, ejecutado):
        from io import StringIO

        from django.core.management import call_command
        salida = StringIO()
        call_command('escenario_plantaciones', ejecutado=Decimal(ejecutado), stdout=salida)
        self.assertIn('terminado: sí', salida.getvalue(), salida.getvalue())
        solicitud = Solicitud.objects.filter(folio_proyecto__isnull=False).order_by('-pk').first()  # la del recorrido
        return solicitud, sum(m.importe for m in solicitud.ministraciones.filter(estado='PAGADA')), salida.getvalue()

    def test_con_85_por_ciento_se_paga_la_parte_proporcional(self):
        solicitud, pagado, salida = self.correr(85)
        self.assertEqual((solicitud.monto_aprobado, pagado), (Decimal('30000'), Decimal('25500')))  # RO PS 7.2
        self.assertEqual(salida.count('Regla comprobada'), 6)  # visita, monto, septiembre, planta, oficio y verificación
        self.assertEqual(solicitud.dictamenes.get(tipo='TECNICO').puntaje, Decimal('66.67'))  # 4 de 6 criterios (RO 8.1.2)

    def test_las_estadisticas_suman_lo_aprobado_y_lo_pagado(self):
        from io import StringIO

        from django.core.management import call_command
        self.correr(85)
        salida = StringIO()
        call_command('estadisticas_plantaciones', stdout=salida)
        texto = salida.getvalue()
        self.assertIn('$25,500.00', texto)   # pagado: $21,000 + $4,500
        self.assertIn('4,700', texto)        # planta entregada

    def test_con_100_por_ciento_se_paga_completo(self):
        solicitud, pagado, _ = self.correr(100)
        self.assertEqual(pagado, solicitud.monto_aprobado)

    def test_con_menos_de_70_no_hay_segunda_ministracion(self):
        solicitud, pagado, salida = self.correr(55)
        self.assertEqual(pagado, Decimal('21000'))  # solo la primera; RO PS 8.1.9 c: procede el reintegro
        self.assertIn('Corresponde el reintegro', salida)


class BaseVisitaPlantaciones(BaseFinanzas):
    """Solicitudes de Plantaciones en dictamen y cómo registrar su visita de campo."""
    programa = 'plantaciones'

    def setUp(self):
        from registro.models import Convocatoria
        super().setUp()
        self.convocatoria_ps = Convocatoria.objects.create(
            programa=self.solicitud.convocatoria.programa, texto='Visitas', fecha_apertura=self.hoy - timedelta(days=5),
            fecha_clausura=self.hoy + timedelta(days=30))

    def en_dictamen(self, tipo_persona='Propietario', **datos):
        s = Solicitud(
            convocatoria=self.convocatoria_ps, tipo_persona=tipo_persona, nombres='Visita', primer_apellido='Campo',
            telefono='7220000000', correo=f'visita{Solicitud.objects.count()}@correo.mx', delegacion='Toluca',
            datos_programa={'concepto': 'plantacion', 'superficie': 3, 'plantacionMaderable': 3, **datos},
        )
        s.full_clean()
        s.save()
        self.assertEqual(self.client.post(f'/api/expedientes/{s.id}/aceptar/').status_code, 200)
        return s

    def visita(self, s, hectareas, cuadros, respuestas=None, **extra):
        import json

        from aprobacion.tests_restauracion import foto, geojson
        concepto = s.datos_programa['concepto']
        respuestas = respuestas or {'SELECCION': {'a': True, 'b': True, 'e': True}, 'PRIORIZACION': {'a': True, 'd': False}}
        if concepto != 'plantacion':
            respuestas['SELECCION'].setdefault('f', True)
        if concepto == 'navideno':
            respuestas['SELECCION'].setdefault('i', True)
        return self.client.post('/api/diagnosticos/registrar/', {
            'solicitud': s.id, 'fecha_visita': self.hoy.isoformat(), 'tecnico': 'Ing. Campo', 'zona_climatica': 'TEMPLADA',
            'tipo_vegetacion': 'Agrícola', 'cobertura_arborea': '5', 'respuestas': json.dumps(respuestas),
            'superficies': json.dumps({concepto: hectareas}), 'archivo_poligono': geojson(*cuadros), 'fotos': [foto()],
            'desviaciones': 'Se midió menos superficie apta.', **extra,
        }, format='multipart')


class VisitaYDictamenPlantacionesTests(BaseVisitaPlantaciones):
    """HU-2.2-02 y HU-2.3-01 en Plantaciones (RO PS 10.1 c y f): visita de campo, dictamen técnico y puntaje."""

    def tecnico(self, s, resultado='FAVORABLE', **priorizacion):
        evaluacion = {'SELECCION': {'g': True},
                      'PRIORIZACION': {'b': True, 'c': False, 'e': True, 'f': True, 'h': True, **priorizacion}}
        return self.client.post('/api/dictamenes/', {
            'solicitud': s.id, 'tipo': 'TECNICO', 'resultado': resultado, 'observaciones': 'Revisado.',
            'evaluacion': evaluacion}, format='json')

    def test_la_guia_trae_el_concepto_y_la_lista_de_campo(self):
        guia = self.client.get(f'/api/diagnosticos/guia/?solicitud={self.en_dictamen().id}').data
        self.assertEqual(guia['conceptos'][0]['concepto'], 'plantacion')
        self.assertEqual([c['numero'] for c in guia['listas'][0]['criterios']], ['a', 'b', 'e'])  # sin f: no es mantenimiento
        self.assertEqual(guia['maximo_poligonos'], 5)  # RO 7.2, criterio general 2: más de 1 ha

    def test_el_monto_y_la_planta_salen_de_la_superficie_verificada(self):
        s = self.en_dictamen()
        r = self.visita(s, 2, [(-99.70, 19.30, 0.0025)])  # un cuadro de ~6.5 ha; solo 2 ha aptas de las 3 pedidas
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['resultado'], 'FACTIBLE')
        s = Solicitud.objects.get(pk=s.pk)
        self.assertEqual(s.apoyo['total'], 20_000)        # 2 ha × $10,000 (RO 7.2)
        self.assertEqual(s.planta['maximo'], 2_200)       # 2 ha maderables × 1,100
        self.assertEqual(self.visita(s, 4, [(-99.70, 19.30, 0.0025)]).status_code, 400)  # no más de lo que pidió

    def test_sin_visita_no_hay_dictamen_tecnico_y_sin_tecnico_no_es_factible(self):
        s = self.en_dictamen()
        self.assertIn('Diagnóstico Técnico', str(self.tecnico(s).data))
        self.assertEqual(self.visita(s, 3, [(-99.60, 19.30, 0.0025)]).status_code, 200)
        r = self.tecnico(s)
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Decimal(r.data['puntaje']), Decimal('66.67'))  # a, b, e, h de 6 que aplican (RO 8.1.2)
        s.refresh_from_db()
        self.assertEqual(s.estado, Solicitud.Estado.EN_DICTAMEN)  # falta el dictamen jurídico (RO 10.1 f)

    def test_superficie_fuera_del_rango_del_concepto_no_es_factible(self):
        s = self.en_dictamen()
        r = self.visita(s, '0.8', [(-99.50, 19.30, 0.0025)])  # el concepto I pide al menos 1 ha
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE', r.data)
        self.assertIn('c)', r.data['motivos'][0])
        self.assertIn('debe ser desfavorable', str(self.tecnico(s).data))
        self.assertEqual(self.tecnico(s, 'DESFAVORABLE').status_code, 201)

    def test_maximo_de_poligonos_por_superficie(self):
        seis = [(-99.40 + i * 0.01, 19.30, 0.0012) for i in range(6)]  # seis polígonos de ~1.5 ha
        r = self.visita(self.en_dictamen(), 3, seis)
        self.assertEqual(r.data['resultado'], 'NO_FACTIBLE', r.data)
        self.assertIn('máximo de polígonos', r.data['motivos'][0])
        # RO 7.2, criterio general 2: la limitante no aplica a núcleos agrarios
        otros = [(-99.40 + i * 0.01, 19.40, 0.0012) for i in range(6)]
        self.assertEqual(self.visita(self.en_dictamen('Núcleo Agrario'), 3, otros).data['resultado'], 'FACTIBLE')

    def test_el_dictamen_juridico_pide_su_lista_y_no_es_favorable_con_un_no(self):
        s = self.en_dictamen()
        tabla = self.client.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={s.id}').data['tablas'][0]
        self.assertNotIn('REG', [c['numero'] for c in tabla['criterios']])  # la constancia es del concepto III
        respuestas = {c['numero']: True for c in tabla['criterios']}

        def juridico(**cambios):
            return self.client.post('/api/dictamenes/', {
                'solicitud': s.id, 'tipo': 'JURIDICO', 'resultado': 'FAVORABLE', 'observaciones': 'Revisado.',
                'evaluacion': {'JURIDICA': {**respuestas, **cambios}}}, format='json')
        self.assertIn('debe ser desfavorable', str(juridico(VIIIb=False).data))  # litigio: inelegible VIII
        self.assertEqual(juridico().status_code, 201)


class ListadoDeIncumplidasTests(BaseFinanzas):
    """RO PS 8.1.9 (últimos párrafos) · Salir del Listado de Personas Beneficiarias Incumplidas: devolución,
    escrito libre y acuerdo del Comité (HU-4.2-01)."""
    programa = 'plantaciones'

    def setUp(self):
        super().setUp()
        primera = self.asignar('70-30').data[0]['id']
        self.assertEqual(self.preparar(primera).status_code, 200)
        self.assertEqual(self.pagar(primera).status_code, 200)
        r = self.client.post('/api/reintegros/', {
            'solicitud': self.solicitud.id, 'causa': 'INCUMPLIMIENTO', 'motivo': 'Plantó menos del 70%.', 'importe': '1000',
            'banco': 'Banamex', 'clabe': '002010077777777771', 'titular': 'PROBOSQUE', 'bloqueo': 'true',
            'determinacion': pdf('acuerdo.pdf'), 'soportes': [pdf('acta.pdf')]}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        self.reintegro = r.data['id']

    def paso(self, ruta, **datos):
        return self.client.post(f'/api/reintegros/{self.reintegro}/{ruta}/', datos, format='multipart')

    def test_con_adeudo_no_procede_la_salida(self):
        r = self.paso('solicitar-exclusion', escrito=pdf('escrito.pdf'))
        self.assertEqual(r.status_code, 400)
        self.assertIn('con adeudo no procede', str(r.data))

    def test_devolucion_escrito_y_acuerdo_del_comite_quitan_el_bloqueo(self):
        from .models import bloqueo_de
        s = self.solicitud
        r = self.paso('devolucion', devuelto_el=self.hoy.isoformat(), comprobante=pdf('deposito.pdf'))
        self.assertEqual((r.status_code, r.data['situacion']), (200, 'DEVUELTO'), r.data)
        self.assertIsNotNone(bloqueo_de(s.correo, s.nombres, s.primer_apellido))  # devolver no basta
        self.assertEqual(self.paso('resolver-exclusion', aprobada='true', acuerdo=pdf('acuerdo.pdf')).status_code, 400)
        self.assertEqual(self.paso('solicitar-exclusion', escrito=pdf('escrito.pdf')).data['situacion'], 'EXCLUSION_SOLICITADA')
        r = self.paso('resolver-exclusion', aprobada='true', acuerdo=pdf('acuerdo.pdf'))
        self.assertEqual((r.data['situacion'], r.data['bloqueo']), ('EXCLUIDA', False), r.data)
        self.assertIsNone(bloqueo_de(s.correo, s.nombres, s.primer_apellido))
        self.assertIn('EXCLUSION_RESUELTA', self.eventos())

    def test_si_el_comite_no_aprueba_el_bloqueo_continua(self):
        self.paso('devolucion', devuelto_el=self.hoy.isoformat(), comprobante=pdf('deposito.pdf'))
        self.paso('solicitar-exclusion', escrito=pdf('escrito.pdf'))
        r = self.paso('resolver-exclusion', aprobada='false', acuerdo=pdf('acuerdo.pdf'))
        self.assertEqual((r.data['situacion'], r.data['bloqueo']), ('DEVUELTO', True), r.data)
        # puede volver a pedirlo con otro escrito
        self.assertEqual(self.paso('solicitar-exclusion', escrito=pdf('escrito2.pdf')).status_code, 200)


class AvisosYPlazosPlantacionesTests(BaseFinanzas):
    """Avisos y plazos que no bloquean pero quedan escritos en el historial."""
    programa = 'plantaciones'

    def test_un_dictamen_desfavorable_avisa_por_correo_a_la_persona(self):
        from django.core import mail

        from registro.models import Convocatoria
        convocatoria = Convocatoria.objects.create(
            programa=self.solicitud.convocatoria.programa, texto='Avisos', fecha_apertura=self.hoy - timedelta(days=5),
            fecha_clausura=self.hoy + timedelta(days=30))
        s = Solicitud(convocatoria=convocatoria, tipo_persona='Propietario', nombres='Sin', primer_apellido='Papeles',
                      telefono='7220000000', correo='sin.papeles@correo.mx', delegacion='Toluca',
                      datos_programa={'concepto': 'plantacion', 'superficie': 3})
        s.full_clean()
        s.save()
        self.client.post(f'/api/expedientes/{s.id}/aceptar/')
        tabla = self.client.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={s.id}').data['tablas'][0]
        respuestas = {c['numero']: True for c in tabla['criterios']} | {'VII': False}
        r = self.client.post('/api/dictamenes/', {
            'solicitud': s.id, 'tipo': 'JURIDICO', 'resultado': 'DESFAVORABLE', 'observaciones': 'No acredita la posesión.',
            'evaluacion': {'JURIDICA': respuestas}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        s.refresh_from_db()
        self.assertEqual(s.estado, Solicitud.Estado.NO_FACTIBLE)
        self.assertIn('NO_FACTIBLE_NOTIFICADO', [h.get('evento') for h in s.historial])
        self.assertIn('No acredita la posesión.', mail.outbox[-1].body)

    def test_limite_para_firmar_el_contrato(self):
        from datetime import date
        self.solicitud.fecha_aprobacion_comite = None
        self.assertIsNone(self.solicitud.fecha_limite_firma)  # sin publicación de resultados no corre el plazo
        self.solicitud.fecha_aprobacion_comite = date(2026, 3, 2)  # lunes
        self.assertEqual(self.solicitud.fecha_limite_firma, date(2026, 3, 16))  # 10 días hábiles (RO 8.1.9 b, d)
