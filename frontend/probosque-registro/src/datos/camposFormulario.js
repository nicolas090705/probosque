import { CONCEPTOS, PROGRAMAS, normalizarProgramaId } from "./catalogos";
import { validarDesglose } from "../utilidades/plantaciones";
import { MUNICIPIOS, delegacionDeMunicipio } from "./municipios";

// Formularios de registro por programa.
// El orden y los textos siguen los formatos oficiales que están en docs/analisis:
//   FO-PB-501A Solicitud Única: PSAHEM, Restauración (REEF), Plantaciones y Capturando Carbono
//   FO-PB-501B Solicitud Única: Manejo Forestal Sustentable
//   Solicitud Única PEG: Programa Estatal de Guardabosques
//
// Cada campo es un objeto { id, etiqueta, tipo, obligatorio, seccion, subseccion, ancho, ... }.
// Dos propiedades hacen el "si aplica" de los formatos:
//   visibleSi(respuestas)   → el campo solo aparece cuando la función devuelve true
//   obligatorio             → true/false, o una función(respuestas) para "obligatorio solo si..."
// Un campo oculto no se valida ni se envía al servidor.
// Otras dos propiedades opcionales:
//   calcular(respuestas)    → el valor lo pone el sistema (no se captura): la delegación sale del municipio
//   nota                    → texto de ayuda que se muestra debajo del campo
//   mascara                 → limpia lo tecleado: "nombre", "telefono", "clave", "folios", "correo" (utilidades/mascaras.js)
//   validar(respuestas)     → mensaje de error si el valor no cumple una regla de las RO ("" o undefined = bien)

// ---------- Constructores de campos ----------

const texto = (id, etiqueta, obligatorio = false, extra = {}) => ({
  id,
  etiqueta,
  tipo: "text",
  obligatorio,
  ...extra,
});

const numero = (id, etiqueta, obligatorio = false, extra = {}) => ({
  id,
  etiqueta,
  tipo: "number",
  obligatorio,
  ...extra,
});

const lista = (id, etiqueta, opciones, obligatorio = false, extra = {}) => ({
  id,
  etiqueta,
  tipo: "select",
  obligatorio,
  opciones: opciones.map((opcion) =>
    typeof opcion === "string" ? { valor: opcion, etiqueta: opcion } : opcion
  ),
  ...extra,
});

// Opciones en línea, como los "( )" del formato impreso
const opcionUnica = (id, etiqueta, opciones, obligatorio = false, extra = {}) => ({
  ...lista(id, etiqueta, opciones, obligatorio, extra),
  tipo: "radio",
});

// Varias casillas; "exclusiva" es la opción que borra las demás (por ejemplo "Ninguno")
const grupoCasillas = (id, etiqueta, opciones, extra = {}) => ({
  id,
  etiqueta,
  tipo: "checkbox-group",
  obligatorio: false,
  opciones: opciones.map((opcion) => ({ valor: opcion, etiqueta: opcion })),
  ...extra,
});

const archivo = (id, etiqueta, extra = {}) => ({
  id,
  etiqueta,
  tipo: "file",
  obligatorio: false,
  multiple: false,
  accept: ".pdf,.doc,.docx,.jpg,.jpeg,.png",
  ancho: "completo",
  ...extra,
});

// ---------- Condiciones "si aplica" ----------

const marcada = (respuestas, campo, opcion) =>
  Array.isArray(respuestas[campo]) && respuestas[campo].includes(opcion);
const algunaMarcada = (respuestas, campo) =>
  Array.isArray(respuestas[campo]) && respuestas[campo].length > 0;
const mayorQueCero = (valor) => Number(valor) > 0;

const esNucleoAgrario = (r) => r.tipoPersona === "Núcleo Agrario";
const esSociedad = (r) => r.tipoPersona === "Sociedad";
const esPersonaColectiva = (r) => esNucleoAgrario(r) || esSociedad(r);
const tieneRepresentante = (r) => r.representanteLegal === "Sí";
const esRefrendo = (r) => r.esRefrendo === "Sí";
// Refrendo (RO Capturando Carbono, requisitos, fracc. X): solo se exige la Solicitud Única, el
// FO-PB-502 y la CURP cuando la documentación legal del predio ya obra en los archivos de PROBOSQUE.
// Los demás documentos se pueden subir (por si cambiaron), pero dejan de ser obligatorios.
const salvoRefrendo = (r) => !esRefrendo(r);
const SUB_SEGUNDA = "Segunda persona beneficiaria";

// ---------- Secciones ----------

const SECCION_PERSONA = "I. Datos generales de la persona solicitante";
const SECCION_PREDIO = "II. Datos generales del predio";
const SECCION_PROGRAMA = "III. Programa a solicitar";
const SECCION_DOCUMENTOS = "IV. Documentación presentada";
const SECCION_DECLARATORIA = "Declaratoria de no litigio ni condicionante";

const TEXTO_DECLARATORIA =
  "Bajo protesta de decir verdad, manifiesto que el predio descrito en esta solicitud no presenta " +
  "problemas de litigio de cualquier índole, ni gravamen; que la documentación que se presenta no es " +
  "apócrifa o falsa; que no se cuenta con problemas de representación ni conflictos sociales, y que no " +
  "tiene como condicionante por parte de las autoridades en materia forestal la restauración de la " +
  "superficie que se propone, derivado de autorizaciones de aprovechamiento forestal, de cambio de uso " +
  "del suelo o de cualquier otro tipo, así como pago por servicios ambientales por concepto de captura " +
  "de carbono de otras dependencias gubernamentales o no gubernamentales.";

// Opciones de I.1 y 1.4 en cada formato (el 501B las redacta distinto)
const PERSONA_501A = ["Propietario", "Poseedor", "Núcleo Agrario", "Sociedad", "Otro"];
const PERSONA_501B = [
  "Propietario",
  { valor: "Poseedor", etiqueta: "Posesionario" },
  "Núcleo Agrario",
  "Sociedad",
  "Otro",
];

