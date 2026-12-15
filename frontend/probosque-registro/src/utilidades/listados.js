// HU-2.5-01 · Consolidación y aprobación de listados.
// La Instancia Ejecutora arma el listado preliminar con las solicitudes dictaminadas y el Comité
// lo aprueba según la suficiencia presupuestal. Aquí solo están las cuentas; la pantalla es vistas/Listados.jsx.

export const RESULTADO = {
  APROBADA: "APROBADA", // alcanza el presupuesto
  ESPERA: "ESPERA", // cumple, pero ya no hay suficiencia presupuestal (lista de espera)
  SIN_MONTO: "SIN_MONTO", // falta capturar el monto del apoyo: todavía no se puede asignar
};

export const ETIQUETA_RESULTADO = {
  [RESULTADO.APROBADA]: "Aprobada",
  [RESULTADO.ESPERA]: "En espera",
  [RESULTADO.SIN_MONTO]: "Falta el monto",
};

const centavos = (monto) => Math.round(Number(monto) * 100);

// Las solicitudes se atienden conforme se fueron recibiendo (RO: "la dictaminación se realizará
// conforme se vayan recibiendo"): primero la fecha de registro y, si empatan, el id.
export function ordenCronologico(solicitudes) {
  return [...solicitudes].sort(
    (a, b) => String(a.registradaEl).localeCompare(String(b.registradaEl)) || a.id - b.id
  );
}

// Orden del listado preliminar (RO 8.1.2 de cada programa): primero el puntaje más alto y, si empatan,
// la que se registró antes. El puntaje lo manda Django en solicitud.prioridad: el del dictamen técnico (MFS)
// o el de los criterios de priorización que marca el Comité. Las que todavía no tienen puntaje van al final,
// y si nadie tiene (Restauración: la RO manda asignar por fecha de registro) queda el orden cronológico.
// Si Django mandó la regla, manda ella: en Restauración el dictamen técnico también trae un puntaje (sus
// criterios de preferencia), pero la regla FECHA dice que no ordena. puntajeTecnico solo se usa sin regla.
export const puntajeDe = (s) => (s.prioridad ? s.prioridad.puntaje : s.puntajeTecnico) ?? null;

// Los predios de dependencias públicas quedan en lista de espera → al final, sin importar el puntaje.
//   MFS (RO 8.1.1.1): lo declara el formulario (predioPublico).
//   Restauración (RO 8.1.2 m): lo contesta el Área Técnica en el dictamen técnico (criterio m en "No").
export const esPredioPublico = (s) =>
  s.predioPublico === "Sí" ||
  (s.programa === "restauracion" && (s.desglosePuntaje ?? []).some((c) => c.criterio === "8.1.2 m)" && !c.cumple));

export function ordenPrioridad(solicitudes) {
  const puntaje = (s) => (puntajeDe(s) === null ? -1 : Number(puntajeDe(s)));
  return ordenCronologico(solicitudes).sort(
    (a, b) => esPredioPublico(a) - esPredioPublico(b) || puntaje(b) - puntaje(a) // sort es estable: respeta la fecha
  );
}

// Recorre la lista en orden y va restando del techo presupuestal.
//   solicitudes: [{ id, monto }] ya ordenadas. monto en pesos; 0 = apoyo en especie (solo planta).
//   techo: presupuesto autorizado en pesos.
// Cada solicitud que cabe en lo que queda se aprueba y descuenta su monto; la que no cabe pasa a
// lista de espera y se sigue con la siguiente, para no dejar presupuesto sin usar.
// Devuelve { filas: [{ ...solicitud, resultado, restante }], comprometido, disponible }.
export function asignarPresupuesto(solicitudes, techo) {
  let restante = Math.max(0, centavos(techo) || 0);
  const total = restante;
  const filas = solicitudes.map((solicitud) => {
    const sinMonto = solicitud.monto === "" || solicitud.monto === null || solicitud.monto === undefined;
    const monto = centavos(solicitud.monto);
    let resultado;
    if (sinMonto || Number.isNaN(monto) || monto < 0) resultado = RESULTADO.SIN_MONTO;
    else if (monto <= restante) {
      resultado = RESULTADO.APROBADA;
      restante -= monto;
    } else resultado = RESULTADO.ESPERA;
    return { ...solicitud, resultado, restante: restante / 100 };
  });
  return { filas, comprometido: (total - restante) / 100, disponible: restante / 100 };
}

