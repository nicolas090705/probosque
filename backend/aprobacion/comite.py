"""HU-2.5-01 · Sesión del Comité que aprueba el listado definitivo (RO de cada programa, numeral 9.4).

Las RO dicen que el Comité (la Instancia Normativa) aprueba la lista de personas beneficiarias en una sesión:
  9.4.1 Integración: Presidencia, Secretaría Técnica, vocales (voz y voto) e invitados (solo voz).
  9.4.2 Sesiones: la Secretaría Técnica convoca con anticipación (ordinaria y extraordinaria); la sesión es válida
        con la asistencia de la mitad más uno de los integrantes y con ciertas personas presentes; la Secretaría
        Técnica levanta un acta con los acuerdos, firmada por las personas integrantes.
Aquí está esa integración por programa y la revisión de los datos de la sesión. El acta en PDF la arma React
(utilidades/documentos.js, actaSesionComiteDe) con lo que se guarda en Listado.sesion.

Criterio del equipo (las RO no lo precisan): "la mitad más uno de sus integrantes" se cuenta sobre la Presidencia,
la Secretaría Técnica y los vocales; los invitados no cuentan para el quórum. Las suplencias valen igual que la
persona titular (RO 9.4.1, "De la suplencia").
"""
from datetime import date, time, timedelta

from django.core.exceptions import ValidationError
from django.utils import timezone

from registro.plazos import sumar_dias_habiles

PRESIDENCIA = 'PRESIDENCIA'
SECRETARIA = 'SECRETARIA'
OIC = 'OIC'  # Órgano Interno de Control: la "persona representante de la Secretaría de la Contraloría"

VOZ_Y_VOTO = 'VOZ_Y_VOTO'
SOLO_VOZ = 'SOLO_VOZ'


def _integrante(clave, cargo, calidad=VOZ_Y_VOTO, cuenta=True):
    """cuenta: si entra en la base del quórum (Presidencia, Secretaría Técnica y vocales)."""
    return {'clave': clave, 'cargo': cargo, 'calidad': calidad, 'cuenta_quorum': cuenta}


def _cabeza(secretaria_vota=True):
    return [
        _integrante(PRESIDENCIA, 'Presidencia · persona titular de la Secretaría del Campo (SECAMPO)'),
        _integrante(SECRETARIA, 'Secretaría Técnica · persona titular de PROBOSQUE',
                    VOZ_Y_VOTO if secretaria_vota else SOLO_VOZ),
    ]


def _vocales(*cargos):
    return [_integrante(f'VOCAL_{i}', f'Vocal · {cargo}') for i, cargo in enumerate(cargos, start=1)]


def _invitados(*cargos):
    """Invitados especiales: solo voz y no cuentan para el quórum. El OIC conserva su clave porque se exige presente."""
    return [_integrante(OIC if 'Órgano Interno de Control' in cargo else f'INVITADO_{i}', f'Invitado · {cargo}',
                        SOLO_VOZ, cuenta=False)
            for i, cargo in enumerate(cargos, start=1)]


CONAFOR = 'Comisión Nacional Forestal (CONAFOR) en el Estado de México'
SEMARNAT = 'Secretaría de Medio Ambiente y Recursos Naturales (SEMARNAT) en el Estado de México'
UACH = 'Universidad Autónoma Chapingo (UACh)'
UAEMEX = 'Universidad Autónoma del Estado de México (UAEMex)'
EJIDOS = 'Ejidos Comunes y Productores Forestales del Estado de México, A. C.'
COLEGIO = 'Colegio de Profesionistas Forestales del Estado de México, A. C.'
FINANZAS = 'Dirección de Administración, Finanzas y de Gestión Documental de PROBOSQUE'
JURIDICA = 'Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia de PROBOSQUE'
CONTRALORIA = 'Órgano Interno de Control de PROBOSQUE (Secretaría de la Contraloría)'
DELEGACIONES = 'Coordinación de Delegaciones Regionales de PROBOSQUE'
AREA = 'Área Responsable del Programa en PROBOSQUE'

