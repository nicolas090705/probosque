"""Criterios de Restauración Hidrológico-Forestal (RO RHF 2026) convertidos en listas de verificación.

Las RO describen visitas, revisiones de documentos y análisis en el SIG que se hacen fuera del sistema.
El sistema no puede "ir al predio", pero sí puede obligar a que cada criterio quede contestado con Sí o No,
con evidencia, y bloquear el resultado cuando uno obligatorio no se cumple. Así nadie emite un dictamen
favorable por descuido y siempre queda escrito por qué se desechó una solicitud.

Hay tres listas (cada criterio cita su inciso de la RO):
  SELECCION     · criterios de selección técnicos (RO 8.1.1.1). Obligatorios: con un "No" la solicitud
                  no es factible. Los contestan la visita de campo (Diagnóstico Técnico, HU-2.2-01),
                  PostGIS o el Área Técnica en el dictamen técnico (HU-2.3-01).
  PRIORIZACION  · criterios de preferencia (RO 8.1.2). No eliminan: el porcentaje cumplido se muestra al Comité
                  en el listado (HU-2.5-01), pero NO lo ordena: la RO 8.1.2 n) punto 7 manda asignar por fecha de
                  registro cuando no alcanza el presupuesto (aprobacion/priorizacion.py, regla FECHA). El inciso m
                  sí cuenta: un predio de dependencia pública va al final (lista de espera). Las RO no les dan
                  puntos: aquí todos pesan igual (por definir con el Comité).
  JURIDICA      · requisitos legales (RO 8.1.1.2 y 8.1.1.1 f, g, i, k, n, o, p) que revisa la Unidad
                  Jurídica en el dictamen jurídico (HU-2.4-01). Obligatorios.

Cada criterio: (inciso, texto, quien_contesta, conceptos)
  quien_contesta: CAMPO (Delegación en la visita), SISTEMA (lo calcula el sistema), GABINETE (Área Técnica
                  o Jurídica revisando el expediente y el SIG).
  conceptos: None = aplica siempre; si no, solo cuando la solicitud tiene alguno de esos conceptos.
"""
from decimal import Decimal

from registro.apoyos import (
    BOSQUES_AGUA, POLIGONO_MINIMO_RHF, PRESERVACION, RFI_UNO, SUPERFICIE_MINIMA_RHF,
)

CAMPO = 'CAMPO'
SISTEMA = 'SISTEMA'
GABINETE = 'GABINETE'

ORIGEN = {
    CAMPO: 'Visita de campo (Diagnóstico Técnico)',
    SISTEMA: 'Calculado por el sistema',
    GABINETE: 'Revisión de gabinete',
}

TABLAS = {
    'SELECCION': {
        'titulo': 'Criterios de selección (RO 8.1.1.1) · obligatorios',
        'tipo': 'obligatoria',
        'criterios': [
            ('a', 'El predio tiene cobertura arbórea máxima del 49%', SISTEMA, None),
            ('b', 'El predio no ha cambiado su uso de suelo de forestal a otra actividad', CAMPO, None),
            ('c', f'La superficie verificada es de al menos {SUPERFICIE_MINIMA_RHF} ha y ningún polígono mide '
                  f'menos de {POLIGONO_MINIMO_RHF} ha', SISTEMA, None),
            ('d', 'Preservación: la reforestación tiene sobrevivencia de 70% o más (zona templada) o de 40% o más '
                  '(zona cálida)', SISTEMA, [PRESERVACION]),
            ('e', 'El predio está dentro del territorio del Estado de México', CAMPO, None),
            ('l', 'En la superficie no hay Programa de Manejo Forestal autorizado, o el desistimiento es viable '
                  'con opinión de la Unidad Jurídica', GABINETE, None),
            ('m', 'El área no recibe pago por servicios ambientales de CONAFOR u otra instancia (salvo convenios '
                  'del Comité Técnico del FIPASAHEM)', GABINETE, None),
            # RO 8.1.9 b) num. 14: no se apoya la misma área con otro programa del mismo propósito
            ('s', 'El polígono no se encima con otra solicitud vigente de PROBOSQUE (RO 8.1.9 b, num. 14)', SISTEMA, None),
        ],
    },
    'PRIORIZACION': {
        'titulo': 'Criterios de preferencia (RO 8.1.2) · los consulta el Comité',
        'tipo': 'prioridad',
        'criterios': [
            ('a', 'Se encuentra en las partes altas de la cuenca hidrográfica', CAMPO, None),
            ('b', 'Visualmente se originan corrientes o manantiales de agua', CAMPO, None),
            ('c', 'Es área forestal perturbada o tiene cobertura forestal de 0 a 30%', SISTEMA, None),
            ('d', 'Ya hizo acondicionamiento de suelos en el polígono a reforestar', CAMPO, None),
            ('e', 'Fue persona beneficiaria en años anteriores y una causa natural o humana dejó baja o nula '
                  'sobrevivencia (justificado con fotografías y acta)', CAMPO, [BOSQUES_AGUA, RFI_UNO]),
            ('f', 'Fue persona beneficiaria de reforestación con fines de restauración de PROBOSQUE en los tres '
                  'años anteriores y cumplió toda la superficie', GABINETE, [PRESERVACION]),
            ('h', 'Fue persona beneficiaria de Plantaciones Sustentables en los tres años anteriores y cumplió '
                  'toda la superficie', GABINETE, [PRESERVACION]),
            # Lo contesta PostGIS con la capa de áreas elegibles (ZonaEspecial). Sin capa cargada queda en "No".
            ('i', 'Se encuentra dentro de las áreas elegibles del Programa', SISTEMA, [RFI_UNO]),
            ('l', 'Acredita fehacientemente la titularidad o representación con documentos de autoridad competente',
             GABINETE, None),
            ('m', 'El predio no es propiedad de dependencias federales, estatales o municipales', GABINETE, None),
            ('n', 'Pertenece a un grupo prioritario: mujeres, pueblos indígenas, comunidades afromexicanas, personas '
                  'con enfermedades crónico degenerativas, víctimas, repatriadas o mujeres cuidadoras', GABINETE, None),
        ],
    },
    'JURIDICA': {
        'titulo': 'Requisitos legales (RO 8.1.1.2 y 8.1.1.1) · obligatorios',
        'tipo': 'obligatoria',
        'criterios': [
            ('e', 'Identificación oficial vigente con fotografía y CURP actualizada (8.1.1.2 e y f)', GABINETE, None),
            ('g', 'Acredita la propiedad, posesión o usufructo de toda la superficie (8.1.1.2 g)', GABINETE, None),
            ('h', 'Acredita la representación legal: acta de elección vigente, acta de asamblea de incorporación '
                  'no posterior al cierre de la Convocatoria, o poder vigente (8.1.1.2 h)', GABINETE, None),
            ('c2', 'Designó a la segunda persona beneficiaria; en núcleos agrarios es integrante del comisariado '
                   '(8.1.1.2 c)', GABINETE, None),
            ('f', 'No está en el Listado de Personas Beneficiarias Incumplidas ni tiene reintegros pendientes '
                  '(8.1.1.1 f y p)', SISTEMA, None),
            ('i', 'El predio no tiene sanciones ni procedimientos administrativos sobre su aprovechamiento, o ya '
                  'reintegró el recurso (8.1.1.1 g e i)', GABINETE, None),
            ('k', 'No hay evidencia de conflictos o litigios de propiedad, posesión o representación (8.1.1.1 k)',
             GABINETE, None),
            ('n', 'Si es núcleo agrario, sus órganos de representación están vigentes (8.1.1.1 n)', GABINETE, None),
            ('o', 'La persona no es servidora pública ni tiene parentesco o relación de negocios con una (8.1.1.1 o)',
             GABINETE, None),
        ],
    },
}

