// Módulo 5 · Cierre. Reglas puras (sin React) que repiten las de Django para avisar antes de enviar;
// el backend las vuelve a revisar. Pantallas: VerificacionFinal.jsx (HU-5.2-01), CierreExpedientes.jsx
// (HU-5.1-01), PadronUnico.jsx (HU-5.3-01) y Certificados.jsx (HU-5.4-01 y HU-5.5-01).
import { obligacionesDe } from "./documentos";

const extension = (archivo) => String(archivo?.name ?? "").toLowerCase().split(".").pop();

// ---------- HU-5.2-01 · Verificación técnica final ----------

// Los compromisos son las obligaciones del contrato de adhesión de ese programa. cumplido: null = sin revisar
export const compromisosDe = (programa) => obligacionesDe(programa).map((texto) => ({ texto, cumplido: null }));

// Con todos revisados, el resultado sale solo: si alguno no se cumplió, "no cumple"
export function resultadoDe(compromisos) {
  if (compromisos.some((c) => c.cumplido === null)) return "";
  return compromisos.every((c) => c.cumplido) ? "CUMPLE" : "NO_CUMPLE";
}

// Devuelve { campo: mensaje }; vacío = todo bien. firmadoEl: firma del contrato · hoy: "AAAA-MM-DD".
// Restauración manda además superficieTrabajada y resultado (sale de calculoRhf) y, en el contexto, la
// superficieAsignada del contrato.
export function validarVerificacion(
  { fecha, compromisos, observaciones, firmante, cargo, acta, superficieTrabajada, resultado },
  { firmadoEl, hoy, superficieAsignada }
) {
  const errores = {};
  if (!fecha) errores.fecha = "Captura la fecha de la visita de campo.";
  else if (fecha > hoy) errores.fecha = "La fecha de la visita no puede ser posterior a hoy.";
  else if (firmadoEl && fecha < firmadoEl) errores.fecha = "La visita no puede ser anterior a la firma del contrato.";
  if (superficieAsignada !== undefined && superficieAsignada !== null) {
    const hectareas = Number(superficieTrabajada);
    if (superficieTrabajada === "" || superficieTrabajada === null || superficieTrabajada === undefined) {
      errores.superficieTrabajada = "Captura las hectáreas trabajadas que se midieron en campo.";
    } else if (!(hectareas >= 0)) errores.superficieTrabajada = "Las hectáreas no pueden ser negativas.";
    else if (hectareas > Number(superficieAsignada)) {
      errores.superficieTrabajada = `No puede pasar de la superficie asignada (${superficieAsignada} ha): lo trabajado fuera de los polígonos dictaminados no cuenta.`;
    }
  }
  if (compromisos.some((c) => c.cumplido === null)) errores.compromisos = "Marca si se cumplió cada compromiso.";
  else if ((resultado || resultadoDe(compromisos)) === "NO_CUMPLE" && !String(observaciones ?? "").trim()) {
    errores.observaciones = "Explica qué compromisos no se cumplieron o qué superficie faltó.";
  }
  if (!String(firmante ?? "").trim()) errores.firmante = "Escribe el nombre de quien firma.";
  if (!String(cargo ?? "").trim()) errores.cargo = "Escribe el cargo de quien firma.";
  if (acta && extension(acta) !== "pdf") errores.acta = "El acta de la visita debe ser un PDF.";
  return errores;
}

// ---------- Restauración Hidrológico-Forestal (RO RHF 7.2, 8.1.9 c y 10.1 u) ----------
// La guía de Django trae los compromisos, la superficie asignada, el apoyo y la primera ministración. Aquí se repite
// la cuenta para mostrar el porcentaje y el ajuste antes de firmar; Django la vuelve a hacer al guardar.
export const PORCENTAJE_MINIMO_RHF = 70;

const centavos = (n) => Math.round(n * 100) / 100;

// → { porcentaje, alcanza, montoFinal, segunda, resultado } · null si la superficie falta o no es válida.
// alcanza: 70% o más (con menos no hay ajuste: procede el reintegro). resultado "" = faltan compromisos.
export function calculoRhf({ superficieTrabajada, compromisos }, guia) {
  const trabajada = Number(superficieTrabajada);
  const asignada = Number(guia?.superficieAsignada);
  if (superficieTrabajada === "" || superficieTrabajada === null || superficieTrabajada === undefined) return null;
  if (!(trabajada >= 0) || !(asignada > 0) || trabajada > asignada) return null;
  const porcentaje = Math.min(100, centavos((trabajada * 100) / asignada));
  const alcanza = porcentaje >= PORCENTAJE_MINIMO_RHF;
  const revisados = compromisos.every((c) => c.cumplido !== null);
  const cumplidos = compromisos.every((c) => c.cumplido === true);
  const montoFinal = cumplidos && alcanza ? centavos((Number(guia.montoAprobado) * porcentaje) / 100) : null;
  return {
    porcentaje,
    alcanza,
    montoFinal,
    segunda: montoFinal === null ? 0 : Math.max(0, centavos(montoFinal - Number(guia.primeraMinistracion))),
    resultado: !revisados ? "" : cumplidos && alcanza ? "CUMPLE" : "NO_CUMPLE",
  };
}

