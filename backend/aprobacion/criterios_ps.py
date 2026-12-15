"""Criterios de Plantaciones Sustentables (RO PS 2026) convertidos en listas de verificación.

Misma forma que criterios_rhf (Restauración), para que la visita de campo, el dictamen técnico y el dictamen
jurídico usen las mismas pantallas. Cada criterio cita su numeral de las RO.

  SELECCION     · lo que hace factible el terreno (RO 8.1.1.1, 7.2 y las causales de "Serán inelegibles" del
                  8.1.2). Obligatorios: con un "No" la solicitud no es factible.
  PRIORIZACION  · criterios de priorización (RO 8.1.2 a-h). No eliminan: suman puntaje para ordenar el listado.
                  Las RO no les dan puntos: aquí todos pesan igual (por definir con el Comité). El inciso g) es
                  la regla del desempate (fecha de registro) y no es un criterio que se conteste.
  JURIDICA      · requisitos legales (RO 8.1.1.2) y causales de inelegibilidad (8.1.2, "Serán inelegibles")
                  que revisa la Unidad Jurídica (RO 10.1 b). Obligatorios.

Cada criterio: (inciso, texto, quien_contesta, conceptos)
  quien_contesta: CAMPO (técnico de la Delegación en la visita, RO 10.1 c), SISTEMA (lo calcula el sistema),
                  GABINETE (Área responsable del Programa o Unidad Jurídica).
  conceptos: None = aplica siempre; si no, solo cuando la solicitud es de alguno de esos conceptos.
"""
from decimal import Decimal

from registro.apoyos import CONCEPTOS_PS, PS_MANTENIMIENTO, PS_NAVIDENO, PS_PLANTACION

from .criterios_rhf import CAMPO, GABINETE, ORIGEN, SISTEMA  # noqa: F401 (ORIGEN lo usan las vistas)

TABLAS = {
    'SELECCION': {
        'titulo': 'Criterios de selección (RO 8.1.1.1 y 7.2) · obligatorios',
        'tipo': 'obligatoria',
        'criterios': [
            ('a', 'El terreno es de uso agropecuario u otro y es apto para la plantación o su mantenimiento '
                  '(8.1.1.1)', CAMPO, None),
            ('b', 'El predio está dentro del territorio del Estado de México (criterios de dictaminación, I)', CAMPO, None),
            ('c', 'La superficie verificada está dentro del mínimo y el máximo de su concepto de apoyo (7.2)', SISTEMA, None),
            ('d', 'La poligonal no pasa del máximo de polígonos: dos hasta 1 ha y cinco en superficies mayores; no '
                  'aplica a núcleos agrarios, sociedades, asociaciones u organizaciones (7.2, criterio general 2)',
             SISTEMA, None),
            ('e', 'El área no fue afectada por incendios en la temporada inmediata anterior (inelegibles, VII)', CAMPO, None),
            ('f', 'La plantación a mantener existe en el predio y corresponde a lo declarado (7.2, conceptos II y III)',
             CAMPO, [PS_MANTENIMIENTO, PS_NAVIDENO]),
            ('h', 'La sobrevivencia medida en campo es de 50% o más, o el Comité aprobó el apoyo porque la baja no fue '
                  'imputable a la persona (7.2, concepto II, y 9.4.3)', SISTEMA, [PS_MANTENIMIENTO]),
            ('i', 'La plantación navideña está en etapa de comercialización, o un siniestro (incendio, plaga, enfermedad, '
                  'inundación, sequía) bajó su densidad (7.2, concepto III)', CAMPO, [PS_NAVIDENO]),
            ('g', 'El área no recibe pago por servicios ambientales de CONAFOR u otra instancia, salvo convenios del '
                  'Comité Técnico del FIPASAHEM (inelegibles, X)', GABINETE, None),
        ],
    },
    'PRIORIZACION': {
        'titulo': 'Criterios de priorización (RO 8.1.2) · ordenan el listado',
        'tipo': 'prioridad',
        'criterios': [
            ('a', 'Ya hizo acondicionamiento de suelos en el polígono asignado (lo reporta la Delegación)', CAMPO, None),
            ('b', 'Pertenece a un grupo prioritario: mujeres, grupos indígenas, comunidad afromexicana, personas con '
                  'enfermedades crónico degenerativas, víctimas, repatriadas o mujeres cuidadoras', GABINETE, None),
            ('c', 'Fue persona beneficiaria en años anteriores y cumplió la totalidad de la plantación', GABINETE, None),
            ('d', 'Fue persona beneficiaria en años anteriores y una causa natural o humana dejó baja o nula '
                  'sobrevivencia y afectó al predio', CAMPO, None),
            ('e', 'Acredita fehacientemente la titularidad o representación con documentos de autoridad competente',
             GABINETE, None),
            ('f', 'Mantenimiento: fue persona beneficiaria en los tres años anteriores y concluyó al 100% sus actividades',
             GABINETE, [PS_MANTENIMIENTO]),
            ('h', 'El predio no es propiedad de dependencias federales, estatales o municipales', GABINETE, None),
        ],
    },
    'JURIDICA': {
        'titulo': 'Requisitos legales (RO 8.1.1.2) y causales de inelegibilidad (8.1.2) · obligatorios',
        'tipo': 'obligatoria',
        'criterios': [
            ('V', 'Identificación oficial vigente con fotografía y CURP actualizada (8.1.1.2 V y VI)', GABINETE, None),
            ('VII', 'Acredita la legal propiedad o posesión del terreno; si es usufructo, comodato o arrendamiento, '
                    'está vigente y no pasa de 5 años (8.1.1.2 VII)', GABINETE, None),
            ('VIII', 'Acredita la representación legal: acta de elección vigente, acta de asamblea de incorporación no '
                     'posterior al cierre de la Convocatoria, o poder vigente (8.1.1.2 VIII)', GABINETE, None),
            ('II', 'Designó a la segunda persona beneficiaria; en núcleos agrarios es integrante del comisariado '
                   '(8.1.1.2 II)', GABINETE, None),
            ('REG', 'Presentó la Constancia de Registro de Plantaciones Forestales Comerciales (8.1.1.2 VII.II)',
             GABINETE, [PS_NAVIDENO]),
            ('I', 'No está en el Listado de Personas Beneficiarias Incumplidas ni tiene adeudos o reintegros pendientes '
                  'con PROBOSQUE (inelegibles, I, II y IV)', SISTEMA, None),
            ('III', 'El predio no tiene sanciones ni procedimientos administrativos sobre su aprovechamiento o registro '
                    'de plantación, o ya hizo el reintegro (inelegibles, III y VI)', GABINETE, None),
            ('VIIIb', 'No hay evidencia de conflictos o litigios de propiedad, posesión o representación '
                      '(inelegibles, VIII)', GABINETE, None),
            ('XII', 'Si es núcleo agrario, sus órganos de representación están vigentes (inelegibles, XII)', GABINETE, None),
            ('XIII', 'La persona no es servidora pública ni tiene parentesco o relación de negocios con una '
                     '(inelegibles, XIII)', GABINETE, None),
        ],
    },
}

