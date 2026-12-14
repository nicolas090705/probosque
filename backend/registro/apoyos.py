"""Monto del apoyo de Manejo Forestal Sustentable (RO MFS 2026, numeral 7.2).

El monto no lo captura nadie: sale de lo que la persona marcó en el formulario FO-PB-501B
(estudios técnicos y certificaciones FSC) y de la superficie del predio.
Los textos de las opciones son los mismos que manda el frontend (camposFormulario.js).

Uso:
    calcular_apoyo_mfs(solicitud.datos_programa)
    → {'conceptos': [{'numero': 1, 'modalidad': '...', 'monto': 165000.0}], 'total': ..., 'primera': ..., 'segunda': ...}
Si la solicitud no encaja en ninguna modalidad de la tabla lanza ValueError con el motivo.
"""
from decimal import Decimal

PROGRAMA_MFS = 'manejo-forestal'  # clave del programa (registro_programa.clave)

# Opciones del formulario
MADERABLE = 'Maderable'
NO_MADERABLE = 'No Maderable'
PMF_COMBINADO = 'PMF Combinado'
UMA = 'Unidades para la Conservación de la Vida Silvestre maderables (UMA)'
DTU = 'Documento Técnico Unificado (DTU)'
PREVENTIVO = 'Informe preventivo'

FSC_MANEJO = 'Certificación para Manejo Forestal (de forma Grupal)'
FSC_CUSTODIA = 'Certificación para la Cadena de Custodia FSC'
FSC_MANT_MANEJO = 'Mantenimiento a la Certificación de manejo forestal en forma grupal'
FSC_MANT_CUSTODIA = 'Mantenimiento a la Certificación para la Cadena de Custodia'
FSC_SERVICIOS = 'Declaración de servicios ecosistémicos'

# Tabla A) Estudios Técnicos Forestales. Los dos PMF dependen de la superficie:
# (más de X hectáreas, número de modalidad en la RO, monto). Se revisa de la más grande a la más chica.
PMF_POR_SUPERFICIE = {
    MADERABLE: [
        (250, 1, 'PMF Maderable (más de 250 ha)', 165_000),
        (95, 3, 'PMF Maderable (más de 95 y hasta 250 ha)', 65_000),
        (7, 5, 'PMF Maderable (más de 7 y hasta 95 ha)', 30_000),
    ],
    PMF_COMBINADO: [
        (250, 2, 'PMF Maderable y Estudio de no maderables (más de 250 ha)', 175_000),
        (95, 4, 'PMF Maderable y Estudio de no maderables (más de 95 y hasta 250 ha)', 75_000),
        (7, 6, 'PMF Maderable y Estudio de no maderables (más de 7 y hasta 95 ha)', 30_000),
    ],
}
ETF_FIJOS = {
    NO_MADERABLE: (7, 'Estudio Técnico para el Aprovechamiento de Recursos Forestales no Maderables', 25_000),
    DTU: (8, 'Documento Técnico Unificado de Aprovechamiento Forestal Maderable', 175_000),
    UMA: (9, 'Unidades de Manejo de Vida Silvestre', 30_000),
    PREVENTIVO: (10, 'Informe Preventivo', 30_000),
}

# Tabla B) Certificación Internacional FSC. Donde la RO separa acompañamiento, certificación
# y administrador de recursos, aquí va la suma.
FSC = {
    FSC_MANEJO: (11, 'Certificación de manejo forestal FSC grupal', 210_000 + 350_000 + 40_000),
    FSC_CUSTODIA: (12, 'Certificación de cadena de custodia FSC', 60_000 + 80_000),
    FSC_MANT_MANEJO: (13, 'Mantenimiento a la certificación de manejo forestal grupal', 130_000),
    FSC_MANT_CUSTODIA: (14, 'Mantenimiento a la certificación de cadena de custodia', 95_600),
    FSC_SERVICIOS: (15, 'Declaración de servicios ecosistémicos', 20_000),
}

# Ministraciones (tabla de entregables del numeral 7.2): ETF 70% / 30%, FSC 50% / 50%
PRIMERA_ETF = Decimal('0.70')
PRIMERA_FSC = Decimal('0.50')


def _lista(datos, campo):
    valor = datos.get(campo) or []
    return valor if isinstance(valor, list) else [valor]


def _superficie(datos):
    try:
        return Decimal(str(datos.get('superficiePredio')))
    except Exception:
        return None


# Número de predios por grupo (tabla B): la certificación grupal pide 3 o más; su mantenimiento, 2 o más
MINIMO_PREDIOS_GRUPO = {FSC_MANEJO: 3, FSC_MANT_MANEJO: 2}


