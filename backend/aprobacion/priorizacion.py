"""HU-2.5-01 · Criterios de priorización del listado (numeral 8.1.2 de las Reglas de Operación 2026).

Todas las RO dicen lo mismo al final: si el presupuesto no alcanza para todas las solicitudes factibles, se asignan
"desde el puntaje más alto, y de manera descendente hasta donde alcance el recurso; en caso de empate, la fecha en
que fue registrada". Lo que cambia por programa es de dónde sale el puntaje (REGLA):

  DICTAMEN_TECNICO  Manejo Forestal (criterios_mfs.py, RO MFS 8.1.1.3) y Plantaciones (criterios_ps.py, RO PS 8.1.2):
                    el puntaje del dictamen técnico.
  CRITERIOS         Guardabosques, PSAH y Capturando Carbono: el Comité marca los criterios de abajo.
  FECHA             Restauración: la RO RHF 8.1.2 n) 7 manda asignar conforme a la fecha de registro.

Puntos: Guardabosques (RO PEG 8.1.2 a-i) y PSAH (cuadro de 8.1.1.1, máximo 100) traen sus puntos en la RO.
Capturando Carbono y Plantaciones listan los criterios sin puntos: aquí vale 1 punto cada uno que se cumple
(criterio propio, por definir con el área técnica; solo hay que cambiar los números de esta tabla).

Este archivo solo tiene DATOS y cuentas sencillas; el modelo Priorizacion (models.py) los usa.
"""
from decimal import Decimal

PROGRAMA_REGLA = {
    'manejo-forestal': 'DICTAMEN_TECNICO',
    'restauracion': 'FECHA',
    'guardabosques': 'CRITERIOS',
    'servicios-ambientales': 'CRITERIOS',
    'capturando-carbono': 'CRITERIOS',
    'plantaciones': 'DICTAMEN_TECNICO',  # el puntaje sale de criterios_ps.py (visita de campo + gabinete)
}

EXPLICACION = {
    'DICTAMEN_TECNICO': 'El orden sale del puntaje del dictamen técnico (RO 8.1.2). Si empatan, va primero la que se registró antes.',
    'FECHA': 'Las RO de Restauración (8.1.2 n, punto 7) asignan los apoyos conforme a la fecha en que se registró la solicitud.',
    'CRITERIOS': 'El orden sale del puntaje de los criterios de priorización de las RO (8.1.2). Si empatan, va primero la que se registró antes.',
}


def si_no(puntos, no=0):
    return [('SI', 'Sí', puntos), ('NO', 'No', no)]


# Grupos del formulario (campo gruposPrioritarios) que permiten sugerir "Sí" en un criterio
MUJERES = ('Mujeres o grupo de mujeres', 'Grupos de mujeres y/o grupos indígenas')
INDIGENAS = ('Pueblos indígenas', 'Grupos de mujeres y/o grupos indígenas')
VICTIMAS = ('Víctimas u ofendidas del delito',)
CUALQUIER_GRUPO = '*'  # cualquiera menos "Ninguno"

