import { describe, expect, it } from "vitest";
import { diferenciaSuperficie, filtrarResultados, RESULTADO_FINAL, resultadosDe, superficieSolicitada } from "./resultados";

const convocatorias = [
  { id: 1, programa: "plantaciones", fechaApertura: "2026-01-10" },
  { id: 2, programa: "restauracion", fechaApertura: "2026-02-01" },
];

const solicitudes = [
  { id: 10, folio: "PS-2026-0010", convocatoriaId: 1, estado: "JURIDICO_FAVORABLE", nombres: "Ana", apellidos: "Ruiz" },
  { id: 11, folio: "PS-2026-0011", convocatoriaId: 1, estado: "JURIDICO_FAVORABLE", nombres: "Luis", apellidos: "Mora" },
  {
    id: 12, folio: "PS-2026-0012", convocatoriaId: 1, estado: "NO_FACTIBLE", nombres: "Eva", apellidos: "Paz",
    historial: [{ fecha: "2026-03-01", estado: "RECIBIDA" }, { fecha: "2026-03-09", estado: "NO_FACTIBLE" }],
  },
  { id: 20, folio: "RHF-2026-0020", convocatoriaId: 2, estado: "JURIDICO_FAVORABLE", nombres: "Sara", apellidos: "Luna" },
];

const listados = {
  1: {
    aprobadoEl: "2026-03-15",
    filas: [
      { id: 10, folio: "PS-2026-0010", nombre: "Ana Ruiz", monto: 40000, resultado: "APROBADA", folioProyecto: "PS-2026-P001" },
      { id: 11, folio: "PS-2026-0011", nombre: "Luis Mora", monto: 90000, resultado: "ESPERA", folioProyecto: "" },
    ],
  },
};
const leerListado = (id) => listados[id] ?? { techo: "", montos: {} };

describe("resultadosDe", () => {
  const filas = resultadosDe(convocatorias, solicitudes, leerListado);

  it("toma aprobadas y en espera del listado definitivo, y rechazadas del dictamen desfavorable", () => {
    expect(filas.map((f) => [f.folio, f.resultado])).toEqual([
      ["PS-2026-0010", RESULTADO_FINAL.APROBADA],
      ["PS-2026-0011", RESULTADO_FINAL.ESPERA],
      ["PS-2026-0012", RESULTADO_FINAL.RECHAZADA],
    ]);
    expect(filas[0]).toMatchObject({ folioProyecto: "PS-2026-P001", monto: 40000, fecha: "2026-03-15", ejercicio: "2026" });
    expect(filas[2].fecha).toBe("2026-03-09");
  });

  it("no incluye las solicitudes de una convocatoria sin listado definitivo aprobado", () => {
    expect(filas.some((f) => f.folio === "RHF-2026-0020")).toBe(false);
  });

  it("filtra por resultado, programa y texto", () => {
    expect(filtrarResultados(filas, { resultado: RESULTADO_FINAL.ESPERA }).map((f) => f.id)).toEqual([11]);
    expect(filtrarResultados(filas, { programa: "restauracion" })).toEqual([]);
    expect(filtrarResultados(filas, { texto: "p001" }).map((f) => f.id)).toEqual([10]);
    expect(filtrarResultados(filas, { texto: " eva " }).map((f) => f.id)).toEqual([12]);
  });
});

describe("superficieSolicitada", () => {
  it("usa el primer campo de superficie con valor, según el programa", () => {
    expect(superficieSolicitada({ superficie: "12.5", superficieTotal: "30" })).toBe(12.5);
    expect(superficieSolicitada({ superficieTotal: "30" })).toBe(30);
    expect(superficieSolicitada({ nombres: "Ana" })).toBeNull();
  });
});

describe("diferencia entre el polígono y la superficie declarada", () => {
  it("avisa cuando el polígono no cuadra con lo declarado (110 ha contra 4 ha)", () => {
    const d = diferenciaSuperficie({ superficieTotal: "110", superficiePoligono: 4.1 });
    expect(d.fuera).toBe(true);
    expect(d.porcentaje).toBe(96);
    expect(d.texto).toContain("4.1 ha");
  });
  it("un polígono más grande que lo pedido es normal (todo el predio, se pide una parte)", () => {
    expect(diferenciaSuperficie({ superficieTotal: "6", superficiePoligono: 48.7 }).fuera).toBe(false);
  });
  it("dentro de la tolerancia no hay alerta; sin polígono no hay comparación", () => {
    expect(diferenciaSuperficie({ superficieTotal: "10", superficiePoligono: 9 }).fuera).toBe(false);
    expect(diferenciaSuperficie({ superficieTotal: "10" })).toBeNull();
  });
});
