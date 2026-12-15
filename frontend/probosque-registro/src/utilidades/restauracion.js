// Restauración Hidrológico-Forestal. Reglas puras (sin React) que repiten las de Django para avisar antes de
// enviar; el backend las vuelve a revisar y su respuesta es la que vale.
// Pantallas: paginas/DiagnosticoCampo.jsx (HU-2.2-01), componentes/PtrfiActualizado.jsx y paginas/Contratos.jsx
// (PTRFI actualizado, RO RHF 8.1.1.2).
import { fechaLarga } from "./reglas";

const extension = (archivo) => String(archivo?.name ?? "").toLowerCase().split(".").pop();
const numero = (valor) => (valor === "" || valor === null || valor === undefined ? null : Number(valor));
const vacio = (valor) => !String(valor ?? "").trim();

// RO RHF 10.1 s): plantas por hectárea según la cobertura de copa y la zona climática.
// guia.plantas_por_hectarea = [{ cobertura_hasta, minimo: { TEMPLADA, CALIDA }, maximo }]
// superficies = { BOSQUES_AGUA: 3, ... }: solo cuentan los conceptos que llevan planta.
// Regresa { porHa: [min, max], hectareas, minimo, maximo } o null si aún no se puede calcular.
export function planta(guia, { coberturaArborea, zonaClimatica }, superficies) {
  const cobertura = numero(coberturaArborea);
  if (cobertura === null || !zonaClimatica) return null;
  const rango = (guia?.plantas_por_hectarea ?? []).find((r) => cobertura <= Number(r.cobertura_hasta));
  if (!rango) return null; // más de 49%: no es elegible
  const hectareas = (guia.conceptos ?? [])
    .filter((c) => c.lleva_planta)
    .reduce((suma, c) => suma + (Number(superficies?.[c.concepto]) || 0), 0);
  if (hectareas <= 0) return null;
  const minimoHa = rango.minimo[zonaClimatica];
  return {
    porHa: [minimoHa, rango.maximo],
    hectareas,
    minimo: Math.ceil(minimoHa * hectareas),
    maximo: Math.floor(rango.maximo * hectareas),
  };
}

// Criterios de una lista sin contestar. tablas = [{ clave, criterios: [{ numero }] }]
export const sinContestar = (tablas, respuestas) =>
  (tablas ?? []).flatMap((t) => t.criterios.filter((c) => typeof respuestas?.[t.clave]?.[c.numero] !== "boolean"));

