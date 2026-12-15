# Escenario completo de Restauración Hidrológico-Forestal (RHF): una solicitud recorre TODO el trámite usando
# la API real, igual que lo haría React:
#   registro → cotejo → visita de campo → dictámenes → listado → contrato → firma del
#   beneficiario → datos bancarios → formalización → reporte → 1ª ministración → aviso de término (informe final)
#   → verificación final en campo → 2ª ministración (ajustada si se trabajó menos del 100%) → cierre → Padrón.
# Sirve para revisar el flujo de las RO de RHF y ver cómo se suman los montos.
#
#   docker compose exec backend python manage.py escenario_completo
#   docker compose exec backend python manage.py escenario_completo --porcentaje 85   (ajuste, RO RHF 7.2 y 10.1 u)
#
# Analogía con Node: es como un script de "supertest" que llama a la API paso por paso, pero sobre la base real.
# Crea su propia convocatoria ("Escenario completo") para no tocar los listados de las demás. Los correos son
# @datos-prueba.mx, como los de datos_prueba. Cada corrida agrega un expediente nuevo; no borra nada.
import json
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from rest_framework.test import APIClient

from aprobacion.comite import sesion_de_prueba
from registro.geo import leer_poligono_subido
from registro.management.commands.datos_prueba import SOLICITUDES, clabe_de_prueba
from registro.models import Convocatoria, Programa, Solicitud
from aprobacion.models import Formalizacion
from seguimiento.models import periodos_del_contrato

PROGRAMA = 'restauracion'
DATOS_EXTRA = {'beneficiadoOtroPrograma': 'No'}  # lo que el formulario de React agrega y datos_prueba no trae
CLABE = clabe_de_prueba('01218000099988877')
# PNG de 1×1 píxel: la "fotografía" de las visitas de campo
PNG = bytes.fromhex(
    '89504e470d0a1a0a0000000d4948445200000001000000010806000000'
    '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082'
)


def pdf(nombre='documento.pdf'):
    return SimpleUploadedFile(nombre, b'%PDF-1.4\n%%EOF', content_type='application/pdf')


def foto():
    return SimpleUploadedFile('foto.png', PNG, content_type='image/png')


def predio_geojson(n):
    """Un cuadro de ~9 ha cerca de Amecameca, recorrido según n para que no se encime con otros predios
    (la regla de sobreposiciones, RO RHF 8.1.9 b, rechazaría dos solicitudes en el mismo terreno)."""
    x, y, lado = -98.80 + (n % 50) * 0.004, 19.10 + (n // 50) * 0.004, 0.0028
    anillo = [[x, y], [x + lado, y], [x + lado, y + lado], [x, y + lado], [x, y]]
    texto = json.dumps({'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Polygon', 'coordinates': [anillo]}}]})
    return SimpleUploadedFile('predio.geojson', texto.encode(), content_type='application/geo+json')


def contestar_todo(tablas):
    """{tabla: {criterio: True}} respetando lo que el sistema ya contestó (automático)."""
    return {t['clave']: {c['numero']: (c['valor'] if c.get('automatico') else True) for c in t['criterios']}
            for t in tablas}