const GRUPOS_501A = [
  "Mujeres o grupo de mujeres",
  "Pueblos indígenas",
  "Comunidad afromexicana",
  "Con enfermedades crónico degenerativas",
  "Víctimas u ofendidas del delito",
  "Repatriadas",
  "Mujeres cuidadoras de hijas e hijos menores de edad, de mujeres privadas de su libertad por resolución judicial",
  "Ninguno",
];
const GRUPOS_501B = [
  "Grupos de mujeres y/o grupos indígenas",
  "Con enfermedades crónico degenerativas",
  "Víctimas u ofendidas del delito",
  "Repatriadas",
  "Mujeres cuidadoras de hijas e hijos menores de edad",
  "Mujeres privadas de su libertad por resolución judicial",
  "Comunidad y/o grupo de personas que se autoreconozcan como afromexicanos",
  "Ninguno",
];

// Una fila de la tabla I.3: nombre(s), primer apellido y segundo apellido en tercios
const filaNombre = (prefijo, subseccion, obligatorio, visibleSi) => {
  const extra = { seccion: SECCION_PERSONA, subseccion, ancho: "tercio", visibleSi };
  // La persona solicitante conserva los ids de siempre: Django los guarda en columnas propias
  const ids = prefijo
    ? [`${prefijo}Nombres`, `${prefijo}PrimerApellido`, `${prefijo}SegundoApellido`]
    : ["nombres", "apellidos", "segundoApellido"];
  return [
    texto(ids[0], "Nombre(s)", obligatorio, { ...extra, mascara: "nombre" }),
    texto(ids[1], "Primer apellido", obligatorio, { ...extra, mascara: "nombre" }),
    texto(ids[2], "Segundo apellido", false, { ...extra, mascara: "nombre" }),
  ];
};

// ---------- I. Persona solicitante (común a los dos formatos) ----------

const camposPersona = ({ opcionesPersona, grupos, segundaEnTabla }) => [
  opcionUnica("tipoPersona", "I.1 Tipo de persona solicitante", opcionesPersona, true, {
    seccion: SECCION_PERSONA,
    ancho: "completo",
  }),
  texto("otroTipoPersona", "Especifica el tipo de persona", true, {
    seccion: SECCION_PERSONA,
    visibleSi: (r) => r.tipoPersona === "Otro",
  }),
  // Si aplica: solo ejidos, comunidades, sociedades u "otro"
  texto("razonSocial", "I.2 Denominación o razón social", esPersonaColectiva, {
    seccion: SECCION_PERSONA,
    ancho: "completo",
    visibleSi: (r) => esPersonaColectiva(r) || r.tipoPersona === "Otro",
  }),

  // I.3 Tabla de nombres: el secretario y el tesorero solo existen en ejidos y comunidades
  ...filaNombre("", "I.3 Persona solicitante / Presidente(a)", true),
  ...filaNombre("secretario", "Secretario(a)", true, esNucleoAgrario),
  ...filaNombre("tesorero", "Tesorero(a)", true, esNucleoAgrario),

  opcionUnica("representanteLegal", "¿El trámite lo realiza un representante legal?", ["Sí", "No"], true, {
    seccion: SECCION_PERSONA,
    ancho: "completo",
  }),

  // Segunda persona beneficiaria (RO, requisitos, fracc. II): toda solicitud debe designarla.
  // En núcleos agrarios tiene que ser integrante del comisariado: se elige entre secretario(a)
  // y tesorero(a), que ya están en la tabla I.3. En el 501B se captura en la autorización.
  ...(segundaEnTabla
    ? [
        opcionUnica(
          "segundaPersonaCargo",
          "Integrante del comisariado que será la segunda persona beneficiaria",
          ["Secretario(a)", "Tesorero(a)"],
          true,
          { seccion: SECCION_PERSONA, subseccion: SUB_SEGUNDA, ancho: "completo", visibleSi: esNucleoAgrario }
        ),
        ...filaNombre("segundaPersona", SUB_SEGUNDA, true, (r) => !esNucleoAgrario(r)),
      ]
    : []),

  grupoCasillas(
    "gruposPrioritarios",
    "1.4 ¿La persona solicitante forma parte de uno de estos grupos? De ser así, indica cuáles (puedes elegir varios):",
    grupos,
    { seccion: SECCION_PERSONA, obligatorio: false, exclusiva: "Ninguno", ancho: "completo" }
  ),

  // Datos que necesita el sistema para avisar del trámite.
  // La CLABE ya no se pide aquí: los datos bancarios se capturan hasta que la solicitud se aprueba.
  texto("telefono", "Teléfono", true, { tipo: "tel", seccion: SECCION_PERSONA, subseccion: "Datos de contacto" }),
  texto("correo", "Correo electrónico para recibir notificaciones", true, {
    tipo: "email",
    seccion: SECCION_PERSONA,
    subseccion: "Datos de contacto",
  }),
  texto("direccion", "Domicilio", true, { seccion: SECCION_PERSONA, subseccion: "Datos de contacto", ancho: "completo" }),
];

// ---------- II. Predio ----------

const poligono = (extra = {}) =>
  archivo("validacionSig", "Polígono del predio georreferenciado (KML, KMZ, GeoJSON o Shapefile en .zip)", {
    accept: ".zip,.kml,.kmz,.geojson,.json",
    ...extra,
  });

// El municipio se elige de la lista oficial y la delegación se asigna sola: así no se puede
// mandar una solicitud a una delegación que no atiende ese municipio.
const municipioDelPredio = () =>
  lista("Municipio_predio", "Municipio", MUNICIPIOS, true, { seccion: SECCION_PREDIO });

const delegacionDelPredio = () =>
  texto("delegacion", "Delegación Regional Forestal que corresponde al predio", true, {
    seccion: SECCION_PREDIO,
    calcular: (r) => delegacionDeMunicipio(r.Municipio_predio),
    nota: "Se asigna según el municipio del predio (tabla de municipios de las Reglas de Operación).",
  });

