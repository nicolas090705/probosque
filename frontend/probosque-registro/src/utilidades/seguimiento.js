// Módulo 3 · Seguimiento. Reglas puras (sin React) que repiten las de Django para avisar antes de enviar;
// el backend las vuelve a revisar. Las pantallas son componentes/ReportesCumplimiento.jsx (HU-3.1-01),
// paginas/Seguimiento.jsx (HU-3.2-01) y paginas/EntregaPlanta.jsx (HU-3.3-01).
import { PROGRAMA_PS, validarVerificacion } from "./plantaciones";

// La formalización del contrato (HU-2.8-01) queda en el historial con este evento: ahí empieza el seguimiento
export const estaFormalizada = (solicitud) =>
  (solicitud?.historial ?? []).some((h) => h.evento === "CONTRATO_FORMALIZADO");

export const mesDe = (iso) => String(iso ?? "").slice(0, 7); // "2026-12-04" → "2026-12"

const NOMBRES_MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "octubre", "noviembre", "diciembre"];

// "2026-12" → "diciembre de 2026"
export function mesLargo(periodo) {
  const [anio, mes] = String(periodo ?? "").split("-");
  const nombre = NOMBRES_MES[Number(mes) - 1];
  return nombre ? `${nombre} de ${anio}` : "";
}

// "2026-12" → "Diciembre 2026" (así lo ve el área técnica al elegir qué mes evalúa; igual que Django)
export function mesTitulo(periodo) {
  const [anio, mes] = String(periodo ?? "").split("-");
  const nombre = NOMBRES_MES[Number(mes) - 1];
  return nombre ? `${nombre[0].toUpperCase()}${nombre.slice(1)} ${anio}` : "";
}

// HU-3.2-01 · Qué puede evaluar el área técnica con lo que envió la persona beneficiaria:
//   pendientes: los reportes (cada mes, o el entregable en MFS) que ya envió y todavía no se evalúan
//   finalLista: la evaluación final se habilita con el informe final enviado y todos los demás ya evaluados
//   motivoFinal: por qué todavía no (para mostrarlo junto a la opción deshabilitada)
export function opcionesDeEvaluacion({ reportes, inspecciones }) {
  const evaluados = new Set(inspecciones.map((i) => i.reporte).filter(Boolean));
  const textoDe = (r) => (r.tipo === "PERIODICO" ? mesTitulo(r.periodo) : r.tipoTexto);
  const pendientes = reportes
    .filter((r) => r.tipo !== "FINAL" && !evaluados.has(r.id))
    .sort((a, b) => String(a.periodo).localeCompare(String(b.periodo)))
    .map((r) => ({ id: r.id, texto: textoDe(r) }));
  const informeFinal = reportes.some((r) => r.tipo === "FINAL");
  const motivoFinal = !informeFinal
    ? "Se habilita cuando la persona beneficiaria envíe su informe final."
    : pendientes.length
      ? `Antes evalúa: ${pendientes.map((p) => p.texto).join(", ")}.`
      : "";
  return { pendientes, finalLista: informeFinal && pendientes.length === 0, motivoFinal };
}

// Cuántos meses dura el cumplimiento que se le asignó (de la firma a la fecha límite). Igual que Django:
// un mes empezado cuenta completo (15/ene → 15/jun = 5; 15/ene → 20/jun = 6). Mínimo 1.
export function mesesDeCumplimiento(firmadoEl, fechaLimite) {
  const [a1, m1, d1] = String(firmadoEl).slice(0, 10).split("-").map(Number);
  const [a2, m2, d2] = String(fechaLimite).slice(0, 10).split("-").map(Number);
  const meses = (a2 - a1) * 12 + (m2 - m1) + (d2 > d1 ? 1 : 0);
  return Math.max(1, meses);
}

// Los meses que se reportan: uno por cada mes de cumplimiento, empezando en el mes de la firma
// (5 meses = 5 reportes). No depende de la fecha de hoy: se pueden entregar cuando la persona quiera.
export function periodosDelContrato(firmadoEl, fechaLimite) {
  let [anio, mes] = mesDe(firmadoEl).split("-").map(Number);
  const periodos = [];
  for (let i = 0; i < mesesDeCumplimiento(firmadoEl, fechaLimite); i++) {
    periodos.push(`${anio}-${String(mes).padStart(2, "0")}`);
    mes += 1;
    if (mes > 12) [anio, mes] = [anio + 1, 1];
  }
  return periodos;
}

// Los que todavía no envía, del más antiguo al más reciente
export const periodosPendientes = (firmadoEl, fechaLimite, enviados = []) =>
  periodosDelContrato(firmadoEl, fechaLimite).filter((p) => !enviados.includes(p));

const extension = (archivo) => String(archivo?.name ?? "").toLowerCase().split(".").pop();
const FORMATOS_SOPORTE = ["pdf", "jpg", "jpeg", "png"];

// HU-3.1-01 · Devuelve { campo: mensaje }; vacío = todo bien
export function validarReporte({ tipo, periodo, actividades, archivo, soportes = [] }) {
  const errores = {};
  if (tipo === "PERIODICO" && !periodo) errores.periodo = "Elige el mes que reportas.";
  if (!String(actividades ?? "").trim()) errores.actividades = "Describe las actividades que realizaste.";
  if (!archivo) errores.archivo = "Adjunta tu reporte en PDF con el formato establecido.";
  else if (extension(archivo) !== "pdf") errores.archivo = "El reporte debe ser un PDF.";
  const malos = soportes.filter((s) => !FORMATOS_SOPORTE.includes(extension(s))).map((s) => s.name);
  if (malos.length) errores.soportes = `Solo se aceptan PDF, JPG o PNG: ${malos.join(", ")}.`;
  return errores;
}

