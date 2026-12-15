# Datos de prueba de Restauración Hidrológico-Forestal (RHF): 8 solicitudes, cada una detenida en una etapa
# distinta del trámite, para probar cada pantalla con las cuentas demo sin capturar todo a mano.
#
#   docker compose exec backend python manage.py cargar_rhf_prueba
#
# Igual que escenario_completo, todo pasa por la API real (como lo haría React), así que se aplican las mismas
# reglas: cotejo, Diagnóstico Técnico de campo, listas de criterios, listado, contrato, pagos...
#
#   Convocatoria RHF abierta sin listado aprobado (para Recepción, Diagnóstico, Dictámenes y Listados):
#     1. RECIBIDA ............ lista para el cotejo de la Ventanilla
#     2. SUBSANACION ......... con faltantes; la persona puede reemplazar documentos
#     3. EN_DICTAMEN ......... falta la visita de campo (Diagnóstico Técnico de la Delegación)
#     4. EN_DICTAMEN ......... ya con diagnóstico: faltan los dictámenes técnico y jurídico
#     5 y 6. Factibles ....... los dos dictámenes favorables: aparecen en el listado preliminar del Comité
#   Convocatoria propia "beneficiarios" (con su listado ya aprobado):
#     7. BENEFICIARIO ........ contrato enviado; falta que firme y capture su cuenta
#     8. BENEFICIARIO ........ contrato formalizado (5 meses), reporte del mes en curso y 1ª ministración pagada
#
# Correos @rhf-prueba.mx (contraseña de las cuentas de beneficiario: probosque2026). Si ya se cargaron, no hace
# nada. Todo o nada: si un paso falla, se deshace lo de la base y se muestra el motivo que daría la API.
import json
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from rest_framework.test import APIClient

from aprobacion.comite import sesion_de_prueba
from aprobacion.management.commands.escenario_completo import contestar_todo, foto, pdf, predio_geojson
from aprobacion.models import Formalizacion, Listado
from registro.management.commands.datos_prueba import datos_comunes
from registro.models import Convocatoria, Documento, Programa, Solicitud
from seguimiento.models import periodos_del_contrato

PROGRAMA = 'restauracion'
DOMINIO = 'rhf-prueba.mx'
CLAVE = 'probosque2026'
DOCUMENTOS = ('identificacionOficial', 'curp', 'registroPersona', 'acreditaPropiedad',
              'actaIncorporacion', 'actaRepresentantes')