// El mismo texto que pone Django en resultado_texto
export function resultadoTextoRhf(calculo) {
  if (!calculo?.resultado) return "";
  if (calculo.resultado === "NO_CUMPLE") return `No cumple (${calculo.porcentaje}% de la superficie): procede reintegro`;
  return calculo.porcentaje < 100 ? `Cumple con ajuste (${calculo.porcentaje}% de la superficie)` : "Cumple sus compromisos";
}

// "3f9a…c21b": el sello completo es largo; en pantalla se muestran el principio y el final
export const selloCorto = (sello) => (sello ? `${sello.slice(0, 8)}…${sello.slice(-8)}` : "");

// ---------- HU-5.1-01 · Cierre del expediente ----------

// Estado del cierre de cada beneficiario para la tabla
// MFS no tiene verificación en campo: sin cierre, ya está "por cerrar" (Django revisa el resto del expediente)
export function etapaDeCierre({ cierre, verificacion, programa }) {
  if (cierre) return cierre.resultado === "CONCLUIDO" ? "CONCLUIDO" : "NO_CONCLUIDO";
  if (programa === "manejo-forestal") return "POR_CERRAR";
  if (!verificacion) return "SIN_VERIFICAR";
  return verificacion.resultado === "CUMPLE" ? "POR_CERRAR" : "NO_CUMPLE";
}

export const ETIQUETA_CIERRE = {
  SIN_VERIFICAR: "Falta verificación final",
  NO_CUMPLE: "Verificación: no cumple",
  POR_CERRAR: "Listo para cerrar",
  CONCLUIDO: "Concluido",
  NO_CONCLUIDO: "Cerrado sin concluir",
};

export const TONO_CIERRE = {
  SIN_VERIFICAR: "app-etiqueta--cerrada",
  NO_CUMPLE: "app-etiqueta--alerta",
  POR_CERRAR: "app-etiqueta--alerta",
  CONCLUIDO: "",
  NO_CONCLUIDO: "app-etiqueta--cerrada",
};

// ---------- HU-5.3-01 · Padrón Único ----------

// Columnas del archivo para el Padrón Único del Gobierno del Estado de México.
// Por definir con la Secretaría: el layout oficial. Mientras, van los datos que el sistema tiene del beneficiario.
export const COLUMNAS_PADRON = [
  ["folio_proyecto", "Folio de proyecto"],
  ["folio_solicitud", "Folio de solicitud"],
  ["tipo_persona", "Tipo de persona"],
  ["nombre", "Nombre o razón social"],
  ["municipio", "Municipio"],
  ["delegacion", "Delegación Regional"],
  ["programa", "Programa"],
  ["ejercicio", "Ejercicio fiscal"],
  ["monto_aprobado", "Monto aprobado"],
  ["fecha_conclusion", "Fecha de conclusión"],
];

// Escapa un valor para CSV: si trae coma, comillas o salto de línea va entre comillas dobles
const celda = (valor) => {
  const texto = String(valor ?? "");
  return /[",\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

// filas: [{ folio_proyecto, folio_solicitud, ... }] → texto CSV con encabezados.
// El BOM (﻿) al principio hace que Excel abra bien los acentos.
export function padronCsv(filas) {
  const encabezado = COLUMNAS_PADRON.map(([, titulo]) => celda(titulo)).join(",");
  const renglones = filas.map((f) => COLUMNAS_PADRON.map(([clave]) => celda(f[clave])).join(","));
  return "﻿" + [encabezado, ...renglones].join("\r\n");
}

// Descarga un texto como archivo (CSV) desde el navegador
export function descargarTexto(texto, nombre, tipo = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  const enlace = Object.assign(document.createElement("a"), { href: url, download: nombre });
  enlace.click();
  URL.revokeObjectURL(url);
}

// ---------- HU-5.4-01 y HU-5.5-01 · Certificado de graduación ----------

export const ETIQUETA_CERTIFICADO = {
  GENERADO: "Generado, por firmar",
  FORMALIZADO: "Firmado, por entregar",
  ENTREGADO: "Entregado",
  VENCIDO: "Plazo de entrega vencido",
};

export const TONO_CERTIFICADO = {
  GENERADO: "app-etiqueta--alerta",
  FORMALIZADO: "app-etiqueta--alerta",
  ENTREGADO: "",
  VENCIDO: "app-etiqueta--cerrada",
};

// Firmas que lleva el certificado (PROBOSQUE las puede cambiar al formalizarlo)
export const FIRMAS_CERTIFICADO = [
  "Director(a) General de PROBOSQUE",
  "Titular de la Instancia Ejecutora del programa",
];

export function validarCertificado({ firmantes, firmadoEl, archivoFirmado }, { generadoEl, hoy, yaTieneArchivo = false }) {
  const errores = {};
  if (!String(firmantes ?? "").split("\n").some((l) => l.trim())) {
    errores.firmantes = "Escribe quiénes firman el certificado (uno por renglón).";
  }
  if (!firmadoEl) errores.firmadoEl = "Captura la fecha de firma.";
  else if (firmadoEl > hoy) errores.firmadoEl = "La fecha de firma no puede ser posterior a hoy.";
  else if (generadoEl && firmadoEl < generadoEl) errores.firmadoEl = "La firma no puede ser anterior a la generación del certificado.";
  if (!archivoFirmado && !yaTieneArchivo) errores.archivoFirmado = "Adjunta el certificado firmado (PDF).";
  else if (archivoFirmado && extension(archivoFirmado) !== "pdf") errores.archivoFirmado = "El certificado firmado debe ser un PDF.";
  return errores;
}
