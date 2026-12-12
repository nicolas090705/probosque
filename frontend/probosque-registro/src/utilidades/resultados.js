import { ESTADOS } from "../datos/catalogos";
import { RESULTADO } from "./listados";

// HU-2.5-01 · Consulta de resultados: cada solicitud termina aprobada, en espera o rechazada.
// Aquí solo se juntan los datos; la pantalla es paginas/Resultados.jsx.
//   - Aprobada / En espera: salen del listado definitivo que aprobó el Comité (paginas/Listados.jsx).
//   - Rechazada: la solicitud tiene dictamen desfavorable (estado NO_FACTIBLE en Django).

export const RESULTADO_FINAL = {
  APROBADA: "APROBADA",
  ESPERA: "ESPERA",
  RECHAZADA: "RECHAZADA",
};

export const ETIQUETA_RESULTADO_FINAL = {
  [RESULTADO_FINAL.APROBADA]: "Aprobada",
  [RESULTADO_FINAL.ESPERA]: "En espera",
  [RESULTADO_FINAL.RECHAZADA]: "Rechazada",
};

export const nombreSolicitante = (s) =>
  [s.nombres, s.apellidos, s.segundoApellido].filter(Boolean).join(" ") || s.razonSocial || s.folio;

// Cada programa llama distinto a su campo de superficie: se toma el primero que tenga valor.
const CAMPOS_SUPERFICIE = ["superficie", "superficieTotal", "superficieConvocatoriaEstatal", "superficiePredio"];

export function superficieSolicitada(solicitud) {
  for (const campo of CAMPOS_SUPERFICIE) {
    const ha = Number(solicitud?.[campo]);
    if (ha > 0) return ha;
  }
  return null;
}

// Fecha en que se dictaminó como no factible (la última nota del historial con ese estado)
const fechaDeRechazo = (solicitud) =>
  [...(solicitud.historial ?? [])].reverse().find((h) => h.estado === ESTADOS.NO_FACTIBLE)?.fecha ?? "";

// Devuelve una fila por solicitud con resultado:
//   { id, folio, nombre, municipio, convocatoriaId, programa, ejercicio, resultado, monto, folioProyecto, fecha }
// leerListado(convocatoriaId) regresa el listado de esa convocatoria (useAlmacen, viene de /api/listados/).
// Una convocatoria sin listado definitivo aprobado todavía no tiene aprobadas ni en espera.
export function resultadosDe(convocatorias, solicitudes, leerListado) {
  const filas = [];
  for (const convocatoria of convocatorias) {
    const comunes = {
      convocatoriaId: convocatoria.id,
      programa: convocatoria.programa,
      ejercicio: String(convocatoria.fechaApertura ?? "").slice(0, 4),
    };
    const listado = leerListado(convocatoria.id);
    if (listado?.aprobadoEl) {
      for (const f of listado.filas ?? []) {
        if (f.resultado !== RESULTADO.APROBADA && f.resultado !== RESULTADO.ESPERA) continue;
        filas.push({
          ...comunes,
          id: f.id,
          folio: f.folio,
          nombre: f.nombre,
          municipio: f.municipio ?? "",
          resultado: f.resultado === RESULTADO.APROBADA ? RESULTADO_FINAL.APROBADA : RESULTADO_FINAL.ESPERA,
          monto: Number(f.monto) || 0,
          folioProyecto: f.folioProyecto ?? "",
          fecha: listado.aprobadoEl,
        });
      }
    }
    // Beneficiarias registradas en la base cuyo listado no está guardado en este navegador
    const yaListadas = new Set(filas.map((f) => f.id));
    for (const s of solicitudes) {
      if (s.convocatoriaId !== convocatoria.id || s.estado !== ESTADOS.BENEFICIARIO || yaListadas.has(s.id)) continue;
      filas.push({
        ...comunes,
        id: s.id,
        folio: s.folio,
        nombre: nombreSolicitante(s),
        municipio: s.Municipio_predio ?? "",
        resultado: RESULTADO_FINAL.APROBADA,
        monto: s.montoAprobado ?? 0,
        folioProyecto: s.folioProyecto ?? "",
        fecha: s.fechaAprobacionComite ?? "",
      });
    }
    for (const s of solicitudes) {
      if (s.convocatoriaId !== convocatoria.id || s.estado !== ESTADOS.NO_FACTIBLE) continue;
      filas.push({
        ...comunes,
        id: s.id,
        folio: s.folio,
        nombre: nombreSolicitante(s),
        municipio: s.Municipio_predio ?? "",
        resultado: RESULTADO_FINAL.RECHAZADA,
        monto: null,
        folioProyecto: "",
        fecha: fechaDeRechazo(s),
      });
    }
  }
  return filas;
}

// Filtro de la pantalla: por resultado ("" = todos), por programa ("" = todos) y por texto (folio o nombre)
export function filtrarResultados(filas, { resultado = "", programa = "", texto = "" } = {}) {
  const buscado = texto.trim().toLowerCase();
  return filas.filter(
    (f) =>
      (!resultado || f.resultado === resultado) &&
      (!programa || f.programa === programa) &&
      (!buscado ||
        [f.folio, f.folioProyecto, f.nombre].some((valor) => String(valor ?? "").toLowerCase().includes(buscado)))
  );
}

// HU-1.3-01 y HU-2.1-01 · ¿El polígono que subió el solicitante alcanza para las hectáreas que declaró?
// Un polígono MÁS GRANDE es normal (puede ser todo el predio y solo se pide una parte). El problema es uno
// MÁS CHICO: no se pueden restaurar 110 ha en un polígono de 4 ha. El polígono oficial lo levanta la Delegación
// en campo (RO RHF 10.1 c y f), así que esto solo AVISA: a la ventanilla para pedir que se corrija (subsanación,
// RO 8.1.1.2) y a la Delegación para levantar en campo el predio completo. Tolerancia: 20 % (por definir).
export const TOLERANCIA_SUPERFICIE = 20;

export function diferenciaSuperficie(solicitud) {
  const declaradas = superficieSolicitada(solicitud);
  const poligono = Number(solicitud?.superficiePoligono);
  if (!declaradas || !(poligono > 0)) return null;
  const porcentaje = Math.round((Math.abs(poligono - declaradas) / declaradas) * 100);
  const fuera = poligono < declaradas && porcentaje > TOLERANCIA_SUPERFICIE; // solo si el polígono se queda corto
  return {
    declaradas,
    poligono,
    porcentaje,
    fuera,
    texto: `El polígono mide ${poligono.toLocaleString("es-MX")} ha y se declararon ${declaradas.toLocaleString("es-MX")} ha` +
      (fuera ? `: no alcanza para lo que se pide (le falta el ${porcentaje} %).` : "."),
  };
}