const camposPredio501A = () => [
  texto("Nombre_predio", "Nombre del predio (con base en la documentación legal)", true, {
    seccion: SECCION_PREDIO,
    ancho: "completo",
  }),
  municipioDelPredio(),
  texto("Localidad_predio", "Población o localidad", true, { seccion: SECCION_PREDIO }),
  opcionUnica("pmfVigente", "Predio con PMF vigente", ["Sí", "No", "Certificado"], true, {
    seccion: SECCION_PREDIO,
  }),
  delegacionDelPredio(),
  poligono({ seccion: SECCION_PREDIO, obligatorio: true }),
];

const camposPredio501B = () => [
  texto("Nombre_predio", "Nombre del predio o predios (con base en la documentación legal)", true, {
    seccion: SECCION_PREDIO,
    ancho: "completo",
  }),
  municipioDelPredio(),
  texto("Localidad_predio", "Población o localidad", true, { seccion: SECCION_PREDIO }),
  numero("superficiePredio", "Superficie total del predio o predios (ha)", true, { seccion: SECCION_PREDIO }),
  delegacionDelPredio(),
];

// ---------- IV. Documentación ----------

const documento = (id, etiqueta, obligatorio, visibleSi, extra = {}) =>
  archivo(id, etiqueta, { seccion: SECCION_DOCUMENTOS, obligatorio, visibleSi, ...extra });

// Requisitos 1 a 8 del FO-PB-501A ("aplican para todos los programas", cada uno con su condición)
const documentos501A = () => [
  documento(
    "identificacionOficial",
    "1. Identificación oficial vigente con fotografía (si no trae domicilio, agrega comprobante de domicilio no mayor a tres meses)",
    salvoRefrendo,
    undefined,
    { multiple: true }
  ),
  documento("curp", "2. Clave Única de Registro de Población (CURP) actualizada", true),
  documento("registroPersona", "3. FO-PB-502 Registro de Información de la persona solicitante y/o beneficiaria", true),
  documento("acreditaPropiedad", "4. Documento con el que acredita la legal propiedad o posesión del terreno", salvoRefrendo),
  documento(
    "actaIncorporacion",
    "5. Acta de asamblea de incorporación a los Programas de PROBOSQUE, inscrita o presentada ante el RAN",
    salvoRefrendo,
    esNucleoAgrario
  ),
  documento(
    "actaRepresentantes",
    "6. Acta de asamblea de elección vigente de los órganos de representación (o credenciales vigentes del RAN)",
    salvoRefrendo,
    esNucleoAgrario
  ),
  documento(
    "actaConstitutiva",
    "7. Documento que acredite la legal constitución, protocolizado ante Notario Público, con facultades de administración",
    salvoRefrendo,
    esSociedad
  ),
  documento(
    "acreditacionRepresentante",
    "8. Documento vigente que acredite la representación legal, con facultades de administración y/o dominio",
    salvoRefrendo,
    tieneRepresentante
  ),
];

const declaratoria = {
  id: "declaracionNoLitigio",
  etiqueta: "Acepto la declaratoria de no litigio ni condicionante",
  ayuda: TEXTO_DECLARATORIA,
  tipo: "checkbox",
  obligatorio: true,
  seccion: SECCION_DECLARATORIA,
  ancho: "completo",
};

// ---------- Refrendo (encabezado del FO-PB-501A) ----------

const camposRefrendo = () => [
  opcionUnica("esRefrendo", "¿Es refrendo o mantenimiento de un apoyo de años anteriores?", ["Sí", "No"], true, {
    seccion: "Refrendo",
    ancho: "completo",
    nota:
      "En refrendo solo son obligatorios la CURP actualizada y el FO-PB-502, siempre que la documentación " +
      "legal del predio ya esté en los archivos de PROBOSQUE y siga vigente. El polígono se vuelve a cargar " +
      "porque puede cambiar de un año a otro.",
  }),
  texto("foliosRefrendo", "Folios de refrendo o mantenimiento (2021, 2022, 2023, 2024)", true, {
    mascara: "folios",
    seccion: "Refrendo",
    ancho: "completo",
    visibleSi: esRefrendo,
    nota: "Escribe el folio del apoyo anterior tal como aparece en tu contrato, por ejemplo PS-2025-0042.",
  }),
];

// Arma un formulario FO-PB-501A completo con la parte III del programa y sus documentos extra
const formulario501A = (camposPrograma, documentosPrograma = []) => [
  ...camposRefrendo(),
  ...camposPersona({ opcionesPersona: PERSONA_501A, grupos: GRUPOS_501A, segundaEnTabla: true }),
  ...camposPredio501A(),
  ...camposPrograma.map((campo) => ({ seccion: SECCION_PROGRAMA, ...campo })),
  ...documentos501A(),
  ...documentosPrograma,
  declaratoria,
];

// ---------- III. Programa a solicitar (FO-PB-501A) ----------

const SUB_PSA = "Pago por Servicios Ambientales Hidrológicos del Estado de México (PSAHEM)";
const camposServiciosAmbientales = formulario501A(
  [
    numero("superficieConvocatoriaEstatal", "Superficie a incorporar a la convocatoria estatal (ha)", true, {
      subseccion: SUB_PSA,
    }),
    opcionUnica("fondosConcurrentesPSA", "¿Es beneficiario de fondos concurrentes de PSA-CONAFOR?", ["Sí", "No"], true, {
      subseccion: SUB_PSA,
    }),
    numero("anioConvenioPSA", "Año de convenio", true, {
      subseccion: SUB_PSA,
      visibleSi: (r) => r.fondosConcurrentesPSA === "Sí",
    }),
    numero("superficieFondosPSA", "Superficie del convenio (ha)", true, {
      subseccion: SUB_PSA,
      visibleSi: (r) => r.fondosConcurrentesPSA === "Sí",
    }),
  ],
  [
    // 11. Certificado del Manejo Forestal (PSAHEM): aplica si el predio está certificado
    documento("certificadoManejo", "11. Certificado del Manejo Forestal (PSAHEM)", true, (r) => r.pmfVigente === "Certificado"),
  ]
);

