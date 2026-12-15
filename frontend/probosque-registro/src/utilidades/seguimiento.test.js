import { describe, expect, it } from "vitest";
import {
  estaFormalizada, mesLargo, mesesDeCumplimiento, periodosPendientes, validarEntrega, validarInspeccion, validarReporte, validarVale,
} from "./seguimiento";

const archivo = (name) => ({ name });

describe("HU-3.1-01 · reportes de cumplimiento", () => {
  it("el seguimiento empieza con la formalización del contrato", () => {
    expect(estaFormalizada({ historial: [{ evento: "CONTRATO_ENVIADO" }] })).toBe(false);
    expect(estaFormalizada({ historial: [{ evento: "CONTRATO_FORMALIZADO" }] })).toBe(true);
  });

  it("un reporte por cada mes de cumplimiento, sin depender de la fecha de hoy", () => {
    expect(mesesDeCumplimiento("2026-01-15", "2026-06-15")).toBe(5);
    expect(mesesDeCumplimiento("2026-01-15", "2026-06-20")).toBe(6); // un mes empezado cuenta
    expect(mesesDeCumplimiento("2026-03-10", "2026-03-30")).toBe(1);
    expect(periodosPendientes("2026-11-20", "2027-04-20", ["2026-12"])).toEqual(["2026-11", "2027-01", "2027-02", "2027-03"]);
  });

  it("nombra el mes en español", () => {
    expect(mesLargo("2026-12")).toBe("diciembre de 2026");
  });

  it("pide mes, actividades y el reporte en PDF; los soportes pueden ser fotos", () => {
    expect(Object.keys(validarReporte({ tipo: "PERIODICO" }))).toEqual(["periodo", "actividades", "archivo"]);
    expect(validarReporte({ tipo: "FINAL", actividades: "Listo", archivo: archivo("informe.pdf") })).toEqual({});
    const errores = validarReporte({
      tipo: "PERIODICO", periodo: "2026-12", actividades: "Recorridos", archivo: archivo("r.docx"),
      soportes: [archivo("foto.jpg"), archivo("video.mp4")],
    });
    expect(errores.archivo).toMatch(/PDF/);
    expect(errores.soportes).toMatch(/video\.mp4/);
  });
});

describe("HU-3.2-01 · inspecciones", () => {
  const base = { modalidad: "CAMPO", obligacion: "INTERMEDIA", fecha: "2026-12-01", resultado: "CUMPLE" };
  const contexto = { firmadoEl: "2026-10-01", hoy: "2026-12-04", tieneInformeFinal: false };

  it("una evaluación intermedia que cumple no pide formato", () => {
    expect(validarInspeccion(base, contexto)).toEqual({});
  });

  it("no cumple pide observaciones y la fecha va entre la firma y hoy", () => {
    expect(validarInspeccion({ ...base, resultado: "NO_CUMPLE" }, contexto).observaciones).toBeTruthy();
    expect(validarInspeccion({ ...base, fecha: "2026-12-05" }, contexto).fecha).toMatch(/posterior/);
    expect(validarInspeccion({ ...base, fecha: "2026-09-30" }, contexto).fecha).toMatch(/firma/);
  });

  it("la evaluación final necesita el informe final y el FO-PB-509-A", () => {
    expect(validarInspeccion({ ...base, obligacion: "FINAL" }, contexto).obligacion).toMatch(/informe final/);
    const conInforme = { ...contexto, tieneInformeFinal: true };
    expect(validarInspeccion({ ...base, obligacion: "FINAL" }, conInforme).formato).toMatch(/FO-PB-509-A/);
    expect(validarInspeccion({ ...base, obligacion: "FINAL", formato: archivo("fo.pdf") }, conInforme)).toEqual({});
  });
});

describe("HU-3.3-01 · vale y entrega de planta", () => {
  it("el vale pide vivero, especies y una cantidad entera", () => {
    expect(Object.keys(validarVale({ cantidad: "2.5" }))).toEqual(["vivero", "especies", "cantidad"]);
    expect(validarVale({ vivero: "Santa Cruz", especies: "Pino", cantidad: "1100" })).toEqual({});
  });

  it("en Plantaciones la planta se elige del inventario", () => {
    expect(Object.keys(validarVale({ cantidad: "100" }, true))).toEqual(["existencia"]);
    expect(validarVale({ existencia: "3", cantidad: "100" }, true)).toEqual({});
  });

  const vale = { emitidoEl: "2026-11-20", fechaLimite: "2026-12-20", cartaCompromisoUrl: null };

  it("sin contrato formalizado la entrega pide la carta compromiso", () => {
    const sinFormalizar = { hoy: "2026-12-04", formalizada: false };
    expect(validarEntrega({ entregadoEl: "2026-12-01" }, vale, sinFormalizar).cartaCompromiso).toBeTruthy();
    expect(validarEntrega({ entregadoEl: "2026-12-01", cartaCompromiso: archivo("carta.pdf") }, vale, sinFormalizar)).toEqual({});
    expect(validarEntrega({ entregadoEl: "2026-12-01" }, vale, { ...sinFormalizar, formalizada: true })).toEqual({});
  });

  it("la entrega va entre la emisión, hoy y la fecha límite", () => {
    const contexto = { hoy: "2026-12-30", formalizada: true };
    expect(validarEntrega({ entregadoEl: "2026-11-19" }, vale, contexto).entregadoEl).toMatch(/antes de emitir/);
    expect(validarEntrega({ entregadoEl: "2026-12-21" }, vale, contexto).entregadoEl).toMatch(/venció/);
  });
});