# Para cada programa: nombre del órgano, numeral, integrantes, quién debe estar presente y anticipación de la
# convocatoria a la sesión (días hábiles para la ordinaria, días naturales para la extraordinaria).
# minimo_presentes: 'todos' = deben estar todas las claves de "obligatorios"; 'alguno' = basta una (RO PEG: "y/o").
COMITES = {
    'manejo-forestal': {
        'organo': 'Comité de Admisión y Seguimiento del Programa Manejo Forestal Sustentable',
        'numeral': 'RO MFS 9.4',
        'integrantes': _cabeza() + _vocales(
            CONAFOR, SEMARNAT, COLEGIO, 'Asociación Mexicana de Profesionales Forestales, A. C., Sección XIV Toluca',
            EJIDOS, 'Cámara Nacional de la Industria Maderera, A. C.', UAEMEX,
        ) + _invitados(FINANZAS, JURIDICA, CONTRALORIA, 'Dirección de Protección Forestal de PROBOSQUE', AREA, DELEGACIONES),
        'obligatorios': [PRESIDENCIA, SECRETARIA, OIC], 'minimo_presentes': 'todos',
        'anticipacion': (3, 1),
    },
    'restauracion': {
        'organo': 'Comité de Admisión y Seguimiento del Programa Restauración Hidrológico-Forestal',
        'numeral': 'RO RHF 9.4',
        'integrantes': _cabeza() + _vocales(CONAFOR, SEMARNAT, UACH, UAEMEX, EJIDOS)
        + _invitados(FINANZAS, JURIDICA, CONTRALORIA, DELEGACIONES, AREA),
        'obligatorios': [PRESIDENCIA, SECRETARIA, OIC], 'minimo_presentes': 'todos',
        'anticipacion': (3, 1),
        'nota_acta': 'El acta se firma por la mayoría de las personas integrantes presentes con voz y voto en un plazo '
                     'máximo de 10 días hábiles posteriores a la sesión (RO RHF 9.4.2).',
    },
    'plantaciones': {
        'organo': 'Comité de Admisión y Seguimiento del Programa Plantaciones Sustentables',
        'numeral': 'RO PS 9.4',
        'integrantes': _cabeza() + _vocales(CONAFOR, SEMARNAT, UACH, UAEMEX, EJIDOS)
        + _invitados(FINANZAS, JURIDICA, CONTRALORIA, DELEGACIONES, AREA),
        'obligatorios': [PRESIDENCIA, SECRETARIA, OIC], 'minimo_presentes': 'todos',
        'anticipacion': (3, 1),
    },
    'capturando-carbono': {
        'organo': 'Comité de Admisión y Seguimiento del Programa Capturando Carbono',
        'numeral': 'RO CC 9.4',
        'integrantes': _cabeza() + _vocales(
            CONAFOR, SEMARNAT, UACH, COLEGIO,
            'Asociación Mexicana de Profesionales Forestales, Sección Estado de México, A. C.',
            'Programa Mexicano del Carbono, A. C.', EJIDOS,
        ) + _invitados(FINANZAS, JURIDICA, CONTRALORIA, DELEGACIONES, AREA),
        'obligatorios': [PRESIDENCIA, SECRETARIA, OIC], 'minimo_presentes': 'todos',
        'anticipacion': (3, 1),
    },
    'guardabosques': {
        'organo': 'Comité de Admisión y Seguimiento del Programa Estatal de Guardabosques (CASPEG)',
        'numeral': 'RO PEG 9.4',
        # RO PEG 9.4.1: "Tendrán derecho a voz y voto la Presidencia y Vocales"
        'integrantes': _cabeza(secretaria_vota=False) + _vocales(
            'Dirección de Protección Forestal', 'Dirección de Administración, Finanzas y Gestión Documental',
            'Unidad de Información, Planeación, Programación y Evaluación',
            'Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia',
            'Subdirección de Atención a Zonas Críticas', 'Coordinación de Delegaciones Regionales',
        ) + _invitados(CONTRALORIA, 'Representante del Organismo que ejecuta el programa'),
        'obligatorios': [PRESIDENCIA, SECRETARIA], 'minimo_presentes': 'alguno',  # "la Presidencia y/o la Secretaría Técnica"
        'anticipacion': (5, 1),
    },
    'servicios-ambientales': {
        # RO PSAH 9.4: se integra y sesiona según el Reglamento Interno del Comité Técnico (no viene en las RO)
        'organo': 'Comité Técnico del Fideicomiso Pago por Servicios Ambientales Hidrológicos del Estado de México (FIPASAHEM)',
        'numeral': 'RO PSAH 9.4 y Reglamento Interno del Comité Técnico del FIPASAHEM (arts. 25 a 30)',
        'integrantes': [
            _integrante(PRESIDENCIA, 'Presidencia del Comité Técnico del FIPASAHEM'),
            _integrante(SECRETARIA, 'Secretaría Técnica · persona titular de PROBOSQUE'),
        ],
        'obligatorios': [PRESIDENCIA, SECRETARIA], 'minimo_presentes': 'todos',
        'anticipacion': None,  # por definir: la fija el Reglamento Interno, que no está en el expediente del equipo
        'nota_acta': 'Integración y quórum por definir: los fija el Reglamento Interno del Comité Técnico del FIPASAHEM. '
                     'Las demás personas asistentes se registran como "otras personas asistentes".',
    },
}