const SUB_REEF = "Restauración Ecológica de Ecosistemas Forestales (REEF)";
const SUB_REEF_CONCEPTOS = "Superficie por concepto";
const camposRestauracion = formulario501A(
  [
    numero("superficieTotal", "Superficie total a incorporar (ha)", true, { subseccion: SUB_REEF }),
    numero("restauracionIntegral", "Restauración forestal integral (ha)", false, { subseccion: SUB_REEF_CONCEPTOS }),
    // RO RHF 7.1: modalidad uno (sin planta, obras de suelo) o dos (con planta). El backend la exige si pide hectáreas
    opcionUnica("modalidadRestauracion", "Modalidad de la restauración forestal integral", ["Modalidad uno", "Modalidad dos"], true, {
      subseccion: SUB_REEF_CONCEPTOS,
      visibleSi: (r) => mayorQueCero(r.restauracionIntegral),
    }),
    numero("bosquesAgua", "Bosques de Agua (ha)", false, { subseccion: SUB_REEF_CONCEPTOS }),
    numero("preservacionReforestacion2022", "Preservación de reforestaciones 2022 (ha)", false, { subseccion: SUB_REEF_CONCEPTOS, ancho: "tercio" }),
    numero("preservacionReforestacion2023", "Preservación de reforestaciones 2023 (ha)", false, { subseccion: SUB_REEF_CONCEPTOS, ancho: "tercio" }),
    numero("preservacionReforestacion2024", "Preservación de reforestaciones 2024 (ha)", false, { subseccion: SUB_REEF_CONCEPTOS, ancho: "tercio" }),
    // RO RHF 8.1.9 b) num. 14 y 8.1.1.1 m): no se apoya la misma área con otro programa del mismo propósito.
    // Lo revisa el Área Técnica en el dictamen (criterio de selección m).
    opcionUnica("beneficiadoOtroPrograma", "¿El predio recibe otro apoyo con el mismo propósito?", ["Sí", "No"], true, {
      subseccion: "Otros apoyos",
    }),
    texto("otroProgramaMismoProposito", "Indica el otro programa y lugar", true, {
      subseccion: "Otros apoyos",
      visibleSi: (r) => r.beneficiadoOtroPrograma === "Sí",
    }),
  ],
  [
    // 9. Aplica solo si se pide superficie de restauración forestal integral
    documento(
      "proyectoTecnicoRestauracion",
      "9. Proyecto Técnico de Restauración Forestal Integral (físico o digital)",
      true,
      (r) => mayorQueCero(r.restauracionIntegral)
    ),
  ]
);

const SUB_PLANT = "Plantaciones Sustentables";
const SUB_PLANT_1 = "1. Plantación Forestal Comercial Maderable y No Maderable";
const SUB_PLANT_3 = "3. Mantenimiento de Plantaciones Forestales Comerciales";
const SUB_PLANT_4 = "4. Mantenimiento de Plantaciones Navideñas";
const conceptoEs = (id) => (r) => r.concepto === id;
const hectareasPlantacion = [
  ["plantacionMaderable", "Maderable"],
  ["plantacionNavidena", "Navideño"],
  ["plantacionAgave", "Agave"],
  ["plantacionCelulosico", "Celulósico"],
  ["plantacionDendroenergeticos", "Dendroenergéticos"],
  ["plantacionFollaje", "Follaje"],
  ["plantacionBiocombustible", "Biocombustible"],
  ["plantacionOtros", "Otros"],
].map(([id, nombre]) =>
  numero(id, `${nombre} (ha)`, false, { subseccion: SUB_PLANT_1, ancho: "tercio", visibleSi: conceptoEs("plantacion") })
);

const camposPlantaciones = formulario501A(
  [
    lista(
      "concepto",
      "Concepto de apoyo",
      CONCEPTOS.map(({ id, nombre }) => ({ valor: id, etiqueta: nombre })),
      true,
      { subseccion: SUB_PLANT }
    ),
    // RO PS 7.2: las hectáreas por tipo de plantación (o por año) no pasan de la superficie del concepto
    numero("superficie", "Superficie solicitada para el concepto (ha)", true, { subseccion: SUB_PLANT, validar: validarDesglose }),
    numero("superficieTotal", "Total de superficie a incorporar (ha)", true, { subseccion: SUB_PLANT }),
    ...hectareasPlantacion,
    numero("sistemasAgroforestales", "2. Sistemas Agroforestales (ha)", false, {
      subseccion: SUB_PLANT_1,
      visibleSi: conceptoEs("plantacion"),
    }),
    ...[2022, 2023, 2024].map((anio) =>
      numero(`mantenimientoComercial${anio}`, `Superficie ${anio} (ha)`, false, {
        subseccion: SUB_PLANT_3,
        ancho: "tercio",
        visibleSi: conceptoEs("mantenimiento"),
      })
    ),
    numero("mantenimientoNavidenoAnio", "Año de establecimiento", true, {
      subseccion: SUB_PLANT_4,
      visibleSi: conceptoEs("navideno"),
    }),
    numero("mantenimientoNavidenoSuperficie", "Superficie solicitada (ha)", true, {
      subseccion: SUB_PLANT_4,
      visibleSi: conceptoEs("navideno"),
    }),
    opcionUnica("beneficiadoOtroPrograma", "¿El predio recibe otro apoyo con el mismo propósito?", ["Sí", "No"], true, {
      subseccion: "Otros apoyos",
    }),
    texto("otroProgramaMismoProposito", "Indica el otro programa y lugar", true, {
      subseccion: "Otros apoyos",
      visibleSi: (r) => r.beneficiadoOtroPrograma === "Sí",
    }),
  ],
  [
    // 10. Registro de plantación: aplica al Mantenimiento de Plantaciones Navideñas
    documento(
      "registroPlantacion",
      "10. Registro de plantación o comprobante de trámite (registro o bitácora), si cuenta con él",
      false,
      conceptoEs("navideno")
    ),
  ]
);

