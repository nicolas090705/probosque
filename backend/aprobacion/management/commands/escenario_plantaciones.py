# Escenario completo de Plantaciones Sustentables (PS): una solicitud recorre TODO el trámite usando la API real,
# igual que lo haría React, y en el camino se comprueba que las reglas de las RO PS 2026 detienen lo que no cumple:
#   registro → cotejo → visita de campo → dictamen técnico (puntaje) → dictamen jurídico →
#   listado → contrato → firma del beneficiario →
#   datos bancarios → formalización → vale y entrega de planta → 1ª ministración (70%) → informe final →
#   verificación final en campo → 2ª ministración (30% o la parte proporcional).
# Sirve para revisar el flujo contra las historias de usuario y ver cómo se suman los montos.
#
#   docker compose exec backend python manage.py escenario_plantaciones                  (85% ejecutado: ajuste)
#   docker compose exec backend python manage.py escenario_plantaciones --ejecutado 100  (se paga completo)
#   docker compose exec backend python manage.py escenario_plantaciones --ejecutado 55   (no hay 2ª: reintegro)
#
# Reutiliza los pasos del escenario de Restauración (escenario_completo): solo cambia lo propio de Plantaciones.
# Cada corrida agrega un expediente nuevo con correo @datos-prueba.mx; no borra nada.
import json
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import CommandError
from django.utils import timezone
from rest_framework.test import APIClient

from aprobacion.comite import sesion_de_prueba
from registro.geo import leer_poligono_subido
from registro.management.commands.datos_prueba import SOLICITUDES, clabe_de_prueba
from registro.models import Convocatoria, Programa, Solicitud
from registro.plazos import ultimo_dia_habil_de_septiembre

from .escenario_completo import Command as EscenarioRestauracion, contestar_todo, foto, pdf, predio_geojson

PROGRAMA = 'plantaciones'
CLABE = clabe_de_prueba('01218000099988866')
# Concepto I con 3 ha: 2 maderables y 1 navideña → $30,000 ($21,000 y $9,000) y de 4,200 a 4,700 plantas (RO 7.2)
DATOS = {'concepto': 'plantacion', 'superficie': 3, 'superficieTotal': 3, 'plantacionMaderable': 2,
         'plantacionNavidena': 1, 'beneficiadoOtroPrograma': 'No', 'clabe': CLABE}

TEXTO_CONVOCATORIA = 'Escenario completo (comando escenario_plantaciones)'