# (etapa, tipo de persona, nombres, apellido 1, apellido 2, municipio, predio, localidad, conceptos del FO-PB-501A)
EXPEDIENTES = [
    ('RECIBIDA', 'Núcleo Agrario', 'Ejido', 'Santiago', 'Mamalhuazuca', 'Ozumba', 'Paraje Las Cruces',
     'Santiago Mamalhuazuca', {'superficieTotal': 7, 'bosquesAgua': 5, 'preservacionReforestacion2024': 2}),
    ('SUBSANACION', 'Propietario', 'Rosa María', 'Galicia', 'Pérez', 'Tlalmanalco', 'El Tejocote',
     'San Rafael', {'superficieTotal': 4, 'bosquesAgua': 4}),
    ('SIN_VISITA', 'Núcleo Agrario', 'Comunidad', 'San Juan', 'Tehuixtitlán', 'Atlautla', 'Cerro del Ombligo',
     'San Juan Tehuixtitlán',
     {'superficieTotal': 8, 'restauracionIntegral': 8, 'modalidadRestauracion': 'Modalidad dos'}),
    ('CON_VISITA', 'Poseedor', 'Juan Carlos', 'Rosas', 'Medina', 'Amecameca', 'La Joya', 'San Diego Huehuecalco',
     {'superficieTotal': 3, 'restauracionIntegral': 3, 'modalidadRestauracion': 'Modalidad uno'}),
    ('FACTIBLE', 'Núcleo Agrario', 'Ejido', 'San Pedro', 'Nexapa', 'Amecameca', 'Las Trancas', 'San Pedro Nexapa',
     {'superficieTotal': 9, 'bosquesAgua': 9}),
    ('FACTIBLE', 'Propietario', 'Guadalupe', 'Hernández', 'Soto', 'Juchitepec', 'Rancho Viejo', 'Juchitepec',
     {'superficieTotal': 6, 'bosquesAgua': 2, 'preservacionReforestacion2023': 4,
      'gruposPrioritarios': ['Mujeres o grupo de mujeres']}),
    ('CONTRATO_ENVIADO', 'Núcleo Agrario', 'Ejido', 'San Antonio', 'Zoyatzingo', 'Amecameca', 'Monte Grande',
     'San Antonio Zoyatzingo', {'superficieTotal': 8, 'bosquesAgua': 8}),
    ('EN_EJECUCION', 'Núcleo Agrario', 'Ejido', 'Santo Tomás', 'Atzingo', 'Tlalmanalco', 'El Potrero',
     'Santo Tomás Atzingo', {'superficieTotal': 7, 'bosquesAgua': 5, 'preservacionReforestacion2024': 2}),
]
BENEFICIARIAS = ('CONTRATO_ENVIADO', 'EN_EJECUCION')
EXPLICACION = {
    'RECIBIDA': 'Ventanilla Amecameca → Recepción: cotejar',
    'SUBSANACION': 'Persona → "Consultar mi solicitud": reemplazar documentos',
    'SIN_VISITA': 'Delegación → Diagnóstico Técnico: registrar la visita de campo',
    'CON_VISITA': 'Área Técnica y Jurídica → dictámenes',
    'FACTIBLE': 'Comité → Listados: listado preliminar',
    'CONTRATO_ENVIADO': 'Beneficiaria → Mis solicitudes: firmar y capturar su cuenta',
    'EN_EJECUCION': 'Beneficiaria → reportes · Comité → 2ª ministración',
}


def sin_acentos(texto):
    return texto.lower().replace(' ', '').translate(str.maketrans('áéíóúñü', 'aeiounu'))