const SUB_CC = "Capturando Carbono";
const SUB_CC_TIPO = "Superficie por tipo";
const camposCarbono = formulario501A(
  [
    numero("superficieTotal", "Superficie total solicitada (ha)", true, { subseccion: SUB_CC }),
    numero("carbonMaderable", "Plantación Forestal Comercial: Maderable (ha)", false, { subseccion: SUB_CC_TIPO, ancho: "tercio" }),
    numero("carbonNavidena", "Plantación Forestal Comercial: Navideña (ha)", false, { subseccion: SUB_CC_TIPO, ancho: "tercio" }),
    numero("carbonReforestacion", "Reforestación (ha)", false, { subseccion: SUB_CC_TIPO, ancho: "tercio" }),
  ],
  [
    documento(
      "registroPlantacion",
      "10. Registro de plantación o comprobante de trámite (registro o bitácora), si cuenta con él",
      false
    ),
  ]
);

// ---------- FO-PB-501B · Manejo Forestal Sustentable ----------

const SUB_ETF = "a) Estudios técnicos forestales (ETF)";
const SUB_PSF = "Datos del Prestador de Servicios Forestales propuesto";
const SUB_FSC = "b) Certificación internacional FSC";
const ETF = {
  maderable: "Maderable",
  noMaderable: "No Maderable",
  pmf: "PMF Combinado",
  uma: "Unidades para la Conservación de la Vida Silvestre maderables (UMA)",
  dtu: "Documento Técnico Unificado (DTU)",
  preventivo: "Informe preventivo",
};
const FSC = {
  manejo: "Certificación para Manejo Forestal (de forma Grupal)",
  custodia: "Certificación para la Cadena de Custodia FSC",
  mantManejo: "Mantenimiento a la Certificación de manejo forestal en forma grupal",
  mantCustodia: "Mantenimiento a la Certificación para la Cadena de Custodia",
  servicios: "Declaración de servicios ecosistémicos",
};
// III. La persona elige UN concepto: a) estudios técnicos o b) certificación FSC, no los dos.
// Las solicitudes registradas antes de esta pregunta no tienen "conceptoApoyo": se deduce de lo que marcaron,
// así su lista de documentos (recepción y subsanación) no cambia.
const CONCEPTO = { etf: SUB_ETF, fsc: SUB_FSC };
const esConcepto = (clave, campo) => (r) =>
  r.conceptoApoyo ? r.conceptoApoyo === CONCEPTO[clave] : algunaMarcada(r, campo);
const conceptoEtf = esConcepto("etf", "estudiosTecnicos");
const conceptoFsc = esConcepto("fsc", "certificacionesFsc");
const pideEtf = (opcion) => (r) => conceptoEtf(r) && marcada(r, "estudiosTecnicos", opcion);
const pideFsc = (opcion) => (r) => conceptoFsc(r) && marcada(r, "certificacionesFsc", opcion);
const pideAlgunEtf = (r) => conceptoEtf(r) && algunaMarcada(r, "estudiosTecnicos");
// Mínimo de predios del grupo según la certificación grupal que pida (la más exigente manda)
const minimoPrediosGrupo = (r) => (pideFsc(FSC.manejo)(r) ? 3 : 2);