class Command(EscenarioRestauracion):
    help = 'Recorre un expediente de Plantaciones Sustentables de principio a fin por la API y muestra los montos.'
    datos = DATOS
    prefijo = f'escenario-{PROGRAMA}'  # correo de las solicitudes que crea el comando
    texto_convocatoria = TEXTO_CONVOCATORIA

    def etapa(self, clave):
        """Marca hasta dónde llegó el expediente. Aquí no hace nada; datos_ps se detiene en la que le piden."""

    def crear_convocatoria(self, hoy):
        return Convocatoria.objects.create(
            programa=Programa.objects.get(clave=PROGRAMA), texto=self.texto_convocatoria,
            fecha_apertura=hoy - timedelta(days=30), fecha_clausura=hoy + timedelta(days=60),
        )

    def sesion(self):
        return sesion_de_prueba(PROGRAMA)

    def add_arguments(self, parser):
        parser.add_argument('--ejecutado', type=Decimal, default=Decimal(85),
                            help='Porcentaje de la superficie que el técnico encuentra trabajada (por omisión 85).')

    def handle(self, *args, **opciones):
        settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'  # los correos no llenan la consola
        logging.getLogger('django.request').setLevel(logging.CRITICAL)  # los 400 ya los explica cada paso
        self.stdout.write(self.style.MIGRATE_HEADING(f'=== {Programa.objects.get(clave=PROGRAMA).nombre} ==='))
        try:
            r = self.recorrer(opciones['ejecutado'])
        except CommandError as error:
            self.stdout.write(self.style.ERROR(f'  ✗ Se detuvo: {error}'))
            self.stdout.write('Resumen: terminado: NO (ver arriba)')
            return
        finally:
            self.cerrar_convocatorias()
        self.stdout.write(self.style.SUCCESS(
            f"Resumen: {r['folio']} · aprobado ${r['aprobado']:,.2f} · apoyo final ${r['final']:,.2f} · "
            f"pagado ${r['pagado']:,.2f} · {r['cierre']} · terminado: sí"))

    def cerrar_convocatorias(self):
        """Cada corrida usa su propia convocatoria (un listado se aprueba una sola vez). Al terminar se cierra el
        registro para que el portal no muestre varias convocatorias de Plantaciones abiertas a la vez."""
        ayer = timezone.localdate() - timedelta(days=1)
        Convocatoria.objects.filter(texto=self.texto_convocatoria, fecha_clausura__gt=ayer).update(fecha_clausura=ayer)

    def regla(self, texto, respuesta):
        """Un paso que las RO NO permiten: la API debe contestar 400. Se muestra el motivo, como lo vería React."""
        if respuesta.status_code != 400:
            raise CommandError(f'{texto}: se esperaba un rechazo y la API contestó HTTP {respuesta.status_code}')
        motivo = ' '.join(str(m) for valor in respuesta.data.values() for m in (valor if isinstance(valor, list) else [valor]))
        self.stdout.write(f'  ✓ Regla comprobada · {texto}')
        self.stdout.write(f'      el sistema contesta: {motivo}')

    def recorrer(self, ejecutado=Decimal(85)):
        hoy = timezone.localdate()
        host = 'testserver' if 'testserver' in settings.ALLOWED_HOSTS else 'localhost'
        api = APIClient(HTTP_HOST=host)  # personal de PROBOSQUE (la API no pide sesión)
        beneficiario = APIClient(HTTP_HOST=host)  # con el token de su cuenta

        # 1. Convocatoria propia y solicitud con su polígono (HU-1.2-01 y HU-1.3-01)
        convocatoria = self.crear_convocatoria(hoy)
        base = next(s for s in SOLICITUDES if s['programa'] == PROGRAMA)
        n = Solicitud.objects.filter(correo__startswith=self.prefijo).count() + 1
        correo = f'{self.prefijo}-{n}@datos-prueba.mx'
        solicitud = Solicitud(
            convocatoria=convocatoria, tipo_persona=base.get('tipo_persona', 'Núcleo Agrario'),
            nombres=base['nombres'], primer_apellido=base['primer_apellido'],
            segundo_apellido=base.get('segundo_apellido', ''), telefono='7221234567', correo=correo,
            delegacion=base['delegacion'], municipio=base['municipio'], datos_programa={**base['datos'], **self.datos},
        )
        solicitud.full_clean()  # aquí se revisan el concepto y su superficie mínima y máxima (RO PS 7.2)
        solicitud.save()
        solicitud.poligono = leer_poligono_subido(predio_geojson(solicitud.id + 5000))  # lejos de los de Restauración
        solicitud.ubicacion = solicitud.poligono.centroid
        solicitud.save(update_fields=['poligono', 'ubicacion'])
        sid = solicitud.id
        apoyo, planta = solicitud.apoyo, solicitud.planta
        monto = Decimal(str(apoyo['total']))
        self.stdout.write(f'  ✓ Solicitud registrada: {solicitud.folio} ({correo})')
        # Documentos de la Solicitud Única (los sube el portal con el formulario); el cierre revisa que estén
        for tipo in ('identificacionOficial', 'curp', 'registroPersona', 'acreditaPropiedad'):
            respuesta = api.post('/api/documentos/', {'solicitud': sid, 'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')},
                                 format='multipart')
            if respuesta.status_code != 201:
                raise CommandError(f'Documento {tipo}: HTTP {respuesta.status_code} {getattr(respuesta, "data", "")}')
        self.stdout.write('  ✓ Documentos de la Solicitud Única')
        self.stdout.write(f"    {apoyo['conceptos'][0]['modalidad']} → ${monto:,.2f} "
                          f"(${apoyo['primera']:,.2f} y ${apoyo['segunda']:,.2f}); "
                          f"planta: de {planta['minimo']:,} a {planta['maximo']:,} piezas")
        self.etapa('REGISTRADA')

        # 2. Cotejo en ventanilla (HU-2.1-01)
        self.paso('Ventanilla acepta el expediente', api.post(f'/api/expedientes/{sid}/aceptar/'))
        self.etapa('EN_DICTAMEN')

        # 3. Visita de campo del técnico de la Delegación: poligonal, lista Sí/No, fotos y desviaciones (HU-2.2-02)
        self.regla('el dictamen técnico no se emite sin la visita de campo', api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'TECNICO', 'resultado': 'FAVORABLE', 'evaluacion': {}}, format='json'))
        guia = self.paso('Guía de la visita de campo', api.get(f'/api/diagnosticos/guia/?solicitud={sid}'))
        campo = contestar_todo(guia['listas'])
        campo['PRIORIZACION']['d'] = False  # primera vez que participa: no hubo una plantación anterior afectada
        d = self.paso('Diagnóstico técnico de campo', api.post('/api/diagnosticos/registrar/', {
            'solicitud': sid, 'fecha_visita': hoy.isoformat(), 'tecnico': 'Ing. de campo (escenario)',
            'zona_climatica': 'TEMPLADA', 'tipo_vegetacion': 'Terreno agrícola en descanso', 'cobertura_arborea': '5',
            'observaciones': 'Terreno apto para la plantación.',
            'desviaciones': 'La poligonal medida es mayor que la superficie solicitada; se apoya solo lo pedido.',
            **({'sobrevivencia': '70'} if self.datos['concepto'] == 'mantenimiento' else {}),  # concepto II
            'respuestas': json.dumps(campo),
            'superficies': json.dumps({c['concepto']: float(c['pedidas']) for c in guia['conceptos']}),
            'archivo_poligono': predio_geojson(sid + 5000), 'fotos': [foto()],
        }, format='multipart'))
        self.stdout.write(f"    resultado {d['resultado']}, {d['superficie_verificada']} ha verificadas, "
                          f"coincidencia con lo declarado {d['coincidencia']}%")
        self.etapa('VISITADA')

        # 4. Dictamen técnico con el puntaje de priorización (HU-2.3-01, RO 8.1.2) y dictamen jurídico (HU-2.4-01)
        ev = self.paso('Lista del dictamen técnico', api.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={sid}'))
        respuestas = contestar_todo(ev['tablas'])
        respuestas['PRIORIZACION']['c'] = False  # no fue persona beneficiaria en años anteriores
        d = self.paso('Dictamen técnico favorable', api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'TECNICO', 'resultado': 'FAVORABLE', 'observaciones': 'Cumple los criterios.',
            'evaluacion': respuestas}, format='json'))
        cumplidos = sum(1 for v in d['evaluacion']['PRIORIZACION'].values() if v)
        self.stdout.write(f"    puntaje de priorización {d.get('puntaje')} "
                          f"({cumplidos} de {len(d['evaluacion']['PRIORIZACION'])} criterios del 8.1.2)")
        ev = self.paso('Lista del dictamen jurídico', api.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={sid}'))
        self.paso('Dictamen jurídico favorable', api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'JURIDICO', 'resultado': 'FAVORABLE', 'observaciones': 'Documentación en orden.',
            'evaluacion': contestar_todo(ev['tablas'])}, format='json'))
        self.etapa('DICTAMINADA')

        # 6. Listado definitivo: el monto es tarifa × superficie; el Comité no puede aprobar otro (RO PS 7.2)
        def listado(cantidad):
            return api.post('/api/listados/aprobar/', {
                'convocatoria': convocatoria.id, 'techo': str(cantidad), 'comprometido': str(cantidad), 'disponible': '0',
                'filas': [{'id': sid, 'folio': solicitud.folio, 'monto': float(cantidad), 'resultado': 'APROBADA', 'restante': 0,
                           'nombre': f'{solicitud.nombres} {solicitud.primer_apellido}'}],
                'aprobadas': [{'solicitud': sid, 'monto': str(cantidad)}],
                'sesion': self.sesion(),  # RO PS 9.4.2: el listado se aprueba en sesión del Comité
            }, format='json')
        self.regla(f'el Comité no aprueba un monto distinto (${monto + 5000:,.2f})', listado(monto + 5000))
        self.paso(f'Comité aprueba el listado (${monto:,.2f})', listado(monto))
        # El folio de proyecto lo asigna el servidor, consecutivo por programa y año (PS-2026-P001, P002...)
        solicitud.refresh_from_db()
        folio_proyecto = solicitud.folio_proyecto
        self.stdout.write(f'    folio de proyecto {folio_proyecto}')
        self.etapa('APROBADA')

        # 7. Contrato (HU-2.7-01), firma con botón (HU-2.8-01) y datos bancarios (HU-2.9-01)
        token = self.paso('Beneficiario crea su cuenta', api.post('/api/cuentas/beneficiarios/registrar/', {
            'folio': solicitud.folio, 'correo': correo, 'clave': 'probosque2026'}, format='json'))['token']
        beneficiario.credentials(HTTP_AUTHORIZATION=f'Token {token}')
        self.paso('Jurídica genera el contrato', api.post('/api/contratos/generar/', {
            'solicitud': sid, 'superficie': str(self.datos['superficie']), 'fundamento': 'Reglas de Operación vigentes.'}, format='json'))
        self.paso('Jurídica valida el contrato', api.post('/api/contratos/validar/', {
            'solicitud': sid, 'validado': True}, format='json'))
        self.paso('Comité envía el contrato de adhesión', api.post(f'/api/expedientes/{sid}/enviar-contrato/', {
            'contrato': pdf('contrato.pdf'), 'numero': f'CA-{folio_proyecto}', 'folio_proyecto': folio_proyecto,
        }, format='multipart'))
        self.etapa('POR_FIRMAR')
        firma = self.paso('Beneficiario firma en línea su contrato', beneficiario.post('/api/firma-contrato/firmar/', {
            'acepto': True, 'como': 'TITULAR'}, format='json'))
        self.stdout.write(f"    huella SHA-256 {firma['huella'][:16]}…")
        self.paso('Beneficiario captura su CLABE', beneficiario.post('/api/cuentas-bancarias/mia/', {
            'clabe': CLABE, 'titular': base['nombres'], 'banco': 'Banamex', 'estado_cuenta': pdf('estado_cuenta.pdf'),
        }, format='multipart'))

        # 8. Formalización: las actividades terminan a más tardar el último día hábil de septiembre (RO PS 7.2, criterio 5)
        tope = ultimo_dia_habil_de_septiembre(hoy)

        def formalizar(fecha):
            return api.post('/api/formalizaciones/registrar/', {
                'solicitud': sid, 'firmado_el': hoy.isoformat(),
                'fecha_limite_obligaciones': fecha.isoformat()}, format='multipart')
        self.regla('la fecha límite no pasa del último día hábil de septiembre', formalizar(tope + timedelta(days=15)))
        self.paso(f'Comité formaliza el contrato (obligaciones hasta el {tope:%d/%m/%Y})', formalizar(tope))
        self.etapa('FORMALIZADA')

        # 9. Vale y entrega de planta: sale del inventario del vivero y no ampara más que la tabla "Apoyos por
        #    hectárea" (HU-3.3-01, RO PS 7.2)
        existencia = self.paso('Vivero registra la planta que tiene', api.post('/api/existencias-planta/', {
            'vivero': 'Vivero Metepec (escenario)', 'especie': 'Pinus greggii', 'cantidad': planta['maximo'] + 1}, format='json'))

        def vale(cantidad):
            return api.post('/api/vales-planta/', {
                'solicitud': sid, 'existencia': existencia['id'], 'cantidad': cantidad}, format='multipart')
        self.regla(f"el vale no ampara más de {planta['maximo']:,} plantas", vale(planta['maximo'] + 1))
        emitido = self.paso(f"Vivero emite el vale por {planta['maximo']:,} plantas", vale(planta['maximo']))
        self.paso('Vivero entrega la planta', api.post(
            f"/api/vales-planta/{emitido['id']}/entregar/", {'entregado_el': hoy.isoformat()}, format='multipart'))
        self.etapa('CON_PLANTA')

        # 10. Primera ministración: 70% después de la firma (HU-4.1-01 a 4.1-04)
        esquemas = self.paso('Esquemas de pago de las RO', api.get(f'/api/ministraciones/esquemas/?solicitud={sid}'))
        primera, segunda = self.paso(f"Comité asigna el esquema {esquemas[0]['clave']}", api.post(
            '/api/ministraciones/asignar/', {'solicitud': sid, 'esquema': esquemas[0]['clave']}, format='json'))
        self.pagar(api, sid, primera, hoy)
        self.etapa('PRIMERA_PAGADA')
        self.confirmar(beneficiario, primera)

        # 11. Informe final (aviso de término) y verificación final en campo de la Delegación (HU-3.1-01 y HU-3.2-01)
        self.regla('la Delegación no emite el oficio de la segunda sin la verificación final', api.post(
            f"/api/ministraciones/{segunda['id']}/soportes/",
            {'tipo': 'OFICIO_DELEGACION', 'archivo': pdf('oficio.pdf')}, format='multipart'))
        self.regla('la segunda ministración no se turna sin la verificación final',
                   api.post(f"/api/ministraciones/{segunda['id']}/turnar/"))
        self.informe_final(beneficiario)
        cumple = ejecutado >= 70
        self.paso(f'Delegación registra la verificación final: {float(ejecutado):g}% ejecutado', api.post('/api/inspecciones/', {
            'solicitud': sid, 'modalidad': 'CAMPO', 'obligacion': 'FINAL', 'fecha': hoy.isoformat(),
            'resultado': 'CUMPLE' if cumple else 'NO_CUMPLE', 'porcentaje_ejecutado': str(ejecutado),
            'planta_distribuida': 'true', 'formato': pdf('FO-PB-509-A.pdf'),
            'observaciones': '' if ejecutado == 100 else (
                f'Se plantó el {float(ejecutado):g}% de la superficie: la sequía retrasó los trabajos.'),
        }, format='multipart'))

        # 12. Segunda ministración: el 30% o la parte proporcional; con menos del 70% procede el reintegro (RO PS 8.1.9 c)
        if cumple:
            self.pagar(api, sid, segunda, hoy)
            self.confirmar(beneficiario, segunda)
            cierre = 'se pagó la parte proporcional' if ejecutado < 100 else 'se pagó completo'
        else:
            self.regla('con menos del 70% no hay segunda ministración',
                       api.post(f"/api/ministraciones/{segunda['id']}/turnar/"))
            cierre = 'sin segunda ministración: corresponde el reintegro (HU-4.2-01)'

        # 13. Cierre (módulo 5): acta de verificación final firmada, expediente comprobatorio, cierre y Padrón Único.
        #     RO PS 8.2: el apoyo se da por concluido cuando se cumplió el contrato o su ajuste.
        if cumple:
            # En Plantaciones los compromisos del acta son las obligaciones del contrato (los arma el portal)
            compromisos = [
                'Estableció la plantación o su mantenimiento en la superficie del contrato o su ajuste (RO PS 7.2)',
                'La planta quedó distribuida en toda la superficie (RO PS 8.1.9 c)',
                'Entregó su informe final de actividades (RO PS 8.1.7)',
            ]
            self.paso('Delegación firma el acta de verificación final', api.post('/api/verificaciones-finales/firmar/', {
                'solicitud': sid, 'fecha': hoy.isoformat(), 'resultado': 'CUMPLE',
                'compromisos': json.dumps([{'texto': c, 'cumplido': True} for c in compromisos]),
                'firmante': 'Ing. de campo (escenario)', 'cargo': 'Personal técnico de la Delegación Regional',
            }, format='multipart'))
            expediente = self.paso('Expediente comprobatorio', api.get(f'/api/cierres/expediente/?solicitud={sid}'))
            faltan = [d['documento'] for d in expediente if not d['listo']]
            if faltan:
                raise CommandError('Expediente incompleto: ' + '; '.join(faltan))
            self.paso('Instancia Ejecutora cierra el expediente como concluido (RO PS 8.2)', api.post(
                '/api/cierres/cerrar/', {'solicitud': sid, 'resultado': 'CONCLUIDO'}, format='json'))
            self.paso('Envío de los datos finales al Padrón Único', api.post(
                '/api/cierres/padron/', {'solicitudes': [sid]}, format='json'))

        pagadas = [m for m in api.get(f'/api/ministraciones/?solicitud={sid}').data if m['estado'] == 'PAGADA']
        pagado = sum(Decimal(str(m['importe'] or m['monto'])) for m in pagadas)
        final = monto * min(ejecutado, Decimal(100)) / 100 if cumple else pagado
        self.stdout.write(f"    aprobado ${monto:,.2f} · ejecutado {float(ejecutado):g}% · apoyo final ${final:,.2f} · "
                          f"pagado ${pagado:,.2f} en {len(pagadas)} ministración(es)")
        self.stdout.write(f'    Todo queda en el expediente con pestañas: /#/expediente/{solicitud.folio}')
        return {'folio': folio_proyecto, 'aprobado': float(monto), 'final': float(final), 'pagado': float(pagado),
                'cierre': cierre}

    def soportes(self, api, m):
        for tipo in ('OFICIO_DELEGACION', 'SOLICITUD_CHEQUE'):  # RO PS 10.1 k y n
            self.paso(f"M{m['numero']}: soporte {tipo}", api.post(
                f"/api/ministraciones/{m['id']}/soportes/", {'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')}, format='multipart'))

    def confirmar(self, beneficiario, m):
        self.paso(f"M{m['numero']}: la persona beneficiaria confirma que recibió el pago", beneficiario.post(
            f"/api/ministraciones/{m['id']}/confirmar/", {'recibida': True}, format='json'))

    def pagar(self, api, sid, m, hoy):
        """Soportes → turno (Área responsable) → pago (Finanzas) → aviso (Ventanilla)."""
        self.soportes(api, m)
        self.paso(f"M{m['numero']}: el Área responsable la turna", api.post(f"/api/ministraciones/{m['id']}/turnar/"))
        actual = api.get(f'/api/ministraciones/?solicitud={sid}').data
        importe = next(x['monto'] for x in actual if x['id'] == m['id'])  # la 2ª viene ajustada a lo ejecutado
        self.paso(f"M{m['numero']}: Finanzas paga ${Decimal(importe):,.2f}", api.post(
            f"/api/ministraciones/{m['id']}/pagar/", {
                'forma_pago': 'TRANSFERENCIA', 'importe': importe, 'referencia': f'RASTREO-{sid}-{m["numero"]}',
                'pagada_el': hoy.isoformat(), 'comprobante': pdf('comprobante.pdf')}, format='multipart'))
        self.paso(f"M{m['numero']}: Ventanilla avisa que hay dinero", api.post(f"/api/ministraciones/{m['id']}/notificar/"))