class Command(BaseCommand):
    help = 'Carga 8 solicitudes de Restauración Hidrológico-Forestal en distintas etapas del trámite.'

    def handle(self, *args, **opciones):
        if Solicitud.objects.filter(correo__endswith=f'@{DOMINIO}').exists():
            self.stdout.write(self.style.WARNING('Los datos de prueba de Restauración ya estaban cargados; no se hizo nada.'))
            return
        settings.EMAIL_BACKEND = 'django.core.mail.backends.locmem.EmailBackend'  # no mandar correos reales
        logging.getLogger('django.request').setLevel(logging.CRITICAL)  # los 400 los explica cada paso
        host = 'testserver' if 'testserver' in settings.ALLOWED_HOSTS else 'localhost'
        self.api = APIClient(HTTP_HOST=host)  # personal de PROBOSQUE
        self.host = host
        self.hoy = timezone.localdate()

        with transaction.atomic():  # todo o nada
            abierta = self.convocatoria_abierta()
            propia = Convocatoria.objects.create(
                programa=Programa.objects.get(clave=PROGRAMA),
                texto='Convocatoria de prueba de Restauración (beneficiarios del comando cargar_rhf_prueba).',
                fecha_apertura=self.hoy - timedelta(days=60), fecha_clausura=self.hoy + timedelta(days=60),
            )
            creadas = []
            for n, expediente in enumerate(EXPEDIENTES, start=1):
                convocatoria = propia if expediente[0] in BENEFICIARIAS else abierta
                creadas.append((expediente[0], self.llevar(convocatoria, n, expediente)))
            self.aprobar_listado(propia, [s for etapa, s in creadas if etapa in BENEFICIARIAS])
            for etapa, s in creadas:
                if etapa in BENEFICIARIAS:
                    self.contratar(s, etapa)

        self.stdout.write('')
        for etapa, s in creadas:
            s.refresh_from_db()
            self.stdout.write(f'  {s.folio:<15} {s.get_estado_display():<28} {s.correo:<38} {EXPLICACION[etapa]}')
        self.stdout.write(self.style.SUCCESS(
            f'Listo: {len(creadas)} solicitudes de Restauración. Convocatoria abierta {abierta.id} y convocatoria '
            f'de beneficiarios {propia.id}. Las cuentas de beneficiario usan la contraseña "{CLAVE}".'))

    # ---------- pasos ----------

    def paso(self, texto, respuesta):
        if respuesta.status_code not in (200, 201):
            datos = getattr(respuesta, 'data', None) or respuesta.content[:300]
            raise CommandError(f'{texto}: HTTP {respuesta.status_code} {datos}')
        return getattr(respuesta, 'data', None)

    def convocatoria_abierta(self):
        """La convocatoria RHF abierta más reciente sin listado aprobado (así los factibles caen en el preliminar)."""
        aprobadas = Listado.objects.filter(aprobado_el__isnull=False).values('convocatoria_id')
        convocatoria = (Convocatoria.objects.filter(programa__clave=PROGRAMA, fecha_apertura__lte=self.hoy,
                                                    fecha_clausura__gte=self.hoy)
                        .exclude(id__in=aprobadas).order_by('-fecha_apertura', '-id').first())
        if convocatoria is None:
            convocatoria = Convocatoria.objects.create(
                programa=Programa.objects.get(clave=PROGRAMA), texto='Convocatoria de prueba de Restauración.',
                fecha_apertura=self.hoy - timedelta(days=60), fecha_clausura=self.hoy + timedelta(days=90),
            )
        return convocatoria

    def llevar(self, convocatoria, n, expediente):
        """Registra la solicitud con su polígono y documentos y la avanza hasta su etapa."""
        etapa, tipo, nombres, apellido1, apellido2, municipio, predio, localidad, conceptos = expediente
        correo = f'{sin_acentos(nombres.split()[0])}.{sin_acentos(apellido1)}{n}@{DOMINIO}'
        datos = {**datos_comunes(predio, localidad, f'0121800005555{n:04d}'), 'beneficiadoOtroPrograma': 'No',
                 **conceptos}
        if tipo == 'Núcleo Agrario':
            datos['razonSocial'] = f'{nombres} {apellido1} {apellido2}'
        s = Solicitud(
            convocatoria=convocatoria, tipo_persona=tipo, nombres=nombres, primer_apellido=apellido1,
            segundo_apellido=apellido2, telefono=f'72255{n:05d}', correo=correo, delegacion='Amecameca',
            municipio=municipio, datos_programa=datos,
        )
        s.full_clean()  # mismas reglas que el registro (superficie mínima, modalidad, suma de conceptos)
        s.save()
        sid = s.id

        # Polígono como documento del expediente (así la Ventanilla lo ve en el mapa del cotejo) y requisitos
        self.paso(f'{s.folio}: polígono', self.api.post('/api/documentos/', {
            'solicitud': sid, 'tipo': Documento.TIPO_POLIGONO, 'archivo': predio_geojson(sid)}, format='multipart'))
        for tipo_doc in DOCUMENTOS:
            self.paso(f'{s.folio}: {tipo_doc}', self.api.post('/api/documentos/', {
                'solicitud': sid, 'tipo': tipo_doc, 'archivo': pdf(f'{tipo_doc}.pdf')}, format='multipart'))
        if etapa == 'RECIBIDA':
            return s
        if etapa == 'SUBSANACION':
            self.paso(f'{s.folio}: faltantes', self.api.post(f'/api/expedientes/{sid}/rechazar/', {
                'faltantes': 'La CURP no es legible y el acta de asamblea no trae las firmas de los asistentes.',
                'notificar': False}, format='json'))
            return s

        self.paso(f'{s.folio}: cotejo', self.api.post(f'/api/expedientes/{sid}/aceptar/'))
        if etapa == 'SIN_VISITA':
            return s

        # Visita de campo (HU-2.2-01): se verifican las mismas hectáreas que pidió (así no aplica el PTRFI)
        guia = self.paso(f'{s.folio}: guía de la visita', self.api.get(f'/api/diagnosticos/guia/?solicitud={sid}'))
        self.paso(f'{s.folio}: diagnóstico', self.api.post('/api/diagnosticos/registrar/', {
            'solicitud': sid, 'fecha_visita': self.hoy.isoformat(), 'tecnico': 'Ing. Laura Pérez Ávila',
            'zona_climatica': 'TEMPLADA', 'tipo_vegetacion': 'Bosque de pino y oyamel', 'cobertura_arborea': '25',
            'sobrevivencia': '80', 'observaciones': 'El predio coincide con lo declarado.', 'desviaciones': '',
            'respuestas': json.dumps(contestar_todo(guia['listas'])),
            'superficies': json.dumps({c['concepto']: float(c['pedidas']) for c in guia['conceptos']}),
            'archivo_poligono': predio_geojson(sid), 'fotos': [foto()],
        }, format='multipart'))
        if etapa == 'CON_VISITA':
            return s

        # Dictámenes técnico (HU-2.3-01) y jurídico (HU-2.4-01) favorables → factible
        ev = self.paso(f'{s.folio}: lista técnica', self.api.get(f'/api/dictamenes/evaluacion-tecnica/?solicitud={sid}'))
        self.paso(f'{s.folio}: dictamen técnico', self.api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'TECNICO', 'resultado': 'FAVORABLE',
            'observaciones': 'Cumple los criterios de selección (RO RHF 8.1.1.1).',
            'evaluacion': contestar_todo(ev['tablas'])}, format='json'))
        ev = self.paso(f'{s.folio}: lista jurídica', self.api.get(f'/api/dictamenes/evaluacion-juridica/?solicitud={sid}'))
        self.paso(f'{s.folio}: dictamen jurídico', self.api.post('/api/dictamenes/', {
            'solicitud': sid, 'tipo': 'JURIDICO', 'resultado': 'FAVORABLE',
            'observaciones': 'La documentación legal acredita la propiedad o posesión del predio.',
            'evaluacion': contestar_todo(ev['tablas'])}, format='json'))
        return s

    def aprobar_listado(self, convocatoria, solicitudes):
        """El Comité aprueba el listado definitivo de la convocatoria propia (HU-2.5-01)."""
        aprobadas, total = [], Decimal(0)
        for s in solicitudes:
            s.refresh_from_db()
            monto = Decimal(str(s.apoyo['total']))  # sale de las hectáreas verificadas en campo
            total += monto
            aprobadas.append({'solicitud': s.id, 'folio_proyecto': f'{s.folio}-P', 'monto': str(monto)})
        self.paso('Listado de beneficiarios', self.api.post('/api/listados/aprobar/', {
            'convocatoria': convocatoria.id, 'techo': str(total), 'comprometido': str(total), 'disponible': '0',
            'filas': [], 'aprobadas': aprobadas, 'sesion': sesion_de_prueba(PROGRAMA)}, format='json'))

    def contratar(self, s, etapa):
        """Cuenta de la persona, contrato (HU-2.7-01) y, para la que ya está en ejecución, formalización y pago."""
        s.refresh_from_db()
        sid = s.id
        token = self.paso(f'{s.folio}: cuenta', self.api.post('/api/cuentas/beneficiarios/registrar/', {
            'folio': s.folio, 'correo': s.correo, 'clave': CLAVE}, format='json'))['token']
        persona = APIClient(HTTP_HOST=self.host)
        persona.credentials(HTTP_AUTHORIZATION=f'Token {token}')

        superficie = s.diagnostico.superficie_verificada()  # RO RHF 8.1.7 g: la verificada en campo
        self.paso(f'{s.folio}: contrato', self.api.post('/api/contratos/generar/', {
            'solicitud': sid, 'superficie': str(superficie), 'fundamento': 'Reglas de Operación del Programa '
            'Restauración Hidrológico-Forestal 2026, numerales 7.2, 8.1.7 y 10.1.'}, format='json'))
        self.paso(f'{s.folio}: contrato validado', self.api.post('/api/contratos/validar/', {
            'solicitud': sid, 'validado': True}, format='json'))
        self.paso(f'{s.folio}: contrato enviado', self.api.post(f'/api/expedientes/{sid}/enviar-contrato/', {
            'contrato': pdf('contrato.pdf'), 'numero': f'CA-{s.folio_proyecto}', 'folio_proyecto': s.folio_proyecto,
        }, format='multipart'))
        if etapa == 'CONTRATO_ENVIADO':
            return

        self.paso(f'{s.folio}: cuenta bancaria', persona.post('/api/cuentas-bancarias/mia/', {
            'clabe': s.datos_programa['clabe'], 'titular': s.datos_programa.get('razonSocial', s.nombres),
            'banco': 'Banorte', 'estado_cuenta': pdf('estado_cuenta.pdf'),
        }, format='multipart'))
        self.paso(f'{s.folio}: formalización', self.api.post('/api/formalizaciones/registrar/', {
            'solicitud': sid, 'firmado_el': self.hoy.isoformat(),
            'contrato_firmado': pdf('contrato_firmado.pdf'),
            'fecha_limite_obligaciones': (self.hoy + timedelta(days=150)).isoformat()}, format='multipart'))
        # Los reportes mensuales de los meses que ya empezaron (le faltan los demás y el informe final)
        periodos = periodos_del_contrato(Formalizacion.objects.get(solicitud_id=sid))
        for periodo in [p for p in periodos if p <= f'{self.hoy:%Y-%m}']:
            self.paso(f'{s.folio}: reporte {periodo}', persona.post('/api/reportes/mios/', {
                'tipo': 'PERIODICO', 'periodo': periodo, 'archivo': pdf('reporte.pdf'),
                'actividades': 'Preparación del terreno, cepas y obras de conservación de suelo.'}, format='multipart'))
        # 1ª ministración (70%): soportes → turno → pago → aviso (HU-4.1-01 a 4.1-04)
        esquemas = self.paso(f'{s.folio}: esquemas', self.api.get(f'/api/ministraciones/esquemas/?solicitud={sid}'))
        primera = self.paso(f'{s.folio}: esquema', self.api.post('/api/ministraciones/asignar/', {
            'solicitud': sid, 'esquema': esquemas[0]['clave']}, format='json'))[0]
        for tipo in ('SOLICITUD_CHEQUE', 'OFICIO_DELEGACION'):
            self.paso(f'{s.folio}: soporte {tipo}', self.api.post(f"/api/ministraciones/{primera['id']}/soportes/", {
                'tipo': tipo, 'archivo': pdf(f'{tipo}.pdf')}, format='multipart'))
        self.paso(f'{s.folio}: turno', self.api.post(f"/api/ministraciones/{primera['id']}/turnar/"))
        self.paso(f'{s.folio}: pago', self.api.post(f"/api/ministraciones/{primera['id']}/pagar/", {
            'forma_pago': 'TRANSFERENCIA', 'importe': primera['monto'], 'referencia': f'RASTREO-{sid}-1',
            'pagada_el': self.hoy.isoformat(), 'comprobante': pdf('comprobante.pdf')}, format='multipart'))
        self.paso(f'{s.folio}: aviso de pago', self.api.post(f"/api/ministraciones/{primera['id']}/notificar/"))