const camposManejoForestal = [
  ...camposPersona({ opcionesPersona: PERSONA_501B, grupos: GRUPOS_501B, segundaEnTabla: false }),
  ...camposPredio501B(),

  // RO MFS 8.1.1.3, inelegibles e): el predio no debe recibir apoyo de CONAFOR con el mismo propósito.
  // Django rechaza el registro si contesta "Sí".
  opcionUnica("apoyoConafor", "¿El predio recibe apoyos de CONAFOR con el mismo propósito?", ["No", "Sí"], true, {
    seccion: SECCION_PROGRAMA,
  }),
  // RO MFS 8.1.1.1: los predios de dependencias federales, estatales o municipales pasan a lista de espera
  // (en el listado van al final, después de los particulares y núcleos agrarios).
  opcionUnica("predioPublico", "¿El predio es propiedad de una dependencia federal, estatal o municipal?", ["No", "Sí"], true, {
    seccion: SECCION_PROGRAMA,
  }),
  opcionUnica("conceptoApoyo", "Concepto de apoyo que solicita (elige solo uno)", Object.values(CONCEPTO), true, {
    seccion: SECCION_PROGRAMA,
    ancho: "completo",
  }),
  grupoCasillas("estudiosTecnicos", "Estudios técnicos forestales que solicita", Object.values(ETF), {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_ETF,
    ancho: "completo",
    obligatorio: true, // solo cuenta si está visible: cuando eligió a)
    visibleSi: conceptoEtf,
  }),
  texto("recursosNoMaderables", "Recursos a aprovechar (Maderable / No Maderable)", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_ETF,
    ancho: "completo",
    visibleSi: (r) => pideEtf(ETF.maderable)(r) || pideEtf(ETF.noMaderable)(r),
  }),
  texto("recursosPmfCombinado", "Recursos a aprovechar no maderables (PMF Combinado)", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_ETF,
    ancho: "completo",
    visibleSi: pideEtf(ETF.pmf),
  }),
  texto("recursosUma", "Recursos a aprovechar (UMA)", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_ETF,
    ancho: "completo",
    visibleSi: pideEtf(ETF.uma),
  }),
  texto("recursosInformePreventivo", "Recursos a aprovechar (DTU / Informe preventivo)", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_ETF,
    ancho: "completo",
    visibleSi: (r) => pideEtf(ETF.dtu)(r) || pideEtf(ETF.preventivo)(r),
  }),

  // El prestador de servicios forestales elabora los estudios: aplica solo si pide algún ETF
  ...[
    texto("prestadorNombre", "Nombre", true, { ancho: "completo", mascara: "nombre" }),
    texto("registroForestalLibro", "Registro Forestal Nacional: Libro", true, { ancho: "tercio" }),
    texto("registroForestalTipo", "Tipo", true, { ancho: "tercio" }),
    texto("registroForestalVolumen", "Volumen", true, { ancho: "tercio" }),
    texto("registroForestalNumero", "Número", true, { ancho: "tercio" }),
    numero("registroForestalAnio", "Año", true, { ancho: "tercio" }),
    texto("prestadorDomicilio", "Domicilio", true, { ancho: "completo" }),
    texto("prestadorTelefono", "Teléfono", true, { tipo: "tel" }),
    texto("prestadorCorreo", "Correo electrónico", true, { tipo: "email" }),
  ].map((campo) => ({ ...campo, seccion: SECCION_PROGRAMA, subseccion: SUB_PSF, visibleSi: pideAlgunEtf })),

  grupoCasillas("certificacionesFsc", "Certificaciones que solicita", Object.values(FSC), {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_FSC,
    ancho: "completo",
    obligatorio: true, // solo cuenta si está visible: cuando eligió b)
    visibleSi: conceptoFsc,
  }),
  // RO MFS 7.2, tabla B: la certificación grupal pide 3 predios o más y su mantenimiento, 2 o más
  numero("prediosGrupo", "Número de predios que integran el grupo", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_FSC,
    visibleSi: (r) => pideFsc(FSC.manejo)(r) || pideFsc(FSC.mantManejo)(r),
    nota: "Certificación grupal: 3 predios o más. Mantenimiento grupal: 2 predios o más (RO, numeral 7.2).",
    validar: (r) => {
      const minimo = minimoPrediosGrupo(r);
      const predios = Number(r.prediosGrupo);
      if (r.prediosGrupo === undefined || r.prediosGrupo === "") return "";
      if (!Number.isInteger(predios) || predios < minimo) return `El grupo debe tener al menos ${minimo} predios.`;
      return "";
    },
  }),

  // IV. Documentación del FO-PB-501B (numeración del formato)
  documento(
    "identificacionOficial",
    "1. Identificación oficial vigente legible (si no trae domicilio, agrega comprobante de domicilio)",
    true,
    undefined,
    { multiple: true }
  ),
  documento("curp", "2. Clave Única de Registro de Población (CURP) actualizada", true),
  documento("acreditaPropiedad", "3. Documento con el que acredita la legal propiedad o posesión del terreno", true),
  documento(
    "actaRepresentantes",
    "4. Acta de asamblea de elección de los órganos de representación (o credenciales emitidas por el RAN)",
    true,
    esNucleoAgrario
  ),
  documento(
    "actaIncorporacion",
    "5. Acta de asamblea de incorporación a los Programas de PROBOSQUE, inscrita o presentada ante el RAN",
    true,
    esNucleoAgrario
  ),
  documento(
    "actaConstitutiva",
    "6. Documento que acredite la legal constitución y facultades de administración (personas jurídico colectivas)",
    true,
    esSociedad
  ),
  documento(
    "acreditacionRepresentante",
    "7. Documento que acredite la representación legal, emitido por Notario Público y protocolizado",
    true,
    tieneRepresentante
  ),
  // 8. El polígono es requisito de los Estudios Técnicos Forestales
  poligono({
    etiqueta: "8. Polígono(s) donde se propone realizar el estudio, georreferenciados (Shapefile en .zip, KML o GeoJSON)",
    seccion: SECCION_DOCUMENTOS,
    obligatorio: true,
    visibleSi: pideAlgunEtf,
  }),
  documento(
    "oficioAprovechamiento",
    "9. Oficio de Autorización del aprovechamiento de Recursos Forestales Maderables (PMF o DTU)",
    true,
    (r) => pideFsc(FSC.manejo)(r) || pideFsc(FSC.custodia)(r)
  ),
  documento(
    "autorizacionAlmacenamiento",
    "10 a) Autorización de funcionamiento del centro de almacenamiento (SEMARNAT) o código de cuantificación",
    true,
    pideFsc(FSC.custodia)
  ),
  documento(
    "cartaAbastecimiento",
    "10 b) Carta de abastecimiento de la materia prima (solo si se abastece de otros predios)",
    false,
    pideFsc(FSC.custodia)
  ),
  documento(
    "croquisIndustria",
    "10 d) / 12. Croquis de localización con coordenadas UTM de la industria",
    true,
    (r) => pideFsc(FSC.custodia)(r) || pideFsc(FSC.mantCustodia)(r)
  ),
  documento("certificadoManejo", "11. Copia del certificado de manejo forestal", true, pideFsc(FSC.mantManejo)),
  documento("certificadoCustodia", "12. Copia del certificado de la Cadena de Custodia", true, pideFsc(FSC.mantCustodia)),
  documento("certificadoFscPredio", "13. Copia del certificado internacional FSC del predio", true, pideFsc(FSC.servicios)),

  // Autorización del FO-PB-501B: la segunda persona beneficiaria es obligatoria (RO MFS, requisitos)
  texto("segundaPersonaNombres", "Nombre completo de la segunda persona beneficiaria", true, {
    mascara: "nombre",
    seccion: "Autorización",
    subseccion: SUB_SEGUNDA,
    nota: "En núcleos agrarios debe ser integrante del comisariado o su suplente.",
  }),
  texto("segundaPersonaDomicilio", "Domicilio de la segunda persona beneficiaria", true, {
    seccion: "Autorización",
    subseccion: SUB_SEGUNDA,
  }),
  declaratoria,
];

// ---------- Solicitud Única · Programa Estatal de Guardabosques (PEG) ----------

const SUB_PEG = "Programa Estatal de Guardabosques";
const SUB_PEG_NUCLEO = "Núcleo Agrario, Comunidad o Pueblo Originario";
const SUB_DOC_GUARDABOSQUE = "Documentación de la persona propuesta como Guardabosque";
const SUB_DOC_NUCLEO = "Documentación del Núcleo Agrario, Comunidad o Pueblo Originario";

const GRUPOS_PEG = [
  "Mujeres o grupo de mujeres",
  "Pueblos indígenas",
  "Comunidad afromexicana",
  "Jóvenes o grupo de jóvenes",
  "Ninguno",
];