TABLAS_TECNICAS = ['SELECCION', 'PRIORIZACION']

# Grupos prioritarios del FO-PB-501A: si marcó alguno, se sugiere "Sí" en el criterio n (el área confirma)
CRITERIO_GRUPOS = ('PRIORIZACION', 'n')

# RO 10.1 s): plantas por hectárea según la cobertura de copa y el clima.
# (cobertura máxima, {zona: mínimo}, máximo)
PLANTAS_POR_HECTAREA = [
    (Decimal('30'), {'TEMPLADA': 600, 'CALIDA': 500}, 800),
    (Decimal('49'), {'TEMPLADA': 250, 'CALIDA': 200}, 400),
]

# RO 8.1.1.1 d): sobrevivencia mínima para Preservación según la zona climática
SOBREVIVENCIA_MINIMA = {'TEMPLADA': Decimal('70'), 'CALIDA': Decimal('40')}


def criterios_que_aplican(clave, conceptos):
    """Criterios de una tabla que aplican a la solicitud según sus conceptos (lista de claves)."""
    return [c for c in TABLAS[clave]['criterios'] if c[3] is None or any(x in conceptos for x in c[3])]


def de_campo():
    """{tabla: [incisos]} que se contestan en la visita de campo."""
    return {clave: [c[0] for c in TABLAS[clave]['criterios'] if c[2] == CAMPO] for clave in TABLAS_TECNICAS}


def faltantes(tablas, respuestas, conceptos):
    """Criterios sin contestar, como texto. tablas = ['SELECCION', ...]; respuestas = {tabla: {inciso: bool}}."""
    pendientes = []
    for clave in tablas:
        dadas = respuestas.get(clave) or {}
        sin = [c[0] for c in criterios_que_aplican(clave, conceptos) if not isinstance(dadas.get(c[0]), bool)]
        if sin:
            pendientes.append(f'{TABLAS[clave]["titulo"]}: incisos {", ".join(sin)}')
    return pendientes


def incumplidos(clave, respuestas, conceptos):
    """Textos de los criterios obligatorios que se contestaron "No"."""
    dadas = respuestas.get(clave) or {}
    return [f'{c[0]}) {c[1]}' for c in criterios_que_aplican(clave, conceptos) if dadas.get(c[0]) is False]


def puntaje_priorizacion(respuestas, conceptos):
    """Porcentaje de criterios de priorización cumplidos (0 a 100). Todos pesan igual: las RO no les dan puntos."""
    aplican = criterios_que_aplican('PRIORIZACION', conceptos)
    if not aplican:
        return None
    dadas = respuestas.get('PRIORIZACION') or {}
    cumplidos = sum(1 for c in aplican if dadas.get(c[0]) is True)
    return (Decimal(cumplidos * 100) / len(aplican)).quantize(Decimal('0.01'))


def plantas_por_hectarea(cobertura, zona):
    """(mínimo, máximo) de plantas por ha de la RO 10.1 s), o None si la cobertura pasa de 49%."""
    if cobertura is None or not zona:
        return None
    for tope, minimos, maximo in PLANTAS_POR_HECTAREA:
        if Decimal(cobertura) <= tope:
            return minimos[zona], maximo
    return None