def calcular_apoyo_mfs(datos):
    estudios = _lista(datos, 'estudiosTecnicos')
    certificaciones = _lista(datos, 'certificacionesFsc')
    if not estudios and not certificaciones:
        raise ValueError('Elige al menos un estudio técnico o una certificación FSC.')

    # El PMF Combinado ya incluye el maderable y el estudio de no maderables: pedirlos juntos pagaría doble
    if PMF_COMBINADO in estudios and (MADERABLE in estudios or NO_MADERABLE in estudios):
        raise ValueError('El PMF Combinado ya incluye el maderable y el no maderable: elige solo el combinado.')

    conceptos = []  # (numero, modalidad, monto, porcentaje de la primera ministración)
    for opcion in estudios:
        if opcion in PMF_POR_SUPERFICIE:
            superficie = _superficie(datos)
            if superficie is None:
                raise ValueError('Escribe la superficie del predio para calcular el monto del Programa de Manejo.')
            fila = next((f for f in PMF_POR_SUPERFICIE[opcion] if superficie > f[0]), None)
            if not fila:
                raise ValueError('El Programa de Manejo Forestal solo se apoya en predios de más de 7 hectáreas (RO 7.2).')
            _, numero, modalidad, monto = fila
        elif opcion in ETF_FIJOS:
            numero, modalidad, monto = ETF_FIJOS[opcion]
        else:
            raise ValueError(f'"{opcion}" no es un estudio técnico de las Reglas de Operación.')
        conceptos.append((numero, modalidad, Decimal(monto), PRIMERA_ETF))

    grupales = [MINIMO_PREDIOS_GRUPO[c] for c in certificaciones if c in MINIMO_PREDIOS_GRUPO]
    if grupales:
        minimo = max(grupales)
        try:
            predios = int(str(datos.get('prediosGrupo', '')).strip())
        except ValueError:
            raise ValueError('Escribe el número de predios que integran el grupo de la certificación FSC.')
        if predios < minimo:
            raise ValueError(
                f'La certificación FSC grupal pide un grupo de al menos {minimo} predios (RO 7.2); escribiste {predios}.'
            )

    for opcion in certificaciones:
        if opcion not in FSC:
            raise ValueError(f'"{opcion}" no es una certificación de las Reglas de Operación.')
        numero, modalidad, monto = FSC[opcion]
        conceptos.append((numero, modalidad, Decimal(monto), PRIMERA_FSC))

    # Cada modalidad se apoya una sola vez (columna "Número máximo de apoyos" = 1); el set quita repetidos
    conceptos = sorted(set(conceptos))
    total = sum(c[2] for c in conceptos)
    primera = sum(c[2] * c[3] for c in conceptos)
    return {
        'conceptos': [{'numero': n, 'modalidad': m, 'monto': float(monto)} for n, m, monto, _ in conceptos],
        'total': float(total),
        'primera': float(primera),
        'segunda': float(total - primera),
    }


# =====================================================================================
# Restauración Hidrológico-Forestal (RO RHF 2026, numeral 7.2)
# =====================================================================================
# Igual que MFS, el monto no lo captura nadie: es tarifa por hectárea × hectáreas de cada concepto.
# Las hectáreas salen del formulario FO-PB-501A mientras no hay visita de campo; cuando la Delegación
# registra el Diagnóstico Técnico (HU-2.2-01) se usan las que verificó en campo, porque la RO 8.1.7 g)
# dice que la superficie "será verificada en campo, georreferenciada y aceptada como dato definitivo".

PROGRAMA_RHF = 'restauracion'

# Clave de cada concepto (la usan el diagnóstico técnico y la verificación final)
RFI_UNO = 'RFI_UNO'
RFI_DOS = 'RFI_DOS'
BOSQUES_AGUA = 'BOSQUES_AGUA'
PRESERVACION = 'PRESERVACION'

# concepto: (numeral de la RO, nombre, pesos por hectárea al año, ¿lleva planta?)
TARIFAS_RHF = {
    RFI_UNO: ('7.2.1.1', 'Restauración Forestal Integral · Modalidad uno', 30_000, False),  # RO 7.1: sin planta
    RFI_DOS: ('7.2.1.2', 'Restauración Forestal Integral · Modalidad dos', 14_000, True),
    BOSQUES_AGUA: ('7.2.2', 'Bosques de agua', 3_500, True),
    PRESERVACION: ('7.2.3', 'Preservación de reforestaciones establecidas', 3_000, True),
}

# Los cuatro conceptos se pagan 70% al firmar el contrato y 30% al concluir (RO 7.2.1.1 a 7.2.3)
PRIMERA_RHF = Decimal('0.70')

# RO 8.1.1.1 c) y 10.1 r): superficie mínima solicitada y superficie mínima de cada polígono
SUPERFICIE_MINIMA_RHF = Decimal('0.5')
POLIGONO_MINIMO_RHF = Decimal('0.25')