const TEXTO_DECLARATORIA_PEG =
  "Bajo protesta de decir verdad, manifiesto que el predio descrito en esta solicitud no presenta " +
  "problemas de litigio de cualquier índole, ni gravamen; asimismo manifiesto que la documentación " +
  "que se presenta no es apócrifa o falsa, ni se cuenta con problemas de representación, ni conflictos sociales.";

const camposGuardabosques = [
  // I. Persona propuesta como Guardabosque (conserva los ids que Django guarda en Solicitud)
  ...filaNombre("", "Persona propuesta como Guardabosque", true),
  texto("tipoIdentificacion", "Identificación oficial (ej. INE, pasaporte)", true, {
    seccion: SECCION_PERSONA,
  }),
  texto("numeroIdentificacion", "Número de la identificación", true, {
    seccion: SECCION_PERSONA,
  }),
  texto("curpGuardabosque", "CURP", true, {
    seccion: SECCION_PERSONA,
  }),
  texto("nacionalidad", "Nacionalidad", true, {
    seccion: SECCION_PERSONA,
    nota: "Debe ser de nacionalidad mexicana (RO PEG 8.1.1.1).",
  }),
  opcionUnica("sexo", "Sexo", ["Hombre", "Mujer"], true, {
    seccion: SECCION_PERSONA,
    ancho: "tercio",
  }),
  numero("edad", "Edad", true, {
    seccion: SECCION_PERSONA,
    ancho: "tercio",
    validar: (r) => {
      if (r.edad === undefined || r.edad === "") return "";
      const edad = Number(r.edad);
      if (!Number.isInteger(edad) || edad < 18) return "La persona propuesta debe ser mayor de edad (18 años o más).";
      return "";
    },
  }),
  opcionUnica("sabeLeerEscribir", "¿Sabe leer y escribir?", ["Sí", "No"], true, {
    seccion: SECCION_PERSONA,
    ancho: "tercio",
  }),
  grupoCasillas(
    "gruposPrioritarios",
    "¿La persona solicitante forma parte de uno de estos grupos? De ser así, indica cuál:",
    GRUPOS_PEG,
    { seccion: SECCION_PERSONA, obligatorio: false, exclusiva: "Ninguno", ancho: "completo" }
  ),
  texto("telefono", "Teléfono", true, {
    tipo: "tel",
    seccion: SECCION_PERSONA,
    subseccion: "Datos de contacto",
  }),
  texto("correo", "Correo electrónico para recibir notificaciones", true, {
    tipo: "email",
    seccion: SECCION_PERSONA,
    subseccion: "Datos de contacto",
  }),
  texto("direccion", "Domicilio", true, {
    seccion: SECCION_PERSONA,
    subseccion: "Datos de contacto",
    ancho: "completo",
  }),

  // II. Datos generales del Núcleo Agrario, Comunidad o Pueblo Originario
  opcionUnica(
    "tipoPersona",
    "Tipo de solicitante",
    ["Núcleo Agrario", "Comunidad", "Pueblo Originario"],
    true,
    { seccion: SECCION_PREDIO, subseccion: SUB_PEG_NUCLEO, ancho: "completo" }
  ),
  texto("razonSocial", "Nombre del Núcleo Agrario, Comunidad o Pueblo Originario", true, {
    seccion: SECCION_PREDIO,
    subseccion: SUB_PEG_NUCLEO,
    ancho: "completo",
  }),
  texto("Nombre_predio", "Nombre del predio (con base en la documentación legal)", true, {
    seccion: SECCION_PREDIO,
    subseccion: SUB_PEG_NUCLEO,
    ancho: "completo",
  }),
  municipioDelPredio(),
  texto("Localidad_predio", "Población o localidad", true, {
    seccion: SECCION_PREDIO,
  }),
  opcionUnica("pmfVigente", "Predio con PMF vigente", ["Sí", "No", "Certificado"], true, {
    seccion: SECCION_PREDIO,
  }),
  delegacionDelPredio(),
  texto("vigenciaAsamblea", "Vigencia de la Asamblea solicitante", true, {
    seccion: SECCION_PREDIO,
  }),
  opcionUnica("cuentaApoyoProbosque", "¿Cuenta con apoyo otorgado por PROBOSQUE?", ["Sí", "No"], true, {
    seccion: SECCION_PREDIO,
  }),
  texto("cualApoyoProbosque", "¿Cuál apoyo de PROBOSQUE?", true, {
    seccion: SECCION_PREDIO,
    ancho: "completo",
    visibleSi: (r) => r.cuentaApoyoProbosque === "Sí",
  }),
  texto("presidenteNombre", "Nombre del Presidente(a) del Comisariado", true, {
    seccion: SECCION_PREDIO,
    subseccion: "Autoridades del Núcleo Agrario, Comunidad o Pueblo Originario",
    ancho: "tercio",
  }),
  texto("secretarioNombre", "Nombre del Secretario(a) del Comisariado", true, {
    seccion: SECCION_PREDIO,
    subseccion: "Autoridades del Núcleo Agrario, Comunidad o Pueblo Originario",
    ancho: "tercio",
  }),
  texto("tesoreroNombre", "Nombre del Tesorero(a) del Comisariado", true, {
    seccion: SECCION_PREDIO,
    subseccion: "Autoridades del Núcleo Agrario, Comunidad o Pueblo Originario",
    ancho: "tercio",
  }),

  // III. Programa a solicitar
  numero("superficieVigilar", "Superficie forestal a vigilar (ha)", true, {
    seccion: SECCION_PROGRAMA,
    subseccion: SUB_PEG,
    validar: (r) => {
      if (r.superficieVigilar === undefined || r.superficieVigilar === "") return "";
      return Number(r.superficieVigilar) > 0 ? "" : "La superficie a vigilar debe ser mayor que cero.";
    },
  }),

  // IV. Documentación de la persona propuesta como Guardabosque (1 a 9)
  documento(
    "identificacionOficial",
    "1. Identificación oficial vigente con fotografía (si no trae domicilio, agrega comprobante de domicilio no mayor a tres meses)",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE, multiple: true }
  ),
  documento("curp", "2. Clave Única de Registro de Población (CURP) actualizada", true, undefined, {
    subseccion: SUB_DOC_GUARDABOSQUE,
  }),
  documento("actaNacimiento", "3. Copia del acta de nacimiento certificada", true, undefined, {
    subseccion: SUB_DOC_GUARDABOSQUE,
  }),
  documento(
    "constanciaNucleoAgrario",
    "4. Credencial del RAN (representantes), certificado parcelario a nombre de la persona propuesta o constancia de pertenecer al núcleo agrario, comunidad o pueblo originario",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE }
  ),
  documento(
    "noAntecedentesPenales",
    "5. Informe de no antecedentes penales expedido por la FGJEM (vigencia no mayor a 90 días naturales)",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE }
  ),
  documento(
    "certificadoMedico",
    "6. Certificado médico (vigencia no mayor a 90 días naturales)",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE }
  ),
  documento(
    "comprobanteDomicilio",
    "7. Comprobante de domicilio (vigencia no mayor a 90 días naturales)",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE }
  ),
  documento(
    "contratoAdhesionGuardabosque",
    "8. Contrato de Adhesión para realizar la función de Guardabosque",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE }
  ),
  documento(
    "fotografiaInfantil",
    "9. Fotografía tamaño infantil reciente (digital en formato JPG, tamaño 160x200 píxeles)",
    true,
    undefined,
    { subseccion: SUB_DOC_GUARDABOSQUE, accept: ".jpg,.jpeg" }
  ),

  // IV. Documentación del Núcleo Agrario, Comunidad o Pueblo Originario (10 a 15)
  documento(
    "acreditaPropiedad",
    "10. Documento con el que acredita la legal propiedad o posesión del terreno (carpeta básica, ADDATE o ADDATBC)",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),
  documento(
    "actaRepresentantes",
    "11. Acta de asamblea de elección de órganos de representación inscrita ante el RAN",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),
  documento(
    "actaDesignacionGuardabosque",
    "12. Acta de asamblea en la que se designe a la persona propuesta para fungir como Guardabosque",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),
  documento(
    "escritoNoConflictos",
    "13. Escrito libre bajo protesta de decir verdad de la no existencia de conflictos internos en el núcleo agrario, comunidad o pueblo originario",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),
  documento(
    "cartaNoSanciones",
    "14. Carta firmada por los integrantes del comisariado donde manifiestan que no cuentan con sanciones administrativas o adeudo con PROBOSQUE",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),
  documento(
    "cartaProteccionAfluentes",
    "15. Carta compromiso de protección de afluentes",
    true,
    undefined,
    { subseccion: SUB_DOC_NUCLEO }
  ),

  // Declaratoria
  {
    ...declaratoria,
    ayuda: TEXTO_DECLARATORIA_PEG,
  },
];