// HU-3.2-01 · firmadoEl: fecha de firma del contrato · tieneInformeFinal: la persona ya envió su informe final
// programa: en Plantaciones la evaluación final es la verificación en campo y pide porcentaje y distribución
export function validarInspeccion(inspeccion, { firmadoEl, hoy, finalLista = true, motivoFinal = "", programa }) {
  const { reporte, modalidad, obligacion, fecha, resultado, observaciones, formato } = inspeccion;
  const errores = {};
  if (!modalidad) errores.modalidad = "Elige si la evaluación fue de campo o de gabinete.";
  if (!obligacion) errores.obligacion = "Elige si es una evaluación mensual o la evaluación final.";
  else if (obligacion === "FINAL" && !finalLista) errores.obligacion = motivoFinal;
  else if (obligacion === "INTERMEDIA" && !reporte) errores.reporte = "Elige el mes que vas a evaluar.";
  if (!fecha) errores.fecha = "Captura la fecha de la evaluación.";
  else if (fecha > hoy) errores.fecha = "La fecha no puede ser posterior a hoy.";
  else if (firmadoEl && fecha < firmadoEl) errores.fecha = "La evaluación no puede ser anterior a la firma del contrato.";
  if (!resultado) errores.resultado = "Elige el resultado.";
  else if (resultado === "NO_CUMPLE" && !String(observaciones ?? "").trim()) {
    errores.observaciones = "Explica qué obligación no se cumplió.";
  }
  if (formato && extension(formato) !== "pdf") errores.formato = "El formato debe ser un PDF.";
  else if (obligacion === "FINAL" && !formato) errores.formato = "Adjunta el FO-PB-509-A (Informe final de actividades) firmado.";
  if (programa === PROGRAMA_PS && obligacion === "FINAL") return { ...validarVerificacion(inspeccion), ...errores };
  return errores;
}

// ---------- HU-3.3-01 · Vale y entrega de planta ----------

// Programas que donan planta y plazo para recogerla (igual que PLAZO_RECOLECCION en Django)
export const PLAZO_RECOLECCION = {
  plantaciones: "30 días naturales",
  restauracion: "15 días hábiles",
};

// Concepto aprobado que respalda la planta: Plantaciones elige un concepto; Restauración captura hectáreas por concepto
const CONCEPTOS_RHF = {
  restauracionIntegral: "Restauración forestal integral",
  bosquesAgua: "Bosques de Agua",
  preservacionReforestacion2022: "Preservación de reforestaciones 2022",
  preservacionReforestacion2023: "Preservación de reforestaciones 2023",
  preservacionReforestacion2024: "Preservación de reforestaciones 2024",
};

export function conceptoDePlanta(solicitud, nombreConcepto) {
  if (solicitud.programa === "plantaciones") {
    return [nombreConcepto(solicitud.concepto), solicitud.superficie && `${solicitud.superficie} ha`].filter(Boolean).join(" · ");
  }
  return Object.entries(CONCEPTOS_RHF)
    .filter(([campo]) => Number(solicitud[campo]) > 0)
    .map(([campo, nombre]) => `${nombre} (${solicitud[campo]} ha)`)
    .join(", ") || "Restauración hidrológico-forestal";
}

export const ETIQUETA_VALE ={ VIGENTE: "Vigente", ENTREGADO: "Planta entregada", VENCIDO: "Vencido" };
export const TONO_VALE = { VIGENTE: "app-etiqueta--alerta", VENCIDO: "app-etiqueta--cerrada" };

export function validarVale({ vivero, especies, existencia, cantidad }, conInventario = false) {
  const errores = {};
  if (conInventario) {
    if (!existencia) errores.existencia = "Elige la planta del inventario.";
  } else {
    if (!String(vivero ?? "").trim()) errores.vivero = "Escribe el vivero donde se recoge la planta.";
    if (!String(especies ?? "").trim()) errores.especies = "Escribe las especies que ampara el vale.";
  }
  if (!Number.isInteger(Number(cantidad)) || Number(cantidad) <= 0) errores.cantidad = "Escribe cuántas plantas (número entero mayor que cero).";
  return errores;
}

// vale: { emitidoEl, fechaLimite, cartaCompromisoUrl } · formalizada: el contrato ya se firmó
export function validarEntrega({ entregadoEl, cartaCompromiso }, vale, { hoy, formalizada }) {
  const errores = {};
  if (!entregadoEl) errores.entregadoEl = "Captura la fecha de entrega.";
  else if (entregadoEl > hoy) errores.entregadoEl = "La fecha de entrega no puede ser posterior a hoy.";
  else if (entregadoEl < vale.emitidoEl) errores.entregadoEl = "La planta no se puede entregar antes de emitir el vale.";
  else if (entregadoEl > vale.fechaLimite) errores.entregadoEl = "El vale ya venció: emite uno nuevo.";
  if (cartaCompromiso && extension(cartaCompromiso) !== "pdf") errores.cartaCompromiso = "La carta compromiso debe ser un PDF.";
  else if (!cartaCompromiso && !vale.cartaCompromisoUrl && !formalizada) {
    errores.cartaCompromiso = "El contrato aún no se formaliza: adjunta la carta compromiso.";
  }
  return errores;
}
