import { nombrePrograma } from "../datos/catalogos";
import { clausulasDe, clausulasDePrograma } from "../datos/clausulasContrato";
import { campoVisible, formatearRespuesta, formularioDePrograma } from "../datos/camposFormulario";
import { etiquetaCorta } from "./nombresDocumentos";
import { VOTO } from "./listados";
import { apoyoDe, fechaLarga, pesos } from "./reglas";

// Documentos oficiales que genera el sistema: el acuse de recepción, el dictamen jurídico y el contrato.
// Cada función arma un "modelo" (título, secciones, firmas) con puro texto. Ese mismo modelo
// se dibuja en pantalla (componentes/DocumentoOficial.jsx) y se convierte en PDF (utilidades/pdf.js),
// así lo que se ve y lo que se descarga siempre dicen lo mismo.
//
// Modelo: { archivo, titulo, subtitulo, folio, fecha, secciones: [{ titulo, filas, lista, parrafos }], firmas, pie }

const nombreDe = (r, prefijo) =>
  (prefijo
    ? [r[`${prefijo}Nombres`], r[`${prefijo}PrimerApellido`], r[`${prefijo}SegundoApellido`]]
    : [r.nombres, r.apellidos, r.segundoApellido]
  )
    .filter(Boolean)
    .join(" ");

// La segunda persona beneficiaria: en núcleos agrarios es el secretario(a) o tesorero(a) elegido
export function segundaPersonaDe(r) {
  if (r.segundaPersonaCargo) {
    const prefijo = r.segundaPersonaCargo.startsWith("Secretario") ? "secretario" : "tesorero";
    return [nombreDe(r, prefijo), r.segundaPersonaCargo].filter(Boolean).join(" · ");
  }
  return nombreDe(r, "segundaPersona");
}

// "9 de diciembre de 2026, 10:35" para el sello de una firma electrónica
const fechaHoraLarga = (iso) =>
  new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

// Firma electrónica del rol que genera el documento: { texto, sello }. "cuando" es la fecha y hora de la firma
// (ISO); si solo trae la fecha (AAAA-MM-DD, como las que guarda Django en un DateField) el sello lleva solo el día,
// para no inventar una hora (y para que la medianoche UTC no se vuelva el día anterior en México).
const momentoDe = (cuando) => (/^\d{4}-\d{2}-\d{2}$/.test(cuando) ? fechaLarga(cuando) : fechaHoraLarga(cuando));
export function firmaElectronica(texto, cuando, detalle = "") {
  const momento = momentoDe(cuando || new Date().toISOString());
  return { texto, sello: `Firmado electrónicamente\n${momento}${detalle ? `\n${detalle}` : ""}` };
}

// Una firma puede ser solo el texto bajo el renglón ("Persona beneficiaria") o, si ya se firmó,
// { texto, sello }: el sello va sobre el renglón ("Firmado electrónicamente · fecha y hora")
export const textoDeFirma = (firma) => (typeof firma === "string" ? firma : firma.texto);

// Quita las filas sin valor para no imprimir renglones vacíos
// "2026-12-08T10:15:00-06:00" → "8 de diciembre de 2026, 10:15 h" (hora de la Ciudad de México)
export const fechaHora = (iso) =>
  iso
    ? new Date(iso).toLocaleString("es-MX", {
        timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: false,
      }) + " h"
    : "";

const filas = (pares) => pares.filter(([, valor]) => valor !== undefined && valor !== null && valor !== "");

const seccionExpediente = (solicitud, convocatoria) => {
  const r = solicitud.respuestas;
  return [
    {
      titulo: "Persona solicitante",
      filas: filas([
        ["Nombre", nombreDe(r)],
        ["Tipo de persona", r.tipoPersona],
        ["Denominación o razón social", r.razonSocial],
        ["Segunda persona beneficiaria", segundaPersonaDe(r)],
        ["Correo para notificaciones", r.correo],
        ["Teléfono", r.telefono],
      ]),
    },
    {
      titulo: "Predio",
      filas: filas([
        ["Programa", convocatoria ? nombrePrograma(convocatoria.programa) : ""],
        ["Nombre del predio", r.Nombre_predio],
        ["Municipio", r.Municipio_predio],
        ["Población o localidad", r.Localidad_predio],
        ["Delegación Regional Forestal", r.delegacion],
        ["Polígono georreferenciado", solicitud.poligono ? "Cargado y validado" : "Sin polígono"],
      ]),
    },
  ];
};

// Documentos del expediente con la etiqueta del requisito: "2. CURP actualizada: curp.pdf"
function documentosPresentados(solicitud, campos) {
  const r = solicitud.respuestas;
  return campos
    .filter((campo) => campo.tipo === "file" && campoVisible(campo, r))
    .map((campo) => {
      const archivos = solicitud.documentos.filter((d) => d.tipo === campo.id).map((d) => d.nombre);
      return archivos.length ? `${campo.etiqueta}: ${archivos.join(", ")}` : null;
    })
    .filter(Boolean);
}

// ---------- Acuse de recepción (comprobante del FO-PB-501) ----------

