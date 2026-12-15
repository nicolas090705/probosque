// Plantaciones Sustentables (RO PS 2026). Reglas puras (sin React) que repiten las de Django para avisar antes
// de enviar; el backend las vuelve a revisar (registro/apoyos.py, seguimiento/models.py y finanzas/models.py).
import { aISO } from "./reglas";

export const PROGRAMA_PS = "plantaciones";

// RO 7.2, criterio general 10 y 8.1.9 c) inciso c): con menos del 70% ejecutado no hay ajuste, procede el reintegro
export const MINIMO_EJECUCION = 70;

// RO 7.2, concepto II: sobrevivencia mínima; por debajo hace falta el acuerdo del Comité (RO 9.4.3)
export const SOBREVIVENCIA_MINIMA = 50;

// RO 7.2, concepto II: sin disponibilidad presupuestal "únicamente se apoyará con donación de planta"
export const puedeSerSoloPlanta = (solicitud) => solicitud?.programa === PROGRAMA_PS && solicitud.concepto === "mantenimiento";

const redondear = (monto) => Math.round(monto * 100) / 100;

// Campos del FO-PB-501A con las hectáreas por tipo de plantación (concepto I) y por año (concepto II)
const TIPOS_PLANTACION = [
  "plantacionMaderable", "plantacionNavidena", "plantacionAgave", "plantacionCelulosico",
  "plantacionDendroenergeticos", "plantacionFollaje", "plantacionBiocombustible", "plantacionOtros",
  "sistemasAgroforestales",
];
const ANIOS_MANTENIMIENTO = ["mantenimientoComercial2022", "mantenimientoComercial2023", "mantenimientoComercial2024"];

const hectareas = (valor) => (Number(valor) > 0 ? Number(valor) : 0);

// HU-1.2-01 · Las hectáreas del desglose no pueden sumar más que la superficie solicitada para el concepto.
// Devuelve el mensaje de error o "".
export function validarDesglose(respuestas) {
  const campos = { plantacion: TIPOS_PLANTACION, mantenimiento: ANIOS_MANTENIMIENTO }[respuestas.concepto];
  const superficie = hectareas(respuestas.superficie);
  if (!campos || !superficie) return "";
  const suma = redondear(campos.reduce((total, campo) => total + hectareas(respuestas[campo]), 0));
  if (suma <= superficie) return "";
  const que = respuestas.concepto === "plantacion" ? "por tipo de plantación" : "por año de establecimiento";
  return `Las hectáreas ${que} suman ${suma} ha: no pueden pasar de la superficie solicitada (${superficie} ha).`;
}

// HU-3.3-01 · Planta que todavía puede ampararse con vales. solicitud.planta lo calcula Django con la tabla
// "Apoyos por hectárea" (RO 7.2). Un vale vencido también cuenta: a los 30 días se pierde esa planta (RO 8.1.7).
// null si la solicitud no es de Plantaciones o es anterior a la regla.
export function plantaDisponible(solicitud, vales = []) {
  const planta = solicitud?.planta;
  if (!planta) return null;
  const amparadas = vales.reduce((total, v) => total + Number(v.cantidad), 0);
  return { ...planta, amparadas, disponibles: Math.max(0, planta.maximo - amparadas) };
}

// "1,100 por ha" o "2,000 a 2,500 por ha"
export const densidad = ([minimo, maximo]) =>
  minimo === maximo ? `${maximo.toLocaleString("es-MX")} por ha`
    : `${minimo ? `${minimo.toLocaleString("es-MX")} a ` : "hasta "}${maximo.toLocaleString("es-MX")} por ha`;

// HU-3.2-01 · Resultado que corresponde a la verificación final en campo:
//   la planta debe quedar repartida en el 100% de la superficie (RO 7.2, criterio general 9)
//   y las actividades cubrir al menos el 70% (criterio general 10).
// Devuelve { cumple, motivo }.
export function resultadoVerificacion(porcentaje, plantaDistribuida) {
  if (Number(porcentaje) < MINIMO_EJECUCION) {
    return { cumple: false, motivo: `Se ejecutó menos del ${MINIMO_EJECUCION}% de la superficie: procede el reintegro (RO 8.1.9 c).` };
  }
  if (!plantaDistribuida) {
    return { cumple: false, motivo: "La planta se concentró en una fracción de la superficie: no cuenta como cumplimiento (RO 7.2, criterio general 9)." };
  }
  return { cumple: true, motivo: "" };
}

// HU-4.1-02 · Segunda ministración según lo ejecutado (RO 7.2: "el 30% o en su caso la parte proporcional del
// porcentaje realizado"). Apoyo final = total × porcentaje; la segunda es lo que falta después de lo ya pagado.
// Devuelve { apoyoFinal, segunda } o null si se ejecutó menos del 70%.
export function segundaMinistracion(total, porcentaje, pagado = redondear(total * 0.7)) {
  const ejecutado = Math.min(Number(porcentaje), 100);
  if (!(ejecutado >= MINIMO_EJECUCION)) return null;
  const apoyoFinal = redondear((total * ejecutado) / 100);
  return { apoyoFinal, segunda: Math.max(0, redondear(apoyoFinal - pagado)) };
}

// HU-3.2-01 · Campos propios de la verificación final de Plantaciones. Devuelve { campo: mensaje }.
export function validarVerificacion({ modalidad, resultado, porcentajeEjecutado, plantaDistribuida, observaciones }) {
  const errores = {};
  const porcentaje = Number(porcentajeEjecutado);
  if (modalidad && modalidad !== "CAMPO") errores.modalidad = "La verificación final de Plantaciones se hace en campo.";
  if (porcentajeEjecutado === "" || porcentajeEjecutado === undefined || Number.isNaN(porcentaje)) {
    errores.porcentajeEjecutado = "Captura el porcentaje de la superficie en que se realizaron las actividades.";
  } else if (porcentaje < 0 || porcentaje > 100) {
    errores.porcentajeEjecutado = "El porcentaje va de 0 a 100.";
  }
  if (plantaDistribuida !== "true" && plantaDistribuida !== "false") {
    errores.plantaDistribuida = "Indica si la planta se distribuyó en el total de la superficie.";
  }
  if (!Object.keys(errores).length && resultado === "CUMPLE") {
    const esperado = resultadoVerificacion(porcentaje, plantaDistribuida === "true");
    if (!esperado.cumple) errores.resultado = `${esperado.motivo} El resultado es "No cumple".`;
    else if (porcentaje < 100 && !String(observaciones ?? "").trim()) {
      errores.observaciones = "Escribe la justificación de la persona: sin ella no se acepta el ajuste (RO 7.2, criterio general 10).";
    }
  }
  return errores;
}

// HU-2.8-01 · Último día hábil del septiembre que sigue a la fecha (RO 7.2, criterio general 5): es el tope
// de la fecha límite de las obligaciones. Si la fecha ya pasó de ese día, es el del año siguiente.
export function ultimoDiaHabilDeSeptiembre(iso) {
  const [anio] = iso.split("-").map(Number);
  for (const a of [anio, anio + 1]) {
    const dia = new Date(a, 8, 30);
    while (dia.getDay() === 0 || dia.getDay() === 6) dia.setDate(dia.getDate() - 1);
    if (aISO(dia) > iso) return aISO(dia);
  }
  return "";
}