// Folio de proyecto de las solicitudes aprobadas: PS-2026-P001, PS-2026-P002...
export const folioProyecto = (siglas, ejercicio, consecutivo) =>
  `${siglas}-${ejercicio}-P${String(consecutivo).padStart(3, "0")}`;

// Factibles que llegaron después de aprobar el listado: no están en la foto del listado definitivo.
// Quedan en lista de espera (RO 8.1.2): el Comité puede reabrir el listado o usarlas en una sustitución (RO 10.2 b).
//   preliminar: factibles de hoy, ya ordenadas por prioridad · filasAprobadas: foto guardada al aprobar
export function factiblesTardias(preliminar, filasAprobadas = []) {
  const enListado = new Set(filasAprobadas.map((f) => f.id));
  return preliminar.filter((s) => !enListado.has(s.id));
}

// ---------- RO 9.4.2 · Quórum de la sesión del Comité ----------
// comite: lo que regresa /api/listados/comite/ · asistencia: { clave: { asistio, nombre, suplente } }
// Misma regla que aprobacion/comite.py (Django es quien decide; esto solo avisa mientras se llena el formulario):
// la mitad más uno de Presidencia, Secretaría Técnica y vocales, y las personas que deben estar presentes.
export function quorumDe(comite, asistencia) {
  const vino = (clave) => Boolean(asistencia[clave]?.asistio);
  const presentes = comite.integrantes.filter((i) => i.cuenta_quorum && vino(i.clave)).length;
  const corto = (i) => {
    const [cargo, detalle] = i.cargo.split(" · ");
    return cargo === "Vocal" || cargo === "Invitado" ? detalle : cargo;
  };
  let faltan = comite.integrantes.filter((i) => comite.obligatorios.includes(i.clave) && !vino(i.clave)).map(corto);
  // Guardabosques: basta la Presidencia o la Secretaría Técnica (RO PEG 9.4.2, "y/o")
  if (comite.minimo_presentes === "alguno" && faltan.length < comite.obligatorios.length) faltan = [];
  return {
    presentes,
    base: comite.base_quorum,
    requerido: comite.quorum,
    faltan,
    hay: presentes >= comite.quorum && faltan.length === 0,
  };
}

// RO 9.4.1 · Votación del listado: votan las personas con voz y voto y el empate lo decide la Presidencia.
// Django hace la misma cuenta (aprobacion/comite.py, contar_votos); aquí es para verla mientras se captura.
export const VOTO = { A_FAVOR: "A favor", EN_CONTRA: "En contra", ABSTENCION: "Abstención" };

export function votacionDe(comite, asistencia) {
  const votan = comite.integrantes.filter((i) => i.calidad === "VOZ_Y_VOTO" && asistencia[i.clave]?.asistio);
  const cuantos = (voto) => votan.filter((i) => asistencia[i.clave].voto === voto).length;
  const [aFavor, enContra, abstenciones] = Object.keys(VOTO).map(cuantos);
  const presidencia = asistencia.PRESIDENCIA?.asistio ? asistencia.PRESIDENCIA.voto : "";
  return {
    aFavor, enContra, abstenciones,
    faltan: votan.length - aFavor - enContra - abstenciones,
    empate: aFavor === enContra,
    aprobado: aFavor === enContra ? presidencia === "A_FAVOR" : aFavor > enContra,
  };
}