TIPOS = {'ORDINARIA': 'Ordinaria', 'EXTRAORDINARIA': 'Extraordinaria'}
VOTOS = {'A_FAVOR': 'A favor', 'EN_CONTRA': 'En contra', 'ABSTENCION': 'Abstención'}
MODALIDADES = {'PRESENCIAL': 'Presencial', 'VIRTUAL': 'A distancia (plataforma digital)'}


def nombre_corto(integrante):
    """'Presidencia · persona titular…' → 'Presidencia'; 'Vocal · CONAFOR…' → 'CONAFOR…' (para los mensajes)."""
    cargo, _, detalle = integrante['cargo'].partition(' · ')
    return detalle if cargo in ('Vocal', 'Invitado') else cargo


def comite_de(programa):
    """Integración del Comité del programa, con el quórum que pide (lo usa la pantalla para el formulario)."""
    comite = COMITES.get(programa)
    if comite is None:
        raise ValidationError(f'El programa {programa} no tiene Comité configurado.')
    base = [i for i in comite['integrantes'] if i['cuenta_quorum']]
    return {**comite, 'programa': programa, 'quorum': len(base) // 2 + 1, 'base_quorum': len(base)}


def _fecha(valor, campo, errores):
    try:
        return date.fromisoformat(str(valor))
    except (TypeError, ValueError):
        errores[campo] = 'Escribe una fecha válida (AAAA-MM-DD).'
        return None


def contar_votos(asistentes):
    """Resultado de la votación del listado. RO 9.4.1: votan las personas integrantes (los invitados solo tienen voz)
    y, en caso de empate, la Presidencia tiene voto de calidad."""
    votos = {clave: sum(1 for a in asistentes if a.get('voto') == clave) for clave in VOTOS}
    empate = votos['A_FAVOR'] == votos['EN_CONTRA']
    presidencia = next((a.get('voto') for a in asistentes if a['clave'] == PRESIDENCIA), None)
    return {**votos, 'aprobado': presidencia == 'A_FAVOR' if empate else votos['A_FAVOR'] > votos['EN_CONTRA'],
            'voto_de_calidad': empate and presidencia in ('A_FAVOR', 'EN_CONTRA')}


def firmar_acta(sesion, claves, cuando=None):
    """RO 9.4.2: el acta la firman las personas integrantes que asistieron. Anota la fecha y hora de cada firma en la
    sesión y regresa los nombres de quienes firmaron. Nadie que no asistió puede firmar, y nadie firma dos veces."""
    cuando = (cuando or timezone.localtime()).isoformat(timespec='seconds')
    por_clave = {a['clave']: a for a in sesion.get('asistentes') or []}
    firmaron = []
    for clave in claves:
        asistente = por_clave.get(clave)
        if asistente is None:
            raise ValidationError('Solo firma el acta quien asistió a la sesión.')
        if not asistente.get('firmada_el'):
            asistente['firmada_el'] = cuando
            firmaron.append(asistente['nombre'])
    if not firmaron:
        raise ValidationError('Esas personas ya firmaron el acta.')
    return firmaron


def revisar_sesion(programa, sesion, hoy=None):
    """Revisa los datos de la sesión (RO 9.4.2) y regresa la sesión limpia, con el quórum calculado.
    Lanza ValidationError con todos los problemas juntos para que la pantalla los muestre de una vez."""
    hoy = hoy or timezone.localdate()
    comite = comite_de(programa)
    sesion = sesion or {}
    errores = {}

    numero = (sesion.get('numero') or '').strip()
    if not numero:
        errores['numero'] = 'Escribe el número o nombre de la sesión (por ejemplo, "Primera Sesión Ordinaria 2026").'
    tipo = sesion.get('tipo')
    if tipo not in TIPOS:
        errores['tipo'] = 'Elige si la sesión es ordinaria o extraordinaria.'
    modalidad = sesion.get('modalidad')
    if modalidad not in MODALIDADES:
        errores['modalidad'] = 'Elige si la sesión fue presencial o a distancia.'
    lugar = (sesion.get('lugar') or '').strip()
    if not lugar:
        errores['lugar'] = ('Escribe la plataforma digital de la sesión.' if modalidad == 'VIRTUAL'
                            else 'Escribe el lugar donde se celebró la sesión.')

    fecha = _fecha(sesion.get('fecha'), 'fecha', errores)
    convocada = _fecha(sesion.get('convocada_el'), 'convocada_el', errores)
    try:
        hora = time.fromisoformat(str(sesion.get('hora')))
    except (TypeError, ValueError):
        hora = None
        errores['hora'] = 'Escribe la hora de inicio de la sesión.'
    if fecha and fecha > hoy:
        errores['fecha'] = 'El listado se aprueba con una sesión ya celebrada: la fecha no puede ser posterior a hoy.'
    if fecha and convocada:
        if convocada > fecha:
            errores['convocada_el'] = 'La convocatoria a la sesión no puede ser posterior a la sesión.'
        elif comite['anticipacion'] and tipo in TIPOS:
            habiles, naturales = comite['anticipacion']
            limite = (sumar_dias_habiles(convocada, habiles) if tipo == 'ORDINARIA'
                      else convocada + timedelta(days=naturales))
            if fecha < limite:
                errores['convocada_el'] = (
                    f'Una sesión {TIPOS[tipo].lower()} se convoca con '
                    + (f'{habiles} días hábiles' if tipo == 'ORDINARIA' else '24 horas')
                    + f' de anticipación como mínimo ({comite["numeral"]}.2). Convocada el {convocada:%d/%m/%Y}, '
                    f'la sesión podía celebrarse a partir del {limite:%d/%m/%Y}.'
                )

    # Asistencia: solo integrantes del Comité de ese programa, cada uno con el nombre de quien asistió
    por_clave = {i['clave']: i for i in comite['integrantes']}
    asistentes, sin_nombre, sin_voto = [], [], []
    for a in sesion.get('asistentes') or []:
        clave = a.get('clave')
        if clave not in por_clave:
            errores['asistentes'] = f'"{clave}" no es integrante del {comite["organo"]}.'
            continue
        nombre = (a.get('nombre') or '').strip()
        if not nombre:
            sin_nombre.append(por_clave[clave]['cargo'])
        # Solo votan quienes tienen voz y voto; lo que llegue de una persona invitada no se guarda
        voto = a.get('voto') if por_clave[clave]['calidad'] == VOZ_Y_VOTO else ''
        if por_clave[clave]['calidad'] == VOZ_Y_VOTO and voto not in VOTOS:
            sin_voto.append(nombre_corto(por_clave[clave]))
        # Se guarda también el cargo y la calidad: el acta se ve igual aunque después cambie la integración
        asistentes.append({'voto': voto, 'clave': clave, 'nombre': nombre, 'suplente': bool(a.get('suplente')),
                           'cargo': por_clave[clave]['cargo'], 'calidad': por_clave[clave]['calidad']})
    if sin_nombre:
        errores['asistentes'] = 'Escribe el nombre de quien asistió por: ' + '; '.join(sin_nombre) + '.'
    if sin_voto:
        errores['votos'] = 'Falta el voto de: ' + '; '.join(sin_voto) + '.'
    otros = [{'nombre': (o.get('nombre') or '').strip(), 'cargo': (o.get('cargo') or '').strip()}
             for o in sesion.get('otros') or [] if (o.get('nombre') or '').strip()]

    # Quórum (RO 9.4.2): mitad más uno de los integrantes y las personas que deben estar presentes
    presentes = {a['clave'] for a in asistentes}
    cuentan = sum(1 for c in presentes if por_clave[c]['cuenta_quorum'])
    obligatorios = comite['obligatorios']
    faltan = [nombre_corto(por_clave[c]) for c in obligatorios if c not in presentes]
    if comite['minimo_presentes'] == 'alguno':
        faltan = faltan if len(faltan) == len(obligatorios) else []
        texto_faltan = ' o '.join(faltan)
    else:
        texto_faltan = ', '.join(faltan)
    if cuentan < comite['quorum'] or faltan:
        motivo = []
        if cuentan < comite['quorum']:
            motivo.append(f'asistieron {cuentan} de {comite["base_quorum"]} integrantes y se necesitan '
                          f'{comite["quorum"]} (la mitad más uno)')
        if faltan:
            motivo.append(f'falta {texto_faltan}')
        errores['quorum'] = (f'No hubo quórum ({comite["numeral"]}.2): ' + ' y '.join(motivo)
                             + '. Sin quórum la sesión no es válida y no puede aprobar el listado.')

    votacion = contar_votos(asistentes)
    if not errores and not votacion['aprobado']:
        errores['votos'] = (f'El listado no se aprobó: {votacion["A_FAVOR"]} voto(s) a favor y {votacion["EN_CONTRA"]} en '
                            f'contra ({comite["numeral"]}.1). Corrige el listado y vuelve a someterlo a votación.')

    if errores:
        raise ValidationError(errores)
    return {
        'votacion': votacion,
        'numero': numero, 'tipo': tipo, 'modalidad': modalidad, 'lugar': lugar,
        'fecha': fecha.isoformat(), 'hora': hora.strftime('%H:%M'), 'convocada_el': convocada.isoformat(),
        'asistentes': asistentes, 'otros': otros,
        'quorum': {'presentes': cuentan, 'base': comite['base_quorum'], 'requerido': comite['quorum']},
        'organo': comite['organo'], 'numeral': comite['numeral'],
    }


def sesion_de_prueba(programa, fecha=None, numero=None, tipo='ORDINARIA'):
    """Una sesión con quórum completo, para las pruebas y los comandos de datos de prueba."""
    fecha = fecha or timezone.localdate()
    comite = comite_de(programa)
    return {
        'numero': numero or f'Sesión Ordinaria de prueba {fecha.year}', 'tipo': tipo, 'modalidad': 'PRESENCIAL',
        'lugar': 'Sala de juntas de PROBOSQUE, Metepec', 'fecha': fecha.isoformat(), 'hora': '10:00',
        'convocada_el': (fecha - timedelta(days=10)).isoformat(),
        'asistentes': [{'clave': i['clave'], 'nombre': f'Persona {n}', 'suplente': False,
                        'voto': 'A_FAVOR' if i['calidad'] == VOZ_Y_VOTO else ''}
                       for n, i in enumerate(comite['integrantes'], start=1)],
        'otros': [],
    }