# Cada criterio: (clave, texto, opciones [(valor, etiqueta, puntos)], grupos que sugieren "Sí" o None)
CRITERIOS = {
    'guardabosques': [  # RO PEG 8.1.2, puntos de la propia RO
        ('a', 'a) Pertenece a un núcleo agrario con superficie forestal, preferentemente de comunidades y pueblos originarios', si_no(5), INDIGENAS),
        ('b', 'b) No cuenta con algún otro apoyo de programa otorgado por PROBOSQUE', si_no(5), None),
        ('c', 'c) Superficie forestal en zonas críticas de tala ilegal, incendios forestales o plagas y enfermedades', si_no(5), None),
        ('d', 'd) Acredita infraestructura activa de recarga y cosecha de agua pluvial (tinas ciegas, presas de gavión, zanjas, bordos)', si_no(5), None),
        ('e', 'e) Superficie forestal dentro de Áreas Naturales Protegidas estatales', si_no(4), None),
        ('f', 'f) Superficie forestal en "Bosque de Agua" o zonas estratégicas de recarga hídrica (Lerma, Balsas, Pánuco)', si_no(5), None),
        ('g', 'g) Considera la participación de mujeres como Guardabosques', si_no(5), MUJERES),
        ('h', 'h) Considera la participación de personas víctimas u ofendidas en delitos con perspectiva de género', si_no(5), VICTIMAS),
        ('i', 'i) Considera la participación de jóvenes (18 a 29 años)', si_no(3), None),
    ],
    'servicios-ambientales': [  # RO PSAH, cuadro de puntos de 8.1.1.1 (máximo 100)
        ('1', '1. Cobertura forestal', [
            ('TEMPLADO', 'Bosque templado con cobertura de 50 a 100%', 8),
            ('TROPICAL', 'Bosque tropical caducifolio con cobertura de 40 a 100%', 5),
            ('SEMIARIDO', 'Vegetación de zonas semiáridas con cobertura de 40 a 100%', 3),
        ], None),
        ('2', '2. El predio recibió apoyos de gobierno para protección, restauración o fomento forestal el año anterior', si_no(3, 5), None),
        ('3', '3. La persona recibe otro pago por servicios ambientales hidrológicos (gobierno u ONG)', si_no(3, 5), None),
        ('4', '4. En la superficie propuesta existe tala clandestina', si_no(5, 8), None),
        ('5', '5. En la superficie propuesta existen plagas o enfermedades forestales', si_no(3, 5), None),
        ('6', '6. Corrientes o cuerpos de agua en el predio', [
            ('PERMANENTES', 'Ríos y/o arroyos permanentes', 10),
            ('INTERMITENTES', 'Cuerpos de agua o corrientes intermitentes', 7),
            ('NINGUNO', 'Ninguno de los anteriores', 5),
        ], None),
        ('7', '7. La persona solicitante está en situación de vulnerabilidad y discriminación (indígena o mujer)', si_no(5, 3), MUJERES + INDIGENAS),
        ('8', '8. El predio se ubica en un Área Natural Protegida', [
            ('FEDERAL', 'ANP, Área de Protección o Reserva de la Biósfera federal', 10),
            ('ESTATAL', 'Parque o Reserva estatal', 7),
            ('AMORTIGUAMIENTO', 'Al menos 50% en la zona de amortiguamiento del ANP', 5),
            ('NO', 'Fuera de ANP', 0),
        ], None),
        ('9', '9. Riesgo de deforestación (Índice de Presión Económica a la Deforestación, INECC 2018)', [
            ('ALTO', 'Muy alto y alto', 10), ('MEDIO', 'Medio', 7), ('BAJO', 'Bajo y muy bajo', 5),
        ], None),
        ('12', '12. Áreas Prioritarias de Captación y Recarga de Mantos Acuíferos', [
            ('ALTA', 'Alta y muy alta', 10), ('BAJA', 'Baja y moderada', 5),
        ], None),
        ('13', '13. Acuífero según la clasificación de la CONAGUA', [
            ('DEFICIT', 'Con déficit (sobreexplotado)', 10), ('DISPONIBILIDAD', 'Con disponibilidad', 5),
        ], None),
        ('14', '14. Cuenta con certificado de buen manejo forestal (nacional o internacional)', si_no(14, 5), None),
    ],
    'capturando-carbono': [  # RO CC 8.1.2 (sin puntos en la RO: 1 por criterio; la reforestación vale 2)
        ('I', 'I. Plantación comercial o reforestación apoyada por PROBOSQUE (se prioriza la reforestación)', [
            ('REFORESTACION', 'Reforestación apoyada por PROBOSQUE', 2),
            ('PLANTACION', 'Plantación comercial maderable o navideña apoyada', 1),
            ('NO', 'Ninguna', 0),
        ], None),
        ('II', 'II. Cumplió las actividades comprometidas en ejercicios anteriores', si_no(1), None),
        ('III', 'III. Predio en zona con riesgo de deforestación (Índice de Presión Económica o verificación de campo)', si_no(1), None),
        ('IV', 'IV. Áreas con cambio de uso de suelo, tala ilegal u otros factores de degradación', si_no(1), None),
        ('V', 'V. Predio dentro de un Área Natural Protegida federal o estatal', si_no(1), None),
        ('VI', 'VI. No cuenta con ningún otro apoyo de PROBOSQUE', si_no(1), None),
        ('VII', 'VII. Partes altas de cuencas, sitios prioritarios de biodiversidad o aves, recarga de acuíferos o conectividad', si_no(1), None),
        ('VIII', 'VIII. Predio cercano a zonas urbanas', si_no(1), None),
        ('IX', 'IX. El predio no es propiedad de dependencias federales, estatales o municipales', si_no(1), None),
        ('X', 'X. Pertenece a grupos prioritarios (mujeres, indígenas, afromexicanos, enfermedades crónicas, víctimas, repatriados, cuidadoras)', si_no(1), CUALQUIER_GRUPO),
    ],
    'plantaciones': [  # RO PS 8.1.2 (sin puntos en la RO: 1 por criterio)
        ('a', 'a) Realizó acondicionamiento de suelos en el polígono (reportado por la Delegación)', si_no(1), None),
        ('b', 'b) Pertenece a grupos prioritarios (mujeres, indígenas, enfermedades crónicas, víctimas, repatriados, cuidadoras, afromexicanos)', si_no(1), CUALQUIER_GRUPO),
        ('c', 'c) Fue beneficiaria en años anteriores y cumplió con la totalidad de la plantación', si_no(1), None),
        ('d', 'd) En años anteriores su plantación fue afectada por causas naturales o antropogénicas', si_no(1), None),
        ('e', 'e) Acredita fehacientemente la titularidad o representación legal', si_no(1), None),
        ('f', 'f) Mantenimiento: beneficiaria de tres años anteriores que concluyó al 100% sus actividades', si_no(1), None),
        ('h', 'h) El predio no es propiedad de dependencias federales, estatales o municipales', si_no(1), None),
    ],
}


def regla_de(programa):
    return PROGRAMA_REGLA.get(programa, 'FECHA')


def criterios_de(programa):
    return CRITERIOS.get(programa, []) if regla_de(programa) == 'CRITERIOS' else []


def maximo(programa):
    return sum(max(p for _, _, p in opciones) for _, _, opciones, _ in criterios_de(programa))


def sugerencias(programa, datos):
    """{clave: 'SI'} de los criterios que el formulario ya permite suponer (grupos prioritarios que marcó la persona)."""
    grupos = datos.get('gruposPrioritarios') or []
    grupos = [g for g in (grupos if isinstance(grupos, list) else [grupos]) if g and g != 'Ninguno']
    resultado = {}
    for clave, _, _, sugieren in criterios_de(programa):
        if sugieren and grupos and (sugieren == CUALQUIER_GRUPO or any(g in sugieren for g in grupos)):
            resultado[clave] = 'SI'
    return resultado


def faltantes(programa, respuestas):
    """Criterios sin respuesta válida (sus textos)."""
    return [texto for clave, texto, opciones, _ in criterios_de(programa)
            if respuestas.get(clave) not in {valor for valor, _, _ in opciones}]


def puntaje(programa, respuestas):
    total = 0
    for clave, _, opciones, _ in criterios_de(programa):
        total += next((p for valor, _, p in opciones if valor == respuestas.get(clave)), 0)
    return Decimal(total)