TABLAS_TECNICAS = ['SELECCION', 'PRIORIZACION']

# Grupos prioritarios del FO-PB-501A: si marcó alguno, se sugiere "Sí" en el criterio b (el área confirma)
CRITERIO_GRUPOS = ('PRIORIZACION', 'b')
# Lo que contesta el sistema en el dictamen jurídico: el bloqueo por reintegro pendiente
CRITERIO_BLOQUEO = 'I'

# RO 7.2, criterio general 2: máximo de polígonos según la superficie. No aplica a estos tipos de persona
# (valores de "Tipo de persona" del FO-PB-501A).
POLIGONOS_HASTA_1_HA = 2
POLIGONOS_MAS_DE_1_HA = 5
SIN_LIMITE_DE_POLIGONOS = ('Núcleo Agrario', 'Sociedad')


def maximo_de_poligonos(superficie, tipo_persona):
    """Cuántos polígonos puede tener la poligonal (RO 7.2, criterio general 2), o None si no hay límite."""
    if tipo_persona in SIN_LIMITE_DE_POLIGONOS:
        return None
    return POLIGONOS_HASTA_1_HA if Decimal(str(superficie)) <= 1 else POLIGONOS_MAS_DE_1_HA


def superficie_en_rango(concepto, superficie):
    """¿La superficie verificada cabe en el mínimo y el máximo del concepto? (RO 7.2)"""
    if concepto not in CONCEPTOS_PS:
        return False
    _, _, _, minima, maxima = CONCEPTOS_PS[concepto]
    return superficie >= minima and (maxima is None or superficie <= maxima)


def criterios_que_aplican(clave, conceptos):
    """Criterios de una tabla que aplican a la solicitud según su concepto (lista de claves)."""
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


__all__ = ['TABLAS', 'TABLAS_TECNICAS', 'PS_PLANTACION', 'criterios_que_aplican', 'de_campo', 'faltantes',
           'incumplidos', 'puntaje_priorizacion', 'maximo_de_poligonos', 'superficie_en_rango']
