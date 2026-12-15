// Módulo 4 · Finanzas. Reglas puras (sin React) que repiten las de Django para avisar antes de enviar;
// el backend las vuelve a revisar. Pantallas:
//   paginas/Ministraciones.jsx    HU-4.1-01 el Comité asigna el esquema de pago
//   paginas/SolicitudesCheque.jsx HU-4.1-02 el Área Responsable del Programa integra los soportes y turna a Finanzas
//   paginas/Pagos.jsx             HU-4.1-03 Finanzas registra el cheque o el depósito
//   paginas/PagosDisponibles.jsx  HU-4.1-04 la Ventanilla avisa a la persona beneficiaria
//   paginas/Reintegros.jsx        HU-4.2-01 la Unidad Jurídica requiere el reintegro
//   componentes/RequerimientoReintegro.jsx  HU-4.2-02 la persona lo consulta en "Mis solicitudes"
import { validarClabe } from "./reglas";

export const ETIQUETA_MINISTRACION = {
  PROGRAMADA: "Programada",
  EN_TRAMITE: "En trámite de pago",
  PAGADA: "Pagada",
};
export const TONO_MINISTRACION = { PROGRAMADA: "app-etiqueta--cerrada", EN_TRAMITE: "app-etiqueta--alerta" };

// Igual que SoporteMinistracion.Tipo en Django
export const TIPOS_SOPORTE = {
  SOLICITUD_CHEQUE: "Solicitud de cheque o de transferencia",
  // Lo piden todas las RO menos Guardabosques; lo emite la Delegación Regional y aquí solo se adjunta
  OFICIO_DELEGACION: "Oficio de solicitud de pago de la Delegación Regional Forestal",
  RECIBO: "Recibo firmado por la persona beneficiaria", // opcional: ninguna RO lo pide antes del pago
  ENTREGABLE: "Entregable de la ministración",
  CONTRATO_SERVICIOS: "Contrato de prestación de servicios técnicos firmado y sellado", // MFS, núcleos agrarios
  OTRO: "Otro soporte",
};

// Igual que Reintegro.Causa en Django
export const CAUSAS_REINTEGRO = {
  INCUMPLIMIENTO: "Incumplimiento de las Reglas de Operación o del contrato",
  INFORMACION_FALSA: "Información falsa o conflicto en el predio",
  PAGO_DE_MAS: "Pago distinto al asignado (depositado de más)",
  CAMBIO_USO_SUELO: "Cambio de uso de suelo no reportado",
  DESISTIMIENTO: "Desistimiento después de recibir el apoyo",
  PLANTA_SIN_PLANTAR: "Planta entregada que no se estableció (RO PS 8.1.9 c)",
  OTRA: "Otra que determine la instancia normativa",
};

// "002010077777777771" → "•••• 7771" (para no mostrar la CLABE completa donde no hace falta)
export const clabeCorta = (clabe) => (clabe ? `•••• ${String(clabe).slice(-4)}` : "");

// "Ministración 2 de 4"
export const nombreMinistracion = (m) => `Ministración ${m.numero} de ${m.deTotal}`;

// Lo pagado de una lista de ministraciones (para el tope del reintegro)
export const totalPagado = (ministraciones) =>
  ministraciones.filter((m) => m.estado === "PAGADA").reduce((suma, m) => suma + Number(m.importe ?? 0), 0);

// Agrupa las ministraciones por solicitud: { [idSolicitud]: [ministraciones en orden] }
export function porSolicitud(ministraciones) {
  const grupos = {};
  for (const m of ministraciones) (grupos[m.solicitud] ??= []).push(m);
  Object.values(grupos).forEach((lista) => lista.sort((a, b) => a.numero - b.numero));
  return grupos;
}

const extension = (archivo) => String(archivo?.name ?? "").toLowerCase().split(".").pop();
const FORMATOS_SOPORTE = ["pdf", "jpg", "jpeg", "png"];

// HU-4.1-02 · Un soporte de la solicitud de cheque
export function validarSoporte({ tipo, archivo }) {
  const errores = {};
  if (!tipo) errores.tipo = "Elige qué documento adjuntas.";
  if (!archivo) errores.archivo = "Adjunta el archivo.";
  else if (!FORMATOS_SOPORTE.includes(extension(archivo))) errores.archivo = "Solo se aceptan PDF, JPG o PNG.";
  return errores;
}