class Command(BaseCommand):
    help = 'Recorre un expediente de Restauración de principio a fin por la API y muestra los montos.'

    def add_arguments(self, parser):
        parser.add_argument('--porcentaje', type=int, default=100,
                            help='Porcentaje de la superficie asignada que se trabajó (70 a 100; menos de 70 es incumplimiento).')

    def handle(self, *args, **opciones):
        self.porcentaje = opciones.get('porcentaje', 100)
        if not 70 <= self.porcentaje <= 100:
            raise CommandError('El porcentaje va de 70 a 100: con menos no hay ajuste sino reintegro (RO RHF 8.1.9 c).')
        # Los correos (contrato, aviso de pago...) se guardan en memoria para no llenar la consola
        settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'
        logging.getLogger('django.request').setLevel(logging.CRITICAL)  # los 400 ya los explica cada paso
        self.stdout.write(self.style.MIGRATE_HEADING(f'=== {Programa.objects.get(clave=PROGRAMA).nombre} ==='))
        try:
            r = self.recorrer()
        except CommandError as error:
            self.stdout.write(self.style.ERROR(f'  ✗ Se detuvo: {error}'))
            self.stdout.write('Resumen: terminado: NO (ver arriba)')
            return
        self.stdout.write(self.style.SUCCESS(
            f"Resumen: {r['folio']} · aprobado ${r['aprobado']:,.2f} · pagado ${r['pagado']:,.2f} · terminado: sí"))

    def paso(self, texto, respuesta, esperado=(200, 201)):
        """Revisa el código HTTP: si la API rechaza el paso, se detiene y muestra el motivo (lo que vería React)."""
        if respuesta.status_code not in esperado:
            datos = getattr(respuesta, 'data', None) or respuesta.content[:300]
            raise CommandError(f'{texto}: HTTP {respuesta.status_code} {datos}')
        self.stdout.write(f'  ✓ {texto}')
        return getattr(respuesta, 'data', None)

    def recorrer(self):
        hoy = timezone.localdate()
        # En las pruebas Django solo acepta el host "testserver"; corriendo de verdad, "localhost"
        host = 'testserver' if 'testserver' in settings.ALLOWED_HOSTS else 'localhost'
        api = APIClient(HTTP_HOST=host)  # personal de PROBOSQUE (la API no pide sesión)
        beneficiario = APIClient(HTTP_HOST=host)  # con el token de su cuenta

        # 1. Convocatoria propia y solicitud con su polígono (HU-1.2-01 y HU-1.3-01)
        convocatoria = Convocatoria.objects.create(
            programa=Programa.objects.get(clave=PROGRAMA), texto='Escenario completo (comando escenario_completo)',
            fecha_apertura=hoy - timedelta(days=30), fecha_clausura=hoy + timedelta(days=60),
        )
        base = next(s for s in reversed(SOLICITUDES) if s['programa'] == PROGRAMA)
        n = Solicitud.objects.filter(correo__startswith=f'escenario-{PROGRAMA}').count() + 1
        correo = f'escenario-{PROGRAMA}-{n}@datos-prueba.mx'
        solicitud = Solicitud(
            convocatoria=convocatoria, tipo_persona=base.get('tipo_persona', 'Núcleo Agrario'),
            nombres=base['nombres'], primer_apellido=base['primer_apellido'],
            segundo_apellido=base.get('segundo_apellido', ''), telefono='7221234567', correo=correo,
            delegacion=base['delegacion'], municipio=base['municipio'],
            datos_programa={**base['datos'], **DATOS_EXTRA, 'clabe': CLABE},
        )
        solicitud.full_clean()
        solicitud.save()
        solicitud.poligono = leer_poligono_subido(predio_geojson(solicitud.id))  # uno distinto por solicitud
        solicitud.ubicacion = solicitud.poligono.centroid
        solicitud.save(update_fields=['poligono', 'ubicacion'])
        sid = solicitud.id
        self.stdout.write(f'  ✓ Solicitud registrada: {solicitud.folio} ({correo})')
        # Requisitos 1 a 6 del FO-PB-501A para un núcleo agrario (los sube React con el formulario). El cierre
        # (HU-5.1-01) revisa que el expediente los tenga.
        for tipo in ('identificacionOficial', 'curp', 'registroPersona', 'acreditaPropiedad',
                     'actaIncorporacion', 'actaRepresentantes'):
            respuesta = api.post('/api/documentos/', {'solicitud': sid, 'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')},
                                 format='multipart')
            if respuesta.status_code != 201:
                raise CommandError(f'Documento {tipo}: HTTP {respuesta.status_code} {getattr(respuesta, "data", "")}')
        self.stdout.write('  ✓ Documentos del registro (FO-PB-501A, requisitos 1 a 6)')

        # 2. Cotejo en ventanilla (HU-2.1-01)
        self.paso('Ventanilla acepta el expediente', api.post(f'/api/expedientes/{sid}/aceptar/'))

        # 3. Visita de campo del técnico de la Delegación (HU-2.2-01)
        guia = self.paso('Guía de la visita de campo', api.get(f'/api/diagnosticos/guia/?solicitud={sid}'))
        d = self.paso('Diagnóstico técnico de campo', api.post('/api/diagnosticos/registrar/', {
            'solicitud': sid, 'fecha_visita': hoy.isoformat(), 'tecnico': 'Ing. de campo (escenario)',
            'zona_climatica': 'TEMPLADA', 'tipo_vegetacion': 'Bosque de oyamel', 'cobertura_arborea': '25',
            'sobrevivencia': '80', 'observaciones': 'Sin novedad.', 'desviaciones': '',
            'respuestas': json.dumps(contestar_todo(guia['listas'])),
            'superficies': json.dumps({c['concepto']: float(c['pedidas']) for c in guia['conceptos']}),
            'archivo_poligono': predio_geojson(sid), 'fotos': [foto()],
        }, format='multipart'))
        self.stdout.write(f"    resultado {d['resultado']}, coincidencia con lo declarado {d['coincidencia']}%")

        # 4. Dictámenes técnico (HU-2.3-01) y jurídico (HU-2.4-01)
        ev = self.paso('Lista del dictamen técnico', api.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={sid}'))
        d = self.paso('Dictamen técnico favorable', api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'TECNICO', 'resultado': 'FAVORABLE', 'observaciones': 'Cumple los criterios.',
            'evaluacion': contestar_todo(ev['tablas'])}, format='json'))
        self.stdout.write(f"    puntaje {d.get('puntaje')}")
        ev = self.paso('Lista del dictamen jurídico', api.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={sid}'))
        self.paso('Dictamen jurídico favorable', api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'JURIDICO', 'resultado': 'FAVORABLE', 'observaciones': 'Documentación en orden.',
            'evaluacion': contestar_todo(ev['tablas'])}, format='json'))

        # 5. Listado definitivo (Secretaría Técnica del Comité): el monto sale de
        #    las hectáreas verificadas (RO RHF 7.2.2 y 7.2.3)
        solicitud.refresh_from_db()
        monto = Decimal(str(solicitud.apoyo['total']))
        # El folio que se manda es provisional: Django asigna el definitivo (sigue al más alto del programa y año)
        self.paso(f'Comité aprueba el listado (${monto:,.2f})', api.post('/api/listados/aprobar/', {
            'convocatoria': convocatoria.id, 'techo': str(monto), 'comprometido': str(monto), 'disponible': '0',
            'filas': [], 'aprobadas': [{'solicitud': sid, 'folio_proyecto': f'{solicitud.folio}-E', 'monto': str(monto)}],
            'sesion': sesion_de_prueba(PROGRAMA),  # RO 9.4.2: sesión del Comité con quórum
        }, format='json'))
        solicitud.refresh_from_db()
        folio_proyecto = solicitud.folio_proyecto
        self.stdout.write(f'    folio de proyecto {folio_proyecto}')

        # 6. Contrato (HU-2.7-01), firma en papel y formalización (HU-2.8-01), datos bancarios (HU-2.9-01)
        token = self.paso('Beneficiario crea su cuenta', api.post('/api/cuentas/beneficiarios/registrar/', {
            'folio': solicitud.folio, 'correo': correo, 'clave': 'probosque2026'}, format='json'))['token']
        beneficiario.credentials(HTTP_AUTHORIZATION=f'Token {token}')
        solicitud.refresh_from_db()
        superficie = solicitud.diagnostico.superficie_verificada()  # RO RHF 8.1.7 g: la verificada en campo
        self.paso('Jurídica genera el contrato', api.post('/api/contratos/generar/', {
            'solicitud': sid, 'superficie': str(superficie), 'fundamento': 'Reglas de Operación vigentes.'}, format='json'))
        self.paso('Jurídica valida el contrato', api.post('/api/contratos/validar/', {
            'solicitud': sid, 'validado': True}, format='json'))
        self.paso('Comité envía el contrato de adhesión', api.post(f'/api/expedientes/{sid}/enviar-contrato/', {
            'contrato': pdf('contrato.pdf'), 'numero': f'CA-{folio_proyecto}', 'folio_proyecto': folio_proyecto,
        }, format='multipart'))
        self.paso('Beneficiario captura su CLABE', beneficiario.post('/api/cuentas-bancarias/mia/', {
            'clabe': CLABE, 'titular': base['nombres'], 'banco': 'Banamex', 'estado_cuenta': pdf('estado_cuenta.pdf'),
        }, format='multipart'))
        # RO RHF 10.1 k: el beneficiario firma en papel en la Delegación; el Comité adjunta el escaneo
        self.paso('Comité formaliza el contrato firmado en papel', api.post('/api/formalizaciones/registrar/', {
            'solicitud': sid, 'firmado_el': hoy.isoformat(), 'contrato_firmado': pdf('contrato_firmado.pdf'),
            'fecha_limite_obligaciones': (hoy + timedelta(days=300)).isoformat()}, format='multipart'))

        # 7. Reportes mensuales con el formato del sistema (HU-3.1-01): uno por cada mes de cumplimiento,
        #    porque el informe final solo se recibe con todos (300 días = 10 meses = 10 reportes)
        periodos = periodos_del_contrato(Formalizacion.objects.get(solicitud_id=sid))
        for numero, periodo in enumerate(periodos, start=1):
            self.paso(f'Beneficiario envía su reporte mensual {numero} de {len(periodos)} ({periodo})',
                      beneficiario.post('/api/reportes/mios/', {
                          'tipo': 'PERIODICO', 'periodo': periodo, 'actividades': 'Obras de conservación de suelo.',
                          'archivo': pdf('reporte.pdf')}, format='multipart'))

        # 8. Ministraciones 70% y 30% (HU-4.1-01 a 4.1-04). Antes de la segunda: aviso de término (HU-3.1-01) y
        #    verificación final en campo (HU-5.2-01), que ajusta la segunda al porcentaje realizado (RO RHF 7.2)
        esquemas = self.paso('Esquemas de pago de las RO', api.get(f'/api/ministraciones/esquemas/?solicitud={sid}'))
        creadas = self.paso(f"Comité asigna el esquema {esquemas[0]['clave']}", api.post(
            '/api/ministraciones/asignar/', {'solicitud': sid, 'esquema': esquemas[0]['clave']}, format='json'))
        self.pagar(api, sid, creadas[0], hoy)
        self.informe_final(beneficiario)
        self.verificar(api, sid, hoy)
        for m in api.get(f'/api/ministraciones/?solicitud={sid}').data:
            if m['estado'] != 'PAGADA':
                self.pagar(api, sid, m, hoy)
        pagadas = [m for m in api.get(f'/api/ministraciones/?solicitud={sid}').data if m['estado'] == 'PAGADA']
        pagado = float(sum(Decimal(str(m['importe'] or m['monto'])) for m in pagadas))
        self.stdout.write(f"    aprobado ${monto:,.2f} · pagado ${pagado:,.2f} en {len(pagadas)} ministración(es)")

        # 9. Cierre del expediente (HU-5.1-01, RO RHF 8.2: concluido con el ajuste, sin certificado) y Padrón (HU-5.3-01)
        expediente = self.paso('Expediente comprobatorio', api.get(f'/api/cierres/expediente/?solicitud={sid}'))
        faltan = [p['documento'] for p in expediente if not p['listo']]
        if faltan:
            raise CommandError('Expediente incompleto: ' + '; '.join(faltan))
        self.paso('Instancia Ejecutora cierra el expediente como concluido (RO RHF 8.2)', api.post(
            '/api/cierres/cerrar/', {'solicitud': sid, 'resultado': 'CONCLUIDO'}, format='json'))
        self.paso('Envío de los datos finales al Padrón Único', api.post(
            '/api/cierres/padron/', {'solicitudes': [sid]}, format='json'))
        return {'folio': folio_proyecto, 'aprobado': float(monto), 'pagado': pagado}

    def verificar(self, api, sid, hoy):
        """La Delegación mide en campo lo trabajado y firma el acta (HU-5.2-01, RO RHF 10.1 n, t y u)."""
        guia = self.paso('Guía de la verificación final', api.get(f'/api/verificaciones-finales/guia/?solicitud={sid}'))
        trabajada = (Decimal(str(guia['superficie_asignada'])) * self.porcentaje / 100).quantize(Decimal('0.01'))
        v = self.paso(f'Delegación firma la verificación final ({trabajada} ha trabajadas)', api.post(
            '/api/verificaciones-finales/firmar/', {
                'solicitud': sid, 'fecha': hoy.isoformat(), 'resultado': 'CUMPLE', 'superficie_trabajada': str(trabajada),
                'compromisos': json.dumps([{'texto': t, 'cumplido': True} for t in guia['compromisos']]),
                'firmante': 'Ing. de campo (escenario)', 'cargo': 'Personal técnico de la Delegación Regional',
            }, format='multipart'))
        self.stdout.write(f"    {v['resultado_texto']} · segunda ministración ${Decimal(v['segunda_ministracion']):,.2f}")

    def pagar(self, api, sid, m, hoy):
        """Soportes → turno (Área Responsable del Programa) → pago (Finanzas) → aviso (Ventanilla)."""
        for tipo in ('SOLICITUD_CHEQUE', 'OFICIO_DELEGACION'):
            self.paso(f"M{m['numero']}: soporte {tipo}", api.post(
                f"/api/ministraciones/{m['id']}/soportes/", {'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')}, format='multipart'))
        self.paso(f"M{m['numero']}: Área Responsable la turna", api.post(f"/api/ministraciones/{m['id']}/turnar/"))
        actual = api.get(f'/api/ministraciones/?solicitud={sid}').data
        importe = next(x['monto'] for x in actual if x['id'] == m['id'])  # la 2ª puede venir ajustada
        self.paso(f"M{m['numero']}: Finanzas paga ${Decimal(importe):,.2f}", api.post(
            f"/api/ministraciones/{m['id']}/pagar/", {
                'forma_pago': 'TRANSFERENCIA', 'importe': importe, 'referencia': f'RASTREO-{sid}-{m["numero"]}',
                'pagada_el': hoy.isoformat(), 'comprobante': pdf('comprobante.pdf')}, format='multipart'))
        self.paso(f"M{m['numero']}: Ventanilla avisa que hay dinero", api.post(f"/api/ministraciones/{m['id']}/notificar/"))

    def informe_final(self, beneficiario):
        """El beneficiario avisa que terminó (RO RHF 10.1 t); después la Delegación verifica en campo."""
        self.paso('Beneficiario envía su informe final', beneficiario.post('/api/reportes/mios/', {
            'tipo': 'FINAL', 'actividades': 'Se terminaron las obras del contrato.', 'archivo': pdf('final.pdf'),
        }, format='multipart'))