// ---------- Catálogo y utilidades ----------

export const FORMULARIOS_POR_PROGRAMA = {
  plantaciones: {
    nombre: "FO-PB-501A Solicitud Única - Plantaciones Sustentables",
    campos: camposPlantaciones,
  },
  "servicios-ambientales": {
    nombre: "FO-PB-501A Solicitud Única - Pago por Servicios Ambientales Hidrológicos",
    campos: camposServiciosAmbientales,
  },
  restauracion: {
    nombre: "FO-PB-501A Solicitud Única - Restauración Ecológica de Ecosistemas Forestales",
    campos: camposRestauracion,
  },
  "capturando-carbono": {
    nombre: "FO-PB-501A Solicitud Única - Capturando Carbono (Procarbono)",
    campos: camposCarbono,
  },
  "manejo-forestal": {
    nombre: "FO-PB-501B Solicitud Única - Manejo Forestal Sustentable",
    campos: camposManejoForestal,
  },
  guardabosques: {
    nombre: "Solicitud Única - Programa Estatal de Guardabosques",
    campos: camposGuardabosques,
  },
};

export const PROGRAMAS_CON_FORMULARIO = PROGRAMAS.filter(
  ({ id }) => FORMULARIOS_POR_PROGRAMA[id]
);

export function formularioDePrograma(programaId) {
  return FORMULARIOS_POR_PROGRAMA[normalizarProgramaId(programaId)] ?? null;
}

export function camposDeConvocatoria(convocatoria) {
  const formulario = formularioDePrograma(convocatoria?.programa);
  if (formulario) return formulario.campos;
  if (Array.isArray(convocatoria?.campos) && convocatoria.campos.length) {
    return convocatoria.campos;
  }
  return camposPlantaciones;
}

// "Si aplica": ¿se muestra este campo con lo que la persona ya contestó?
export function campoVisible(campo, respuestas = {}) {
  return typeof campo.visibleSi === "function" ? Boolean(campo.visibleSi(respuestas)) : true;
}

// ¿Es obligatorio en este momento? (solo cuenta si además está visible)
export function campoObligatorio(campo, respuestas = {}) {
  if (!campoVisible(campo, respuestas)) return false;
  return typeof campo.obligatorio === "function"
    ? Boolean(campo.obligatorio(respuestas))
    : Boolean(campo.obligatorio);
}

// Etiqueta con su subsección, para leerla fuera del formulario: "Secretario(a) · Nombre(s)"
export const etiquetaCompleta = (campo) =>
  campo.subseccion ? `${campo.subseccion} · ${campo.etiqueta}` : campo.etiqueta;

export function formatearRespuesta(campo, respuesta) {
  if (campo.tipo === "checkbox") {
    return respuesta === undefined || respuesta === null || respuesta === ""
      ? ""
      : respuesta
        ? "Sí"
        : "No";
  }

  const respuestas = Array.isArray(respuesta) ? respuesta : [respuesta];
  return respuestas
    .filter((valor) => valor !== undefined && valor !== null && valor !== "")
    .map((valor) => {
      const opcion = campo.opciones?.find((item) => item.valor === valor);
      return opcion?.etiqueta ?? String(valor);
    })
    .join(", ");
}