export function acuseDe({ solicitud, convocatoria, campos }) {
  const r = solicitud.respuestas;
  const formato = formularioDePrograma(convocatoria?.programa)?.nombre ?? "Solicitud Única";
  return {
    archivo: `Acuse_${solicitud.folio}.pdf`,
    titulo: "Acuse de recepción de solicitud",
    subtitulo: `Comprobante de recepción de solicitud y documentos · ${formato}`,
    folio: solicitud.folio,
    fecha: fechaLarga(solicitud.registradaEl),
    secciones: [
      {
        titulo: "Solicitud",
        filas: filas([
          ["Folio", solicitud.folio],
          ["Fecha de recepción", fechaLarga(solicitud.registradaEl)],
          ["Tipo de trámite", r.esRefrendo === "Sí" ? "Refrendo" : "Solicitud nueva"],
          ["Folios de refrendo", r.esRefrendo === "Sí" ? r.foliosRefrendo : ""],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      { titulo: "Documentación presentada", lista: documentosPresentados(solicitud, campos) },
      {
        titulo: "Plazos del trámite",
        parrafos: [
          `La Delegación Regional Forestal ${r.delegacion ?? ""} cotejará la documentación. Si falta algún ` +
            `documento se te avisará a más tardar el ${fechaLarga(solicitud.limiteAvisoFaltantes)} ` +
            "(10 días naturales) y tendrás 5 días hábiles para subsanar.",
          `Los dictámenes técnico y jurídico se liberarán a más tardar el ${fechaLarga(solicitud.fechaLimiteDictamen)} ` +
            "(45 días hábiles contados desde la recepción). Después la solicitud pasa al Comité, que aprueba " +
            "los listados según la suficiencia presupuestal.",
          "Consulta el avance en el portal, en “Mis solicitudes”, con este folio.",
          `Si el Comité aprueba tu solicitud, crearás tu cuenta con estos datos: el folio ${solicitud.folio}, el correo ` +
            `${r.correo ?? "que registraste"} y una contraseña de al menos 8 caracteres que tú eliges.`,
        ],
      },
    ],
    firmas: [firmaElectronica(`Ventanilla · Delegación Regional Forestal ${r.delegacion ?? ""}`.trim(), solicitud.registradaEl)],
    pie: "Este acuse comprueba la recepción de la solicitud y sus documentos; no implica la aprobación del apoyo.",
  };
}

// ---------- Registro de datos de la solicitud (HU-1.2-01) ----------
// Al terminar el registro se genera este PDF con todo lo que capturó la persona, sección por sección, y se
// integra al expediente como un documento más (tipo TIPO_REGISTRO_DATOS). Lo firma electrónicamente la
// Ventanilla de la Delegación Regional Forestal que recibe la solicitud.
export const TIPO_REGISTRO_DATOS = "registroDatos";

// Valor de un campo como texto; las tablas (listas de objetos) no caben en una fila y se omiten
function textoDeCampo(campo, valor) {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return "";
  if (Array.isArray(valor) && valor.some((v) => v && typeof v === "object")) return "";
  return formatearRespuesta(campo, valor);
}

export function registroDatosDe({ solicitud, convocatoria, campos, firmadoEl = new Date().toISOString() }) {
  const r = solicitud.respuestas;
  const formato = formularioDePrograma(convocatoria?.programa)?.nombre ?? "Solicitud Única";
  const secciones = [];
  for (const campo of campos) {
    if (campo.tipo === "file" || !campoVisible(campo, r)) continue;
    const texto = textoDeCampo(campo, r[campo.id]);
    if (!texto) continue;
    const titulo = campo.seccion ?? "Datos de la solicitud";
    let seccion = secciones.find((x) => x.titulo === titulo);
    if (!seccion) secciones.push((seccion = { titulo, filas: [] }));
    // Los nombres se repiten (solicitante, secretario, segunda persona): se dice de quién es cada uno
    const deQuien = campo.ancho === "tercio" && campo.subseccion ? `${campo.subseccion} · ` : "";
    seccion.filas.push([`${deQuien}${etiquetaCorta(campo.etiqueta) || campo.id}`, texto]);
  }
  const delegacion = r.delegacion ? `Delegación Regional Forestal ${r.delegacion}` : "Delegación Regional Forestal";
  return {
    archivo: `Registro de datos_${solicitud.folio}.pdf`,
    titulo: "Copia de la solicitud",
    subtitulo: `${formato} · ${convocatoria ? nombrePrograma(convocatoria.programa) : ""}`,
    folio: solicitud.folio,
    fecha: fechaLarga(solicitud.registradaEl),
    secciones: [
      {
        titulo: "Solicitud",
        filas: filas([
          ["Folio", solicitud.folio],
          ["Fecha de registro", fechaLarga(solicitud.registradaEl)],
          ["Medio de registro", solicitud.origen === "VENTANILLA" ? "Capturada en ventanilla" : "En línea, por la persona solicitante"],
        ]),
      },
      ...secciones,
      { titulo: "Documentación presentada", lista: documentosPresentados(solicitud, campos) },
    ],
    firmas: [
      "Persona solicitante",
      firmaElectronica(`Ventanilla · ${delegacion}`, firmadoEl),
    ],
    pie:
      "Constancia de los datos y documentos registrados en la solicitud. La Ventanilla da fe de su recepción; " +
      "no implica la aprobación del apoyo.",
  };
}

// ---------- Contrato de adhesión (HU-2.7-01) ----------

const moneda = (monto) => Number(monto).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

// Lo que pide la segunda ministración en MFS (RO MFS, tabla de entregables del numeral 7.2).
// Las modalidades 1 a 10 son estudios técnicos (ETF) y de la 11 a la 15, certificación FSC.
function entregableMfs(conceptos = []) {
  const etf = "al presentar copia de la Bitácora para la autorización del Programa de Manejo";
  const fsc = "al presentar la solicitud de auditoría ante la entidad certificadora o el plan de auditoría";
  const pideEtf = conceptos.some((c) => c.numero <= 10);
  const pideFsc = conceptos.some((c) => c.numero >= 11);
  if (pideEtf && pideFsc) return `${etf} (estudios técnicos) y ${fsc} (certificación FSC)`;
  return pideFsc ? fsc : etf;
}

// Obligaciones que se transcriben en el contrato. Todas las RO las reúnen en el numeral 8.1.7;
// aquí van las que aplican a la ejecución del apoyo, y cada programa agrega las suyas (MFS, sus entregables).
// La persona beneficiaria las firma en papel a través de su Delegación Regional (RO RHF 10.1 k).
const OBLIGACIONES_PROPIAS = {
  restauracion: [
    "Ejecutar las obras de restauración en la superficie contratada y dar aviso de término con el informe final " +
      "para la verificación en campo (RO RHF 10.1 t).",
  ],
};

export function obligacionesDe(programa) {
  const comunes = [
    "Suscribir en tiempo y forma este contrato, en apego a los tiempos establecidos en la Convocatoria.",
    "Cumplir con el clausulado de este contrato y realizar las actividades especificadas en él.",
    "Utilizar el recurso económico exclusivamente para los fines para los que fue otorgado.",
    "Reintegrar a la cuenta bancaria de PROBOSQUE los recursos recibidos y no aplicados, una vez que se le notifique.",
  ];
  // Manejo Forestal Sustentable no tiene visitas de campo (decisión del equipo)
  const visitas = "Aceptar y otorgar todas las facilidades al personal de PROBOSQUE para las visitas de verificación en campo.";
  if (programa !== "manejo-forestal") return [...comunes.slice(0, 3), visitas, ...comunes.slice(3), ...(OBLIGACIONES_PROPIAS[programa] ?? [])];
  return [
    ...comunes,
    "Cuidar el desarrollo del proyecto hasta su finalización y cumplir las condiciones que dieron origen a su elegibilidad.",
    "Estudios Técnicos Forestales: presentar copia de la Bitácora para la autorización del Programa de Manejo " +
      "Forestal o, en su caso, del resolutivo respectivo.",
    "Certificación FSC: presentar la solicitud de auditoría o el plan de auditoría; en el mantenimiento, la " +
      "solicitud de la auditoría anual a la casa certificadora.",
  ];
}

// Los compromisos tal como están en el contrato: los de las cláusulas con numerales de las RO o los generales
export function compromisosDelContrato(programa) {
  const propias = ["restauracion", "plantaciones"].includes(programa) ? clausulasDePrograma(programa) : null;
  if (!propias) return obligacionesDe(programa);
  return propias.obligaciones.map(([, texto]) => `${texto[0].toUpperCase()}${texto.slice(1)}`);
}

// Plantilla automatizada: se llena con los datos del beneficiario, el monto aprobado por el Comité y lo que
// dicen las Reglas de Operación del programa.
//   resultado: fila aprobada del listado definitivo ({ folioProyecto, monto, ejercicio })
//   contrato: { numero, superficie, fundamento, generadoEl, validadoEl }
//   conValidacion: false en el contrato que se envía al beneficiario (no lleva el estado interno de Jurídico)
//   firmaComite: fecha y hora (ISO) en que el Comité lo firma al generarlo; null = renglón de firma vacío
export function contratoDe({ solicitud, convocatoria, resultado, contrato, conValidacion = true, firmaComite = null }) {
  const r = solicitud.respuestas;
  const claveProg = convocatoria?.programa ?? solicitud.programa;
  const programa = nombrePrograma(claveProg);
  const beneficiario = r.razonSocial || nombreDe(r);
  const monto = Number(resultado.monto) || 0;
  // Si el sistema calculó el monto con las RO (MFS en Django, Plantaciones en el navegador) se desglosan
  // las ministraciones; si no, solo se cita el numeral.
  const calculo = apoyoDe(solicitud);
  const conceptos = (calculo?.conceptos ?? []).map(
    (c) => `Modalidad ${c.numero} · ${c.modalidad}: ${moneda(c.monto)}`
  );
  const ministraciones =
    monto > 0 && calculo && calculo.total === monto && calculo.primera != null
      ? [
          ["Primera ministración", `${moneda(calculo.primera)}, posterior a la firma de este contrato`],
          [
            "Segunda ministración",
            `${moneda(calculo.segunda)}, ${claveProg === "manejo-forestal" ? entregableMfs(calculo.conceptos) : "conforme a las Reglas de Operación"}`,
          ],
        ]
      : [];
  const segunda = segundaPersonaDe(r);
  // Restauración y Plantaciones: cláusulas con los numerales de sus RO (datos/clausulasContrato.js). Los demás
  // programas conservan las cláusulas generales de abajo.
  const reglasRhf = ["restauracion", "plantaciones"].includes(claveProg) ? clausulasDePrograma(claveProg) : null;
  const clausulasRhf = reglasRhf && clausulasDe(claveProg, {
    beneficiario,
    predio: r.Nombre_predio ? `"${r.Nombre_predio}"` : "registrado en el expediente",
    superficie: contrato.superficie,
    monto,
    ejercicio: resultado.ejercicio,
  });

  const firmantePROBOSQUE = reglasRhf ? reglasRhf.firmas.at(-1) : "PROBOSQUE · Comité de Admisión y Seguimiento";

  return {
    archivo: `Contrato_${contrato.numero}.pdf`,
    titulo: "Contrato de adhesión",
    subtitulo: `Programa ${programa} · Ejercicio fiscal ${resultado.ejercicio}`,
    folio: contrato.numero,
    fecha: fechaLarga(contrato.generadoEl),
    // No se dibuja: Django los repite en el correo con el que se envía el contrato
    compromisos: compromisosDelContrato(claveProg),
    secciones: [
      {
        titulo: "Contrato",
        filas: filas([
          ["Número de contrato", contrato.numero],
          ["Folio de proyecto", resultado.folioProyecto],
          ["Folio del expediente", solicitud.folio],
          ["Fecha de elaboración", fechaLarga(contrato.generadoEl)],
          conValidacion
            ? [
                "Validación jurídica",
                contrato.validadoEl
                  ? `Validado el ${fechaLarga(contrato.validadoEl)}: listo para formalización`
                  : "Pendiente de validación",
              ]
            : ["", ""],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      {
        titulo: "Apoyo aprobado",
        filas: filas([
          ["Superficie aprobada", contrato.superficie ? `${contrato.superficie} ha` : ""],
          ["Monto del apoyo", monto > 0 ? moneda(monto) : "Apoyo en especie (sin recurso económico)"],
          ...ministraciones,
        ]),
        lista: conceptos,
      },
      { titulo: "Fundamento legal", parrafos: [contrato.fundamento] },
      {
        titulo: "Cláusulas",
        parrafos: clausulasRhf ?? [
          `PRIMERA. Objeto. PROBOSQUE otorga a ${beneficiario} el apoyo del programa ${programa} para el predio ` +
            `${r.Nombre_predio ? `"${r.Nombre_predio}"` : "registrado en el expediente"}, aprobado por el Comité en ` +
            "el listado definitivo, por la superficie y el monto señalados en este contrato.",
          "SEGUNDA. Entrega del apoyo. Los apoyos se cubren en su totalidad por el Gobierno del Estado de México, " +
            "a través de PROBOSQUE, y son gratuitos. Se entregan en las ministraciones señaladas, mediante " +
            "transferencia electrónica a la cuenta bancaria que la persona beneficiaria registre a su nombre, " +
            "sujetos a la disponibilidad presupuestal de PROBOSQUE.",
          "TERCERA. Obligaciones. La persona beneficiaria se obliga a cumplir las obligaciones del numeral 8.1.7 de " +
            "las Reglas de Operación, entre ellas las siguientes:",
          ...obligacionesDe(claveProg).map((texto, i) => `${String.fromCharCode(97 + i)}) ${texto}`),
          "CUARTA. Incumplimiento. El incumplimiento de las obligaciones da lugar a las sanciones, la cancelación " +
            "del apoyo y el reintegro de los recursos previstos en las Reglas de Operación.",
          `QUINTA. Vigencia. Este contrato está vigente durante el ejercicio fiscal ${resultado.ejercicio}, a partir ` +
            "de la fecha de su firma.",
        ],
      },
    ],
    firmas: [
      "Persona beneficiaria",
      ...(segunda ? [`Segunda persona beneficiaria · ${segunda}`] : []),
      // HU-2.7-01: la Unidad Jurídica lo elabora y lo valida con la plantilla. Mientras no lo valida, firma como
      // quien lo elaboró (el proyecto que descarga en su pantalla también va firmado)
      ...(contrato.validadoEl
        ? [firmaElectronica("Unidad Jurídica · elaboró y validó", contrato.validadoEl)]
        : firmaComite
          ? [] // ya lo firma PROBOSQUE al enviarlo
          : [firmaElectronica("Unidad Jurídica · elaboró (proyecto sin validar)", contrato.generadoEl)]),
      // Al generarlo para enviarlo, firma PROBOSQUE: el Comité o, en Restauración, su propio firmante (RO RHF).
      // La persona beneficiaria firma después (en línea o, en Restauración, en papel en la Delegación).
      firmaComite ? firmaElectronica(firmantePROBOSQUE, firmaComite) : firmantePROBOSQUE,
    ],
    pie: firmaComite
      ? `Contrato firmado electrónicamente por ${reglasRhf ? "PROBOSQUE" : "el Comité de Admisión y Seguimiento"}. ` +
        "Adquiere validez con la firma de la persona beneficiaria."
      : "Contrato generado con la plantilla automatizada del sistema. Adquiere validez con las firmas de formalización.",
  };
}

// ---------- Contrato firmado en línea por la persona beneficiaria (HU-2.8-01) ----------
// Toma el modelo que guardó el Comité al enviar el contrato y le pone el sello electrónico de quien ya firmó:
// la persona beneficiaria y, si la hay, la segunda persona beneficiaria. El sello lleva la fecha y hora y el
// inicio de la huella SHA-256 que calculó Django, para que se pueda cotejar con la constancia.
//   firma: { firmadoEl, huella, firmadoSegundaEl, huellaSegunda } (lo que regresa /api/firma-contrato/)
const selloDe = (iso, huella) =>
  `Firmado electrónicamente\n${fechaHoraLarga(iso)}` + (huella ? `\nHuella ${huella.slice(0, 16)}…` : "");

export function contratoFirmadoDe(modelo, firma) {
  const firmas = modelo.firmas.map((f) => {
    if (f === "Persona beneficiaria" && firma.firmadoEl) {
      return { texto: f, sello: selloDe(firma.firmadoEl, firma.huella) };
    }
    if (typeof f === "string" && f.startsWith("Segunda persona beneficiaria") && firma.firmadoSegundaEl) {
      return { texto: f, sello: selloDe(firma.firmadoSegundaEl, firma.huellaSegunda) };
    }
    return f;
  });
  // Las que siguen como texto no tienen sello: faltan (o se firman en papel, como en Restauración)
  const pendientes = firmas.filter((f) => typeof f === "string").map((f) => f.split(" · ")[0].split("\n")[0]);
  return {
    ...modelo,
    archivo: modelo.archivo.replace(/\.pdf$/i, "_firmado.pdf"),
    firmas,
    pie: pendientes.length
      ? `Contrato con firmas electrónicas a través del portal de PROBOSQUE. Pendiente: ${pendientes.join(", ")}.`
      : "Contrato firmado electrónicamente por todas las partes a través del portal de PROBOSQUE.",
  };
}

// ---------- Vale de salida de planta (HU-3.3-01) ----------

export function valePlantaDe({ solicitud, convocatoria, vale, concepto, plazo }) {
  return {
    archivo: `Vale_planta_${vale.numero}.pdf`,
    titulo: "Vale de salida de planta",
    subtitulo: "Acredita la donación de planta a la persona beneficiaria del programa",
    folio: vale.numero,
    fecha: fechaLarga(vale.emitidoEl),
    secciones: [
      {
        titulo: "Vale",
        filas: filas([
          ["Número de vale", vale.numero],
          ["Folio de proyecto", solicitud.folioProyecto],
          ["Fecha de emisión", fechaLarga(vale.emitidoEl)],
          ["Recoger a más tardar", `${fechaLarga(vale.fechaLimite)} (${plazo})`],
          ["Vivero", vale.vivero],
        ]),
      },
      {
        titulo: "Planta asignada",
        filas: filas([
          ["Concepto aprobado", concepto],
          ["Especies", vale.especies],
          ["Cantidad", `${Number(vale.cantidad).toLocaleString("es-MX")} plantas`],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      {
        titulo: "Entrega",
        filas: filas([
          ["Carta compromiso", vale.cartaCompromisoNombre || "No se requirió"],
          ["Planta entregada el", vale.entregadoEl ? fechaLarga(vale.entregadoEl) : "Pendiente"],
        ]),
        parrafos: [
          "La persona beneficiaria debe recoger la planta en el vivero indicado dentro del plazo. Si el vale vence " +
            "sin que se recoja la planta, debe solicitar uno nuevo.",
        ],
      },
    ],
    firmas: [firmaElectronica("Responsable de entrega de planta", vale.emitidoEl), "Persona beneficiaria"],
    pie: "Vale emitido conforme a las Reglas de Operación vigentes del programa.",
  };
}

// ---------- Dictamen jurídico (HU-2.4-01) ----------

export function dictamenDe({ solicitud, convocatoria, campos, dictamen, tablas = [] }) {
  const favorable = dictamen.resultado === "FAVORABLE";
  return {
    archivo: `Dictamen_juridico_${solicitud.folio}.pdf`,
    titulo: "Dictamen jurídico",
    subtitulo: "Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia",
    folio: solicitud.folio,
    fecha: fechaLarga(dictamen.fecha),
    secciones: [
      {
        titulo: "Expediente",
        filas: filas([
          ["Folio del expediente", solicitud.folio],
          ["Fecha de recepción", fechaLarga(solicitud.registradaEl)],
          ["Fecha del dictamen", fechaLarga(dictamen.fecha)],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      { titulo: "Documentación legal revisada", lista: documentosPresentados(solicitud, campos) },
      // Restauración: requisitos legales contestados uno por uno (RO RHF 8.1.1.2 y 8.1.1.1)
      ...seccionesDeTablas(tablas, dictamen.evaluacion),
      {
        titulo: "Resultado",
        filas: [
          ["Dictamen", favorable ? "FAVORABLE (procedente)" : "DESFAVORABLE (no procedente)"],
          ["Fundamento", dictamen.observaciones || "Sin observaciones."],
        ],
        parrafos: [
          favorable
            ? "Revisadas las escrituras y la documentación legal del expediente, se determina que la solicitud " +
              "cumple los requisitos legales aplicables y puede continuar a la consolidación de listados."
            : "Revisadas las escrituras y la documentación legal del expediente, se determina que la solicitud " +
              "no cumple los requisitos legales aplicables, por lo que se integra al listado de no factibles.",
        ],
      },
    ],
    firmas: [firmaElectronica("Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia", dictamen.fecha)],
    pie: "Dictamen emitido conforme a las Reglas de Operación y la Convocatoria vigentes del programa.",
  };
}

// ---------- Restauración Hidrológico-Forestal ----------

const ha = (valor) =>
  valor === null || valor === undefined || valor === "" ? "" : `${Number(valor).toLocaleString("es-MX", { maximumFractionDigits: 2 })} ha`;
const pct = (valor) => (valor === null || valor === undefined || valor === "" ? "" : `${Number(valor)}%`);
const siNo = (valor) => (valor === true ? "Sí" : valor === false ? "No" : "Sin contestar");
const ZONA_CLIMATICA = { TEMPLADA: "Templada", CALIDA: "Cálida" };

// Cada tabla de criterios ({ clave, titulo, criterios: [{ numero, texto }] }) como una sección con
// "inciso) texto: Sí/No". respuestas = { SELECCION: { a: true } }
export function seccionesDeTablas(tablas, respuestas = {}) {
  return (tablas ?? []).map((t) => ({
    titulo: t.titulo,
    lista: t.criterios.map((c) => `${c.numero}) ${c.texto}: ${siNo(respuestas?.[t.clave]?.[c.numero])}`),
  }));
}

// HU-2.2-01 · Diagnóstico Técnico de la visita de campo (RO RHF glosario, 8.1.7 b y 10.1 c y f)
export function diagnosticoTecnicoDe({ solicitud, convocatoria, diagnostico, guia }) {
  const factible = diagnostico.resultado === "FACTIBLE";
  const plantas = diagnostico.plantas;
  return {
    archivo: `Diagnostico_tecnico_${solicitud.folio}.pdf`,
    titulo: "Diagnóstico Técnico",
    subtitulo: "Visita técnica al predio · Delegación Regional Forestal",
    folio: solicitud.folio,
    fecha: fechaLarga(diagnostico.fecha_visita),
    secciones: [
      {
        titulo: "Visita",
        filas: filas([
          ["Fecha de la visita", fechaLarga(diagnostico.fecha_visita)],
          ["Personal técnico", diagnostico.tecnico],
          ["Registrado en el sistema", fechaLarga(diagnostico.registrado_el)],
          ["Fotografías de evidencia", `${diagnostico.evidencias?.length ?? 0}`],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      {
        titulo: "Condiciones del predio",
        filas: filas([
          ["Zona climática", ZONA_CLIMATICA[diagnostico.zona_climatica]],
          ["Tipo de vegetación", diagnostico.tipo_vegetacion],
          ["Cobertura arbórea", pct(diagnostico.cobertura_arborea)],
          ["Sobrevivencia de la reforestación (Preservación)", pct(diagnostico.sobrevivencia)],
          ["Superficie de la poligonal levantada en campo", ha(diagnostico.superficie_poligono)],
        ]),
      },
      {
        titulo: "Superficie verificada por concepto",
        filas: [
          ...(diagnostico.superficies ?? []).map((x) => [x.nombre, ha(x.hectareas)]),
          ["Total verificado", ha(diagnostico.superficie_verificada)],
        ],
      },
      ...(plantas
        ? [{
            titulo: "Planta (RO 10.1 s)",
            filas: [
              ["Plantas por hectárea", `${plantas.minimo_por_ha} a ${plantas.maximo_por_ha}`],
              ["Hectáreas que llevan planta", ha(plantas.hectareas)],
              ["Plantas a entregar", `${Number(plantas.minimo).toLocaleString("es-MX")} a ${Number(plantas.maximo).toLocaleString("es-MX")}`],
            ],
          }]
        : []),
      ...seccionesDeTablas(guia?.listas, diagnostico.respuestas),
      {
        titulo: "Dictamen técnico",
        filas: [
          ["Resultado", factible ? "FACTIBLE" : "NO FACTIBLE"],
          ...(diagnostico.coincidencia != null ? [["Coincidencia con lo declarado", `${diagnostico.coincidencia}% del polígono`]] : []),
          ["Desviaciones", diagnostico.desviaciones || "Ninguna: lo verificado coincide con lo declarado."],
        ],
        lista: diagnostico.motivos ?? [],
        parrafos: [
          diagnostico.observaciones || "Sin observaciones.",
          factible
            ? "El predio cumple los criterios de selección que se verifican en campo. El expediente pasa al Área " +
              "Técnica para el dictamen técnico con la superficie verificada."
            : "El predio no cumple los criterios de selección indicados. El Área Técnica lo tomará en cuenta " +
              "para emitir el dictamen técnico desfavorable.",
        ],
      },
    ],
    firmas: [
      firmaElectronica(
        [diagnostico.tecnico, "Personal técnico de la Delegación Regional Forestal"].filter(Boolean).join("\n"),
        diagnostico.registrado_el
      ),
      "Persona solicitante o representante",
    ],
    pie: `Diagnóstico elaborado conforme a las Reglas de Operación vigentes de ${nombrePrograma(convocatoria?.programa ?? solicitud.programa)}.`,
  };
}

// HU-2.3-01 · Dictamen técnico de Restauración con las listas de selección y priorización
export function dictamenTecnicoRhfDe({ solicitud, convocatoria, dictamen, tablas, diagnostico, apoyo }) {
  const favorable = dictamen.resultado === "FAVORABLE";
  return {
    archivo: `Dictamen_tecnico_${solicitud.folio}.pdf`,
    titulo: "Dictamen técnico",
    subtitulo: `Área responsable del Programa · ${nombrePrograma(convocatoria?.programa ?? solicitud.programa)}`,
    folio: solicitud.folio,
    fecha: fechaLarga(dictamen.fecha),
    secciones: [
      {
        titulo: "Expediente",
        filas: filas([
          ["Folio del expediente", solicitud.folio],
          ["Fecha de recepción", fechaLarga(solicitud.registradaEl)],
          ["Fecha del dictamen", fechaLarga(dictamen.fecha)],
          ["Diagnóstico Técnico (visita)", diagnostico ? fechaLarga(diagnostico.fecha_visita) : ""],
          ["Superficie verificada", diagnostico ? ha(diagnostico.superficie_verificada) : ""],
          ["Sobreposición con otras solicitudes", (dictamen.sobreposiciones ?? []).join(", ") || "Ninguna"],
          ["Apoyo con la superficie verificada", apoyo ? pesos(apoyo.total) : ""],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      ...seccionesDeTablas(tablas, dictamen.evaluacion),
      {
        titulo: "Resultado",
        filas: filas([
          ["Dictamen", favorable ? "FAVORABLE (procedente)" : "DESFAVORABLE (no procedente)"],
          ["Criterios de priorización cumplidos", dictamen.puntaje !== null && dictamen.puntaje !== undefined ? `${dictamen.puntaje}%` : ""],
          ["Opinión técnica", dictamen.observaciones || "Sin observaciones."],
        ]),
        parrafos: [
          favorable
            ? "El predio cumple todos los criterios de selección (RO 8.1.1.1). El porcentaje de priorización " +
              "(RO 8.1.2) ordena la solicitud en el listado que revisa el Comité."
            : "El predio no cumple uno o más criterios de selección obligatorios (RO 8.1.1.1), por lo que la " +
              "solicitud se integra al listado de no factibles.",
        ],
      },
    ],
    firmas: [firmaElectronica("Área Técnica del Programa", dictamen.fecha)],
    pie: `Dictamen emitido conforme a las Reglas de Operación vigentes de ${nombrePrograma(convocatoria?.programa ?? solicitud.programa)}.`,
  };
}

// ---------- Pagos (HU-4.1-02 y HU-4.1-03) ----------
// El sistema arma estos documentos con lo que ya está en el expediente: ya no hay que redactarlos
// ni escanearlos aparte. Se suben como soporte igual que si fueran un PDF escaneado.

const filasMinistracion = (m, solicitud, convocatoria) =>
  filas([
    ["Folio de proyecto", m.folioProyecto],
    ["Folio de la solicitud", m.folio],
    ["Programa", nombrePrograma(convocatoria?.programa ?? solicitud?.programa ?? "")],
    ["Ministración", `${m.numero} · ${m.esquema}`],
    ["Monto", pesos(m.monto)],
  ]);

const filasCuenta = (cuenta) =>
  cuenta
    ? filas([
        ["Titular", cuenta.titular],
        ["Banco", cuenta.banco || "Sin capturar"],
        ["CLABE", cuenta.clabe],
      ])
    : [["Cuenta bancaria", "Sin datos bancarios: pago con cheque"]];

// Solicitud de cheque o de transferencia: la firma el Área Responsable del Programa y la turna a Finanzas (RO RHF 10.1 l y o)
export function solicitudChequeDe({ ministracion: m, solicitud, convocatoria, cuenta, nombre, hoy, firmadoEl }) {
  return {
    archivo: `Solicitud_cheque_${m.folioProyecto}_M${m.numero}.pdf`,
    titulo: "Solicitud de cheque o de transferencia",
    subtitulo: "Área Responsable del Programa · Dirección de Administración y Finanzas",
    folio: m.folioProyecto,
    fecha: fechaLarga(hoy),
    secciones: [
      { titulo: "Ministración", filas: filasMinistracion(m, solicitud, convocatoria) },
      { titulo: "Persona beneficiaria", filas: filas([["Nombre", nombre]]) },
      { titulo: "Datos para el pago", filas: filasCuenta(cuenta) },
      {
        titulo: "Solicitud",
        parrafos: [
          `Se solicita a la Dirección de Administración, Finanzas y de Gestión Documental emitir el pago de la ` +
            `ministración ${m.numero} por ${pesos(m.monto)} a favor de ${nombre}, conforme al contrato formalizado ` +
            "y a las Reglas de Operación vigentes del programa.",
        ],
      },
    ],
    firmas: [firmaElectronica("Área Responsable del Programa", firmadoEl), "Visto bueno de la Instancia Ejecutora"],
    pie: "Documento generado por el sistema con los datos del expediente.",
  };
}

// Numeral de las RO que pide el oficio de la Delegación: [primera ministración, siguientes]
const NUMERAL_OFICIO = {
  "manejo-forestal": ["10.1.1 inciso k)", "10.1.1 incisos k) y m)"],
  restauracion: ["10.1 inciso l)", "10.1 inciso o)"],
  plantaciones: ["10.1 inciso k)", "10.1 inciso n)"],
  "capturando-carbono": ["10.1 fracción XI", "10.1 fracción XIII"],
  "servicios-ambientales": ["10.1 fracción VIII", "10.1 fracción VIII"],
};

// Oficio de solicitud de pago: lo emite la Delegación Regional Forestal y con él el Área Responsable del Programa
// genera la solicitud de cheque (todas las RO menos Guardabosques). Lo firma la Delegación que lo genera.
export function oficioSolicitudPagoDe({ ministracion: m, solicitud, convocatoria, nombre, delegacion, numeroOficio, hoy, firmadoEl }) {
  const programa = convocatoria?.programa ?? solicitud?.programa ?? "";
  const numeral = (NUMERAL_OFICIO[programa] ?? ["10.1", "10.1"])[m.numero > 1 ? 1 : 0];
  return {
    archivo: `Oficio_pago_${m.folioProyecto}_M${m.numero}.pdf`,
    titulo: "Oficio de solicitud de pago",
    subtitulo: `Delegación Regional Forestal ${delegacion} · Área Responsable del Programa`,
    folio: numeroOficio,
    fecha: fechaLarga(hoy),
    secciones: [
      { titulo: "Ministración", filas: filasMinistracion(m, solicitud, convocatoria) },
      { titulo: "Persona beneficiaria", filas: filas([["Nombre", nombre], ["Delegación Regional", delegacion]]) },
      {
        titulo: "Solicitud",
        parrafos: [
          `Con fundamento en el numeral ${numeral} de las Reglas de Operación del programa ` +
            `${nombrePrograma(programa)}, la Delegación Regional Forestal ${delegacion} solicita al Área Responsable ` +
            `del Programa gestionar el pago de la ministración ${m.numero} de ${m.deTotal} por ${pesos(m.monto)} a ` +
            `favor de ${nombre} (folio de proyecto ${m.folioProyecto}), que cuenta con su Contrato de Adhesión ` +
            "debidamente firmado.",
        ],
      },
    ],
    firmas: [firmaElectronica(`Delegación Regional Forestal ${delegacion}`, firmadoEl)],
    pie: "Documento generado por el sistema con los datos del expediente.",
  };
}

// Recibo de la ministración: lo firma la persona beneficiaria al recibir el apoyo
export function reciboMinistracionDe({ ministracion: m, solicitud, convocatoria, nombre, hoy, firmadoEl }) {
  return {
    archivo: `Recibo_${m.folioProyecto}_M${m.numero}.pdf`,
    titulo: "Recibo de apoyo",
    subtitulo: "Ministración del apoyo económico del programa",
    folio: m.folioProyecto,
    fecha: fechaLarga(hoy),
    secciones: [
      { titulo: "Ministración", filas: filasMinistracion(m, solicitud, convocatoria) },
      {
        titulo: "Recibí",
        parrafos: [
          `Recibí de la Protectora de Bosques del Estado de México la cantidad de ${pesos(m.monto)} ` +
            `correspondiente a la ministración ${m.numero} del apoyo del programa ` +
            `${nombrePrograma(convocatoria?.programa ?? "")}, folio ${m.folioProyecto}.`,
        ],
      },
    ],
    // La persona firma de recibido al cobrar; el Área Responsable firma como quien elaboró el recibo
    firmas: [nombre || "Persona beneficiaria", firmaElectronica("Área Responsable del Programa · elaboró", firmadoEl)],
    pie: "Recibo generado por el sistema; la persona beneficiaria lo firma al recibir el pago.",
  };
}

// Formato simple del reporte de cumplimiento (HU-3.1-01): la persona beneficiaria llena unos cuantos campos
// en la pantalla y el sistema arma el PDF. Ya no necesita descargar, llenar y escanear un formato.
export function reporteCumplimientoDe({ solicitud, tipo, periodoTexto, actividades, recorridos, superficie, incidencias, hoy, firmadoEl }) {
  const final = tipo === "FINAL";
  // RO RHF 10.1 t: en Restauración el informe final es el aviso de que se terminaron las actividades
  const avisoRhf = final && solicitud?.programa === "restauracion";
  const nombre = [solicitud?.nombres, solicitud?.apellidos, solicitud?.segundoApellido].filter(Boolean).join(" ");
  return {
    archivo: `${final ? "Informe_final" : "Reporte"}_${solicitud?.folio ?? "solicitud"}${final ? "" : `_${periodoTexto.replaceAll(" ", "_")}`}.pdf`,
    titulo: avisoRhf ? "Aviso de término de actividades" : final ? "Informe final de actividades" : "Reporte mensual de actividades",
    subtitulo: avisoRhf
      ? "Informe final para la verificación en campo (RO RHF 10.1 t)"
      : final ? "Cumplimiento de las obligaciones del contrato" : `Periodo: ${periodoTexto}`,
    folio: solicitud?.folioProyecto || solicitud?.folio,
    fecha: fechaLarga(hoy),
    secciones: [
      {
        titulo: "Persona beneficiaria",
        filas: filas([
          ["Nombre", nombre],
          ["Folio de la solicitud", solicitud?.folio],
          ["Folio de proyecto", solicitud?.folioProyecto],
          ["Municipio", solicitud?.municipio],
        ]),
      },
      {
        titulo: "Lo que se hizo",
        filas: filas([
          ["Recorridos o días de trabajo", recorridos ? String(recorridos) : ""],
          ["Superficie atendida", superficie ? `${superficie} ha` : ""],
        ]),
        parrafos: [actividades],
      },
      ...(incidencias?.trim()
        ? [{ titulo: "Incidencias o problemas encontrados", parrafos: [incidencias] }]
        : []),
    ],
    firmas: [firmaElectronica(nombre || "Persona beneficiaria", firmadoEl)],
    pie: "Reporte generado por el sistema con lo que capturó la persona beneficiaria. Las fotos van como soportes.",
  };
}

// ---------- Módulo 5 · Cierre ----------
// fila: persona beneficiaria de beneficiariosDe() ({ folioProyecto, monto, ejercicio, nombre, programa })

// HU-5.2-01 · Acta de la verificación técnica final, con el sello de la firma digital
export function actaVerificacionDe({ solicitud, convocatoria, fila, verificacion }) {
  return {
    archivo: `Verificacion_final_${fila.folioProyecto}.pdf`,
    titulo: "Acta de verificación técnica final",
    subtitulo: `Delegación Regional Forestal ${solicitud.respuestas.delegacion ?? ""}`.trim(),
    folio: fila.folioProyecto,
    fecha: fechaLarga(verificacion.fecha),
    secciones: [
      {
        titulo: "Visita de campo",
        filas: filas([
          ["Folio de proyecto", fila.folioProyecto],
          ["Fecha de la visita", fechaLarga(verificacion.fecha)],
          ["Resultado", verificacion.resultadoTexto],
          ["Observaciones", verificacion.observaciones],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      // Restauración: superficie medida en campo y ajuste del apoyo (RO RHF 7.2, 8.1.9 c y 10.1 u)
      ...(verificacion.porcentaje === null || verificacion.porcentaje === undefined
        ? []
        : [
            {
              titulo: "Superficie trabajada y ajuste del apoyo",
              filas: filas([
                ["Superficie asignada en el contrato", `${verificacion.superficieAsignada} ha`],
                ["Superficie trabajada (medida en campo)", `${verificacion.superficieTrabajada} ha`],
                ["Porcentaje realizado", `${verificacion.porcentaje}%`],
                ["Apoyo final", verificacion.montoFinal === null ? "Sin ajuste: procede el reintegro (RO RHF 8.1.9 c)" : moneda(verificacion.montoFinal)],
                ["Segunda ministración", moneda(verificacion.segundaMinistracion ?? 0)],
              ]),
            },
          ]),
      {
        titulo: "Compromisos verificados",
        lista: verificacion.compromisos.map((c) => `${c.cumplido ? "Cumplido" : "No cumplido"}: ${c.texto}`),
      },
      {
        titulo: "Firma digital",
        filas: filas([
          ["Firmó", `${verificacion.firmante}, ${verificacion.cargo}`],
          ["Fecha y hora", verificacion.firmadaEl ? new Date(verificacion.firmadaEl).toLocaleString("es-MX") : ""],
          ["Sello digital (SHA-256)", verificacion.sello],
        ]),
      },
    ],
    firmas: [
      firmaElectronica(
        `${verificacion.firmante}\n${verificacion.cargo}`,
        verificacion.firmadaEl || verificacion.fecha,
        verificacion.sello ? `Sello ${verificacion.sello.slice(0, 16)}…` : ""
      ),
      "Persona beneficiaria",
    ],
    pie: "El sello digital garantiza que el contenido del acta no cambió después de firmarse.",
  };
}

// HU-5.1-01 · Constancia de cierre del expediente: resultados finales de una persona beneficiaria
export function constanciaCierreDe({ solicitud, convocatoria, fila, cierre, expediente }) {
  return {
    archivo: `Cierre_${fila.folioProyecto}.pdf`,
    titulo: "Constancia de cierre de expediente",
    subtitulo: `${nombrePrograma(fila.programa)} · Ejercicio fiscal ${fila.ejercicio}`,
    folio: fila.folioProyecto,
    fecha: fechaLarga(cierre.cerradoEl),
    secciones: [
      {
        titulo: "Resultado final",
        filas: filas([
          ["Folio de proyecto", fila.folioProyecto],
          ["Folio de solicitud", fila.folio],
          ["Monto aprobado", Number(fila.monto) > 0 ? moneda(fila.monto) : "Solo planta"],
          ["Resultado", cierre.resultadoTexto],
          ["Fecha de cierre", fechaLarga(cierre.cerradoEl)],
          ["Observaciones", cierre.observaciones],
        ]),
      },
      ...seccionExpediente(solicitud, convocatoria),
      {
        titulo: "Expediente comprobatorio",
        lista: expediente.map((p) => `${p.etapa} · ${p.documento}: ${p.detalle}${p.listo ? "" : " (pendiente)"}`),
      },
    ],
    firmas: [firmaElectronica("Instancia Ejecutora del programa", cierre.cerradoEl)],
    pie: "Constancia emitida al concluir el expediente conforme a las Reglas de Operación vigentes del programa.",
  };
}

// HU-5.1-01 · Informe estadístico de cumplimiento por programa y ejercicio fiscal (filas de /api/cierres/informe/)
export function informeCierreDe(filasInforme, hoy, firmadoEl) {
  return {
    archivo: `Informe_cumplimiento_${hoy}.pdf`,
    titulo: "Informe estadístico de cumplimiento",
    subtitulo: "Resultados finales de los programas de PROBOSQUE por ejercicio fiscal",
    folio: `IC-${hoy}`,
    fecha: fechaLarga(hoy),
    secciones: filasInforme.map((f) => ({
      titulo: `${f.programa_nombre} · ${f.ejercicio}`,
      filas: [
        ["Solicitudes recibidas", String(f.solicitudes)],
        ["Personas beneficiarias", String(f.beneficiarios)],
        ["Monto aprobado", moneda(f.monto_aprobado)],
        ["Monto pagado", moneda(f.monto_pagado)],
        ["Verificaciones finales", `${f.verificados_cumplen} cumplen · ${f.verificados_no_cumplen} no cumplen`],
        ["Expedientes concluidos", String(f.concluidos)],
        ["Cerrados sin concluir", String(f.no_concluidos)],
        ["En proceso", String(f.en_proceso)],
        ["Enviados al Padrón Único", String(f.en_padron)],
        ["Certificados entregados", String(f.certificados_entregados)],
        ["Cumplimiento", `${f.porcentaje_cumplimiento}% de las personas beneficiarias concluyeron`],
      ],
    })),
    firmas: [firmaElectronica("Instancia Ejecutora", firmadoEl)],
    pie: "Informe generado con los expedientes registrados en el sistema a la fecha indicada.",
  };
}

// HU-5.4-01 · Certificado de graduación (plantilla predefinida)
export function certificadoDe({ solicitud, convocatoria, fila, certificado, firmas }) {
  const r = solicitud.respuestas;
  const nombre = r.razonSocial || fila.nombre;
  return {
    archivo: `Certificado_${certificado.numero}.pdf`,
    titulo: "Certificado de graduación",
    subtitulo: `${nombrePrograma(fila.programa)} · Ejercicio fiscal ${fila.ejercicio}`,
    folio: certificado.numero,
    fecha: fechaLarga(certificado.generadoEl),
    secciones: [
      {
        titulo: "Se otorga a",
        parrafos: [
          nombre,
          `Por haber concluido satisfactoriamente el programa ${nombrePrograma(fila.programa)} de la Protectora ` +
            `de Bosques del Estado de México, con folio de proyecto ${fila.folioProyecto}, cumpliendo los ` +
            "compromisos de su contrato de adhesión y las Reglas de Operación del programa.",
        ],
      },
      {
        titulo: "Datos del apoyo",
        filas: filas([
          ["Número de certificado", certificado.numero],
          ["Folio de proyecto", fila.folioProyecto],
          ["Folio de solicitud", fila.folio],
          ["Predio", r.Nombre_predio],
          ["Municipio", r.Municipio_predio || fila.municipio],
          ["Programa", convocatoria ? nombrePrograma(convocatoria.programa) : nombrePrograma(fila.programa)],
          ["Ejercicio fiscal", fila.ejercicio],
        ]),
      },
    ],
    firmas: firmas.map((f) =>
      typeof f === "string" && f.includes("Instancia Ejecutora") ? firmaElectronica(f, certificado.generadoEl) : f
    ),
    pie: "Este certificado acredita la conclusión del programa. Es válido con las firmas autógrafas o electrónicas de quienes lo emiten.",
  };
}

// ---------- HU-2.5-01 · Acta de la sesión del Comité que aprueba el listado (RO 9.4.2) ----------
// La Secretaría Técnica levanta el acta con los acuerdos y la firman las personas integrantes. El sistema la arma
// con la sesión que guardó Django al aprobar (Listado.sesion) y la foto del listado definitivo (Listado.filas).
//   rechazadas: [{ folio, nombre }] solicitudes no factibles de la convocatoria
const TIPO_SESION = { ORDINARIA: "Ordinaria", EXTRAORDINARIA: "Extraordinaria" };
const MODALIDAD_SESION = { PRESENCIAL: "Presencial", VIRTUAL: "A distancia (plataforma digital)" };

const cargoCorto = (cargo) => {
  const [puesto, detalle] = cargo.split(" · ");
  return puesto === "Vocal" || puesto === "Invitado" ? `${puesto}: ${detalle}` : puesto;
};

export function actaSesionComiteDe({ convocatoria, listado, rechazadas = [] }) {
  const s = listado.sesion;
  const programa = nombrePrograma(convocatoria.programa);
  const ejercicio = convocatoria.fechaApertura?.slice(0, 4) ?? s.fecha.slice(0, 4);
  const aprobadas = (listado.filas ?? []).filter((f) => f.resultado === "APROBADA");
  const espera = (listado.filas ?? []).filter((f) => f.resultado === "ESPERA");
  const quien = (a) => `${a.nombre}${a.suplente ? " (suplente)" : ""}`;
  const secretaria = s.asistentes.find((a) => a.clave === "SECRETARIA");
  const presidencia = s.asistentes.find((a) => a.clave === "PRESIDENCIA");
  const conVoto = s.asistentes.filter((a) => a.calidad === "VOZ_Y_VOTO" && !["SECRETARIA", "PRESIDENCIA"].includes(a.clave));
  const soloVoz = s.asistentes.filter((a) => a.calidad !== "VOZ_Y_VOTO");
  // Levanta el acta la Secretaría Técnica; en Guardabosques puede sesionar sin ella (RO PEG 9.4.2, "y/o")
  const levanta = secretaria ?? presidencia;

  return {
    archivo: `Acta_sesion_Comite_${convocatoria.programa}_${ejercicio}_${convocatoria.id}.pdf`,
    titulo: "Acta de sesión del Comité",
    subtitulo: s.organo,
    folio: s.numero,
    fecha: fechaLarga(s.fecha),
    secciones: [
      {
        titulo: "Datos de la sesión",
        filas: filas([
          ["Sesión", s.numero],
          ["Tipo", TIPO_SESION[s.tipo]],
          ["Fecha y hora", `${fechaLarga(s.fecha)}, ${s.hora} h`],
          ["Modalidad", MODALIDAD_SESION[s.modalidad]],
          [s.modalidad === "VIRTUAL" ? "Plataforma" : "Lugar", s.lugar],
          ["Convocada el", fechaLarga(s.convocada_el)],
          ["Programa", `${programa} · Ejercicio fiscal ${ejercicio}`],
          ["Fundamento", s.numeral],
        ]),
      },
      {
        titulo: "Lista de asistencia",
        filas: s.asistentes.map((a) => [cargoCorto(a.cargo), `${quien(a)} · ${a.calidad === "VOZ_Y_VOTO" ? "voz y voto" : "solo voz"}${a.voto ? ` · votó: ${VOTO[a.voto].toLowerCase()}` : ""}`]),
        lista: (s.otros ?? []).map((o) => `Asiste también: ${o.nombre}${o.cargo ? `, ${o.cargo}` : ""}`),
      },
      {
        titulo: "Declaración de quórum",
        parrafos: [
          `Siendo las ${s.hora} horas del ${fechaLarga(s.fecha)}, con la asistencia de ${s.quorum.presentes} de las ` +
            `${s.quorum.base} personas integrantes del Comité (se requieren ${s.quorum.requerido}, la mitad más uno), ` +
            "se declara la existencia de quórum legal y se instala la sesión, conforme al numeral 9.4.2 de las " +
            "Reglas de Operación del programa.",
        ],
      },
      {
        titulo: "Orden del día",
        lista: [
          "Lista de asistencia y declaración de quórum.",
          "Presentación del listado preliminar de solicitudes factibles, con los dictámenes técnico y jurídico.",
          "Revisión de la suficiencia presupuestal del programa.",
          "Aprobación de la lista de personas beneficiarias, la lista de espera y la lista de solicitudes no factibles.",
          "Autorización para dar a conocer los resultados.",
          "Clausura de la sesión.",
        ],
      },
      ...(s.votacion
        ? [{
            titulo: "Votación del listado",
            filas: [
              ["A favor", String(s.votacion.A_FAVOR)],
              ["En contra", String(s.votacion.EN_CONTRA)],
              ["Abstenciones", String(s.votacion.ABSTENCION)],
              ["Resultado", s.votacion.voto_de_calidad ? "Aprobado por voto de calidad de la Presidencia" : "Aprobado por mayoría de votos"],
            ],
          }]
        : []),
      {
        titulo: "Acuerdos",
        parrafos: [
          `PRIMERO. Se aprueba la lista de personas beneficiarias del programa ${programa} con ${aprobadas.length} ` +
            `solicitud(es), por un monto comprometido de ${pesos(listado.comprometido ?? 0)}, con un techo ` +
            `presupuestal de ${pesos(Number(listado.techo) || 0)} y un disponible de ${pesos(listado.disponible ?? 0)}. ` +
            "A cada solicitud aprobada se le asigna su folio de proyecto.",
          `SEGUNDO. Se aprueba la lista de espera con ${espera.length} solicitud(es) factible(s) sin suficiencia ` +
            "presupuestal, que podrán recibir el apoyo si se liberan recursos o por sustitución.",
          `TERCERO. Se toma conocimiento de ${rechazadas.length} solicitud(es) no factible(s) por dictamen desfavorable.`,
          "CUARTO. Se autoriza dar a conocer los resultados en las Delegaciones Regionales Forestales y en la página " +
            "https://probosque.edomex.gob.mx, sin datos personales, y notificar a cada persona en su portal.",
        ],
      },
      {
        titulo: "Lista de personas beneficiarias",
        filas: aprobadas.length
          ? aprobadas.map((f) => [f.folioProyecto || f.folio, `${f.folio} · ${f.nombre} · ${pesos(f.monto)}`])
          : [["Ninguna", "El techo presupuestal no alcanzó para ninguna solicitud."]],
      },
      ...(espera.length
        ? [{ titulo: "Lista de espera", lista: espera.map((f, i) => `${i + 1}. ${f.folio} · ${f.nombre} · ${pesos(f.monto)}`) }]
        : []),
      ...(rechazadas.length
        ? [{ titulo: "Solicitudes no factibles", lista: rechazadas.map((r) => `${r.folio} · ${r.nombre}`) }]
        : []),
      {
        titulo: "Clausura",
        parrafos: [
          "No habiendo otro asunto que tratar, se da por concluida la sesión. La Secretaría Técnica levanta la " +
            "presente acta, que previa aprobación firman las personas integrantes del Comité que asistieron.",
        ],
      },
    ],
    firmas: [
      // Quien levanta el acta la firma al aprobarse el listado; las demás personas, cuando se registra su firma
      ...(levanta ? [firmaElectronica(`${quien(levanta)}\n${cargoCorto(levanta.cargo)}`, levanta.firmada_el || listado.aprobadoEl)] : []),
      ...[presidencia, ...conVoto, ...soloVoz]
        .filter((a) => a && a !== levanta)
        .map((a) => {
          const texto = `${quien(a)}\n${cargoCorto(a.cargo)}`;
          return a.firmada_el ? firmaElectronica(texto, a.firmada_el) : texto;
        }),
    ],
    pie: `Acta de la sesión del ${s.organo}. Constancia de la aprobación del listado definitivo (HU-2.5-01).`,
  };
}