// HU-2.2-01 · Devuelve { campo: mensaje }; vacío = todo bien
export function validarDiagnostico({ datos, superficies, respuestas, guia, hoy, registradaEl, conPoligono, conFotos }) {
  const errores = {};
  if (!datos.fechaVisita) errores.fechaVisita = "Captura la fecha de la visita.";
  else if (datos.fechaVisita > hoy) errores.fechaVisita = "La fecha de la visita no puede ser posterior a hoy.";
  else if (registradaEl && datos.fechaVisita < registradaEl) {
    errores.fechaVisita = "La visita no puede ser anterior al registro de la solicitud.";
  }
  if (vacio(datos.tecnico)) errores.tecnico = "Escribe el nombre de la persona técnica que hizo la visita.";
  if (!datos.zonaClimatica) errores.zonaClimatica = "Elige la zona climática: define las plantas por hectárea.";
  if (vacio(datos.tipoVegetacion)) errores.tipoVegetacion = "Escribe el tipo de vegetación.";
  const cobertura = numero(datos.coberturaArborea);
  if (cobertura === null) errores.coberturaArborea = "Captura la cobertura arbórea medida.";
  else if (cobertura < 0 || cobertura > 100) errores.coberturaArborea = "Es un porcentaje entre 0 y 100.";

  const conPreservacion = (guia?.conceptos ?? []).some((c) => c.concepto === "PRESERVACION");
  if (conPreservacion) {
    const sobrevivencia = numero(datos.sobrevivencia);
    if (sobrevivencia === null) errores.sobrevivencia = "Preservación: captura la sobrevivencia de la reforestación (RO 8.1.1.1 d).";
    else if (sobrevivencia < 0 || sobrevivencia > 100) errores.sobrevivencia = "Es un porcentaje entre 0 y 100.";
  }

  if ((guia?.conceptos ?? []).some((c) => c.concepto === "mantenimiento")) {
    const sobrevivencia = numero(datos.sobrevivencia);
    if (sobrevivencia === null) errores.sobrevivencia = "Mantenimiento: captura la sobrevivencia; de ella depende la planta que se repone (RO 7.2).";
    else if (sobrevivencia < 0 || sobrevivencia > 100) errores.sobrevivencia = "Es un porcentaje entre 0 y 100.";
  }

  for (const c of guia?.conceptos ?? []) {
    const ha = numero(superficies?.[c.concepto]);
    if (ha === null) errores[`ha-${c.concepto}`] = "Escribe las hectáreas aptas (0 si ninguna).";
    else if (ha < 0) errores[`ha-${c.concepto}`] = "Las hectáreas no pueden ser negativas.";
    else if (ha > Number(c.pedidas)) errores[`ha-${c.concepto}`] = `No puede pasar de lo que pidió (${c.pedidas} ha).`;
  }

  const faltan = sinContestar(guia?.listas, respuestas);
  if (faltan.length) errores.respuestas = `Contesta Sí o No en todos los criterios de campo (faltan ${faltan.length}).`;
  if (!conPoligono) errores.poligono = "Traza la poligonal en el mapa (al menos 3 puntos) o sube el archivo del GPS.";
  if (!conFotos) errores.fotos = "Adjunta al menos una fotografía de la visita como evidencia.";
  return errores;
}

const FORMATOS_FOTO = ["jpg", "jpeg", "png"];
export const fotosInvalidas = (fotos) => (fotos ?? []).filter((f) => !FORMATOS_FOTO.includes(extension(f))).map((f) => f.name);



// ---------- RO RHF 8.1.1.2 (último párrafo) y 8.1.9 b num. 4 · PTRFI actualizado ----------
// Con Restauración Forestal Integral, si la superficie asignada es distinta a la solicitada, la persona beneficiaria
// ajusta su PTRFI y lo entrega en 10 días hábiles; sin él no se elabora el contrato.
// ptrfi = solicitud.ptrfiActualizado: { solicitadas, asignadas, fechaLimite, entregado } o null si no aplica.

// Último PTRFI actualizado que subió la persona ({ url, nombre }) o null
export const documentoPtrfi = (solicitud) =>
  (solicitud?.documentos ?? []).filter((d) => d.tipo === "ptrfiActualizado").at(-1) ?? null;

export function avisoPtrfi(ptrfi, hoy) {
  if (!ptrfi) return "";
  const base = `Se asignaron ${ptrfi.asignadas} ha de Restauración Forestal Integral y se pidieron ${ptrfi.solicitadas} ha`;
  if (ptrfi.entregado) return `${base}: el PTRFI actualizado ya se entregó y el contrato se elabora con él (RO RHF 8.1.1.2).`;
  if (hoy > ptrfi.fechaLimite) {
    return (
      `${base}: el PTRFI ajustado a la superficie asignada debía entregarse a más tardar el ${fechaLarga(ptrfi.fechaLimite)}. ` +
      "Sin él no se elabora el contrato de adhesión y, si no hay causa justificada, el Comité puede dar de baja (RO RHF 8.1.9 b num. 4)."
    );
  }
  return (
    `${base}: ajusta el PTRFI a la superficie asignada y entrégalo a más tardar el ${fechaLarga(ptrfi.fechaLimite)}. ` +
    "Sin él no se elabora el contrato de adhesión (RO RHF 8.1.1.2)."
  );
}