# Valores de la lista "Modalidad" del formulario (camposFormulario.js)
MODALIDAD_UNO = 'Modalidad uno'
MODALIDAD_DOS = 'Modalidad dos'
CAMPOS_PRESERVACION = ['preservacionReforestacion2022', 'preservacionReforestacion2023', 'preservacionReforestacion2024']


def _hectareas(valor):
    """'12.5' → Decimal('12.5'); vacío o texto → 0."""
    try:
        numero = Decimal(str(valor))
    except Exception:
        return Decimal(0)
    return numero if numero > 0 else Decimal(0)


def hectareas_rhf_del_formulario(datos):
    """Hectáreas por concepto que la persona pidió en el FO-PB-501A: {'RFI_UNO': Decimal, ...} (solo > 0)."""
    hectareas = {}
    integral = _hectareas(datos.get('restauracionIntegral'))
    if integral:
        modalidad = datos.get('modalidadRestauracion')
        if modalidad not in (MODALIDAD_UNO, MODALIDAD_DOS):
            raise ValueError('Elige la modalidad de la Restauración Forestal Integral (uno o dos), RO 7.2.1.')
        hectareas[RFI_UNO if modalidad == MODALIDAD_UNO else RFI_DOS] = integral
    if _hectareas(datos.get('bosquesAgua')):
        hectareas[BOSQUES_AGUA] = _hectareas(datos.get('bosquesAgua'))
    preservacion = sum((_hectareas(datos.get(c)) for c in CAMPOS_PRESERVACION), Decimal(0))
    if preservacion:
        hectareas[PRESERVACION] = preservacion
    return hectareas


def validar_formulario_rhf(datos):
    """Reglas del FO-PB-501A de Restauración que se revisan al registrar (servicio 1.2). ValueError si no cumple."""
    total = _hectareas(datos.get('superficieTotal'))
    if total < SUPERFICIE_MINIMA_RHF:
        raise ValueError(f'La superficie mínima del Programa es de {SUPERFICIE_MINIMA_RHF} ha (RO 8.1.1.1 inciso c).')
    hectareas = hectareas_rhf_del_formulario(datos)
    if not hectareas:
        raise ValueError('Escribe las hectáreas de al menos un concepto de apoyo (RO 7.2).')
    suma = sum(hectareas.values(), Decimal(0))
    if suma > total:
        raise ValueError(f'Las hectáreas por concepto ({float(suma):g} ha) no pueden sumar más que la superficie total ({float(total):g} ha).')


def calcular_apoyo_rhf(hectareas):
    """hectareas = {concepto: Decimal}. Regresa el mismo formato que calcular_apoyo_mfs."""
    if not hectareas:
        raise ValueError('La solicitud no tiene hectáreas en ningún concepto de apoyo.')
    conceptos, total = [], Decimal(0)
    for clave, ha in hectareas.items():
        numeral, nombre, tarifa, _ = TARIFAS_RHF[clave]
        monto = (Decimal(ha) * tarifa).quantize(Decimal('0.01'))
        total += monto
        conceptos.append({
            'numero': numeral, 'concepto': clave, 'modalidad': f'{nombre} ({float(Decimal(ha)):g} ha × ${tarifa:,})',
            'hectareas': float(ha), 'monto': float(monto),
        })
    primera = (total * PRIMERA_RHF).quantize(Decimal('0.01'))
    return {'conceptos': conceptos, 'total': float(total), 'primera': float(primera), 'segunda': float(total - primera)}


def lleva_planta(hectareas):
    """RO 7.1: todos los conceptos reciben planta, menos la Restauración Forestal Integral modalidad uno."""
    return any(TARIFAS_RHF[clave][3] for clave in hectareas)


# =====================================================================================
# Programa Estatal de Guardabosques (RO PEG 2026, numeral 7.2.1)
# =====================================================================================
# El monto es fijo por ejercicio fiscal ($25,550.00 por Guardabosque) y no depende de las
# hectáreas a vigilar; se divide hasta en cuatro ministraciones ($6,387.50 cada una).

PROGRAMA_PEG = 'guardabosques'

MONTO_FIJO_PEG = Decimal('25550.00')
MINISTRACIONES_PEG = 4


def calcular_apoyo_peg(datos=None):
    """Regresa el monto fijo anual del PEG con el mismo formato que calcular_apoyo_mfs y calcular_apoyo_rhf."""
    por_ministracion = (MONTO_FIJO_PEG / MINISTRACIONES_PEG).quantize(Decimal('0.01'))
    return {
        'conceptos': [{
            'numero': '7.2.1',
            'modalidad': 'Apoyo monetario individual · Programa Estatal de Guardabosques',
            'monto': float(MONTO_FIJO_PEG),
        }],
        'total': float(MONTO_FIJO_PEG),
        'primera': float(por_ministracion),
        'segunda': float(por_ministracion),
        'ministraciones': MINISTRACIONES_PEG,
        'por_ministracion': float(por_ministracion),
    }