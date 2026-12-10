import { nombrePrograma } from "../datos/catalogos";
import { campoVisible, formularioDePrograma } from "../datos/camposFormulario";
import { apoyoDe, fechaLarga } from "./reglas";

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

// Una firma puede ser solo el texto bajo el renglón ("Persona beneficiaria") o, si ya se firmó,
// { texto, sello }: el sello va sobre el renglón ("Firmado electrónicamente · fecha y hora")
export const textoDeFirma = (firma) => (typeof firma === "string" ? firma : firma.texto);

// Quita las filas sin valor para no imprimir renglones vacíos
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
        ],
      },
    ],
    pie: "Este acuse comprueba la recepción de la solicitud y sus documentos; no implica la aprobación del apoyo.",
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
// aquí van las que aplican a la ejecución del apoyo. MFS lleva además sus entregables propios.
export function obligacionesDe(programa) {
  const comunes = [
    "Suscribir en tiempo y forma este contrato, en apego a los tiempos establecidos en la Convocatoria.",
    "Cumplir con el clausulado de este contrato y realizar las actividades especificadas en él.",
    "Utilizar el recurso económico exclusivamente para los fines para los que fue otorgado.",
    "Aceptar y otorgar todas las facilidades al personal de PROBOSQUE para las visitas de verificación en campo.",
    "Reintegrar a la cuenta bancaria de PROBOSQUE los recursos recibidos y no aplicados, una vez que se le notifique.",
  ];
  if (programa !== "manejo-forestal") return comunes;
  return [
    ...comunes,
    "Cuidar el desarrollo del proyecto hasta su finalización y cumplir las condiciones que dieron origen a su elegibilidad.",
    "Estudios Técnicos Forestales: presentar copia de la Bitácora para la autorización del Programa de Manejo " +
      "Forestal o, en su caso, del resolutivo respectivo.",
    "Certificación FSC: presentar la solicitud de auditoría o el plan de auditoría; en el mantenimiento, la " +
      "solicitud de la auditoría anual a la casa certificadora.",
  ];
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
    calculo && calculo.total === monto
      ? [
          ["Primera ministración", `${moneda(calculo.primera)}, posterior a la firma de este contrato`],
          [
            "Segunda ministración",
            `${moneda(calculo.segunda)}, ${claveProg === "manejo-forestal" ? entregableMfs(calculo.conceptos) : "conforme a las Reglas de Operación"}`,
          ],
        ]
      : [];
  const segunda = segundaPersonaDe(r);

  return {
    archivo: `Contrato_${contrato.numero}.pdf`,
    titulo: "Contrato de adhesión",
    subtitulo: `Programa ${programa} · Ejercicio fiscal ${resultado.ejercicio}`,
    folio: contrato.numero,
    fecha: fechaLarga(contrato.generadoEl),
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
        parrafos: [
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
      firmaComite
        ? { texto: "PROBOSQUE · Comité de Admisión y Seguimiento", sello: `Firmado electrónicamente\n${fechaHoraLarga(firmaComite)}` }
        : "PROBOSQUE · Comité de Admisión y Seguimiento",
    ],
    pie: firmaComite
      ? "Contrato firmado electrónicamente por el Comité de Admisión y Seguimiento. Adquiere validez con la firma de la persona beneficiaria."
      : "Contrato generado con la plantilla automatizada del sistema. Adquiere validez con las firmas de formalización.",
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
    firmas: ["Responsable de entrega de planta", "Persona beneficiaria"],
    pie: "Vale emitido conforme a las Reglas de Operación vigentes del programa.",
  };
}

// ---------- Dictamen jurídico (HU-2.4-01) ----------

export function dictamenDe({ solicitud, convocatoria, campos, dictamen }) {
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
    firmas: ["Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia"],
    pie: "Dictamen emitido conforme a las Reglas de Operación y la Convocatoria vigentes del programa.",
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
    firmas: [`${verificacion.firmante}\n${verificacion.cargo}`, "Persona beneficiaria"],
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
    firmas: ["Instancia Ejecutora del programa"],
    pie: "Constancia emitida al concluir el expediente conforme a las Reglas de Operación vigentes del programa.",
  };
}

// HU-5.1-01 · Informe estadístico de cumplimiento por programa y ejercicio fiscal (filas de /api/cierres/informe/)
export function informeCierreDe(filasInforme, hoy) {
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
    firmas: ["Instancia Ejecutora"],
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
    firmas,
    pie: "Este certificado acredita la conclusión del programa. Es válido con las firmas autógrafas o electrónicas de quienes lo emiten.",
  };
}