// HU-4.1-03 · ministracion: { monto, turnadaEl } · tieneCuenta: la persona capturó su CLABE
// programa: en Plantaciones el cheque lleva causa justificada y visto bueno (RO PS 7.1)
export function validarPago(
  { formaPago, importe, referencia, pagadaEl, comprobante, justificacionCheque, vistoBuenoCheque },
  ministracion,
  { hoy, tieneCuenta, programa }
) {
  const errores = {};
  if (!formaPago) errores.formaPago = "Elige si se pagó con cheque o por transferencia.";
  else if (formaPago === "TRANSFERENCIA" && !tieneCuenta) errores.formaPago = "La persona no tiene datos bancarios: no se puede depositar.";
  if (importe === "" || importe === undefined) errores.importe = "Captura el importe pagado.";
  else if (Number(importe) !== Number(ministracion.monto)) errores.importe = "El importe debe ser el de la ministración.";
  if (!String(referencia ?? "").trim()) errores.referencia = "Captura el número de cheque o la clave de rastreo.";
  if (!pagadaEl) errores.pagadaEl = "Captura la fecha del pago.";
  else if (pagadaEl > hoy) errores.pagadaEl = "La fecha del pago no puede ser posterior a hoy.";
  else if (ministracion.turnadaEl && pagadaEl < ministracion.turnadaEl) {
    errores.pagadaEl = "La fecha del pago no puede ser anterior al turno de la solicitud de cheque.";
  }
  if (!comprobante) errores.comprobante = "Adjunta la copia del cheque o el comprobante del depósito (PDF).";
  else if (extension(comprobante) !== "pdf") errores.comprobante = "El comprobante debe ser un PDF.";
  if (formaPago === "CHEQUE" && programa === "plantaciones") {
    if (!String(justificacionCheque ?? "").trim()) errores.justificacionCheque = "Escribe la causa que justifica el cheque.";
    if (!vistoBuenoCheque || extension(vistoBuenoCheque) !== "pdf") errores.vistoBuenoCheque = "Adjunta el visto bueno en PDF.";
  }
  return errores;
}

// HU-4.2-01 · pagado: lo que ya recibió la persona (tope del reintegro). Planta sin plantar: piezas y precio,
// sin tope por lo pagado (RO PS 8.1.9 c, inciso d)
export function validarReintegro({ causa, motivo, importe, plantas, precioPlanta, banco, clabe, titular, bloqueo, determinacion, soportes = [] }, pagado) {
  const errores = {};
  if (!causa) errores.causa = "Elige la causa del reintegro.";
  if (!String(motivo ?? "").trim()) errores.motivo = "Explica el motivo del reintegro.";
  const monto = Number(importe);
  if (causa === "PLANTA_SIN_PLANTAR") {
    if (!Number.isInteger(Number(plantas)) || !(Number(plantas) > 0)) errores.plantas = "Escribe cuántas plantas no se establecieron.";
    if (!(Number(precioPlanta) > 0)) errores.precioPlanta = "Escribe el precio oficial por planta.";
  } else if (!importe || Number.isNaN(monto) || monto <= 0) errores.importe = "El importe debe ser mayor que cero.";
  else if (monto > pagado) errores.importe = "El importe no puede ser mayor que lo pagado.";
  if (!String(banco ?? "").trim()) errores.banco = "Escribe el banco de la cuenta de PROBOSQUE.";
  if (!validarClabe(String(clabe ?? "").trim())) errores.clabe = "La CLABE debe tener 18 dígitos y un dígito de control válido.";
  if (!String(titular ?? "").trim()) errores.titular = "Escribe el titular de la cuenta.";
  if (bloqueo && !determinacion) errores.determinacion = "El bloqueo necesita la determinación autorizada (PDF).";
  else if (determinacion && extension(determinacion) !== "pdf") errores.determinacion = "La determinación debe ser un PDF.";
  if (soportes.length === 0) errores.soportes = "Adjunta al menos un soporte (por ejemplo, el acuerdo del Comité).";
  else {
    const malos = soportes.filter((s) => !FORMATOS_SOPORTE.includes(extension(s))).map((s) => s.name);
    if (malos.length) errores.soportes = `Solo se aceptan PDF, JPG o PNG: ${malos.join(", ")}.`;
  }
  return errores;
}
