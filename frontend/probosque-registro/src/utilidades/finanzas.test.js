import { describe, expect, it } from "vitest";
import { clabeCorta, porSolicitud, totalPagado, validarPago, validarReintegro, validarSoporte } from "./finanzas";

const archivo = (name) => ({ name });
const CLABE = "002010077777777771";

describe("HU-4.1-01 y 4.1-02 · ministraciones y soportes", () => {
  it("agrupa las ministraciones por solicitud y en orden", () => {
    const grupos = porSolicitud([{ solicitud: 7, numero: 2 }, { solicitud: 7, numero: 1 }, { solicitud: 9, numero: 1 }]);
    expect(grupos[7].map((m) => m.numero)).toEqual([1, 2]);
    expect(Object.keys(grupos)).toEqual(["7", "9"]);
  });

  it("el soporte pide tipo y un PDF o imagen", () => {
    expect(Object.keys(validarSoporte({}))).toEqual(["tipo", "archivo"]);
    expect(validarSoporte({ tipo: "RECIBO", archivo: archivo("recibo.docx") }).archivo).toMatch(/PDF/);
    expect(validarSoporte({ tipo: "RECIBO", archivo: archivo("recibo.jpg") })).toEqual({});
  });
});

describe("HU-4.1-03 · registro del pago", () => {
  const ministracion = { monto: "12775.00", turnadaEl: "2026-12-01" };
  const contexto = { hoy: "2026-12-04", tieneCuenta: true };
  const pago = { formaPago: "TRANSFERENCIA", importe: "12775", referencia: "RASTREO1", pagadaEl: "2026-12-02", comprobante: archivo("c.pdf") };

  it("un pago completo no tiene errores", () => {
    expect(validarPago(pago, ministracion, contexto)).toEqual({});
  });

  it("el importe es el de la ministración y la fecha va entre el turno y hoy", () => {
    expect(validarPago({ ...pago, importe: "100" }, ministracion, contexto).importe).toBeTruthy();
    expect(validarPago({ ...pago, pagadaEl: "2026-11-30" }, ministracion, contexto).pagadaEl).toMatch(/turno/);
    expect(validarPago({ ...pago, pagadaEl: "2026-12-05" }, ministracion, contexto).pagadaEl).toMatch(/posterior/);
  });

  it("sin CLABE no se deposita, pero sí se puede pagar con cheque", () => {
    const sinCuenta = { ...contexto, tieneCuenta: false };
    expect(validarPago(pago, ministracion, sinCuenta).formaPago).toMatch(/datos bancarios/);
    expect(validarPago({ ...pago, formaPago: "CHEQUE" }, ministracion, sinCuenta)).toEqual({});
  });

  it("en Plantaciones el cheque pide la causa y el visto bueno (RO PS 7.1)", () => {
    const ps = { ...contexto, programa: "plantaciones" };
    const cheque = { ...pago, formaPago: "CHEQUE" };
    expect(Object.keys(validarPago(cheque, ministracion, ps))).toEqual(["justificacionCheque", "vistoBuenoCheque"]);
    expect(validarPago({ ...cheque, justificacionCheque: "Sin banco cercano", vistoBuenoCheque: archivo("vb.pdf") }, ministracion, ps)).toEqual({});
    expect(validarPago(pago, ministracion, ps)).toEqual({});
  });
});

describe("HU-4.2-01 · reintegros", () => {
  const reintegro = {
    causa: "INCUMPLIMIENTO", motivo: "No reportó", importe: "5000", banco: "BBVA", clabe: CLABE, titular: "PROBOSQUE",
    soportes: [archivo("acuerdo.pdf")],
  };

  it("un reintegro completo no tiene errores", () => {
    expect(validarReintegro(reintegro, 12775)).toEqual({});
  });

  it("no se pide más de lo pagado, la CLABE se valida y el bloqueo pide la determinación", () => {
    expect(validarReintegro({ ...reintegro, importe: "20000" }, 12775).importe).toMatch(/pagado/);
    expect(validarReintegro({ ...reintegro, clabe: "123" }, 12775).clabe).toBeTruthy();
    expect(validarReintegro({ ...reintegro, bloqueo: true }, 12775).determinacion).toMatch(/determinación/);
    expect(validarReintegro({ ...reintegro, soportes: [] }, 12775).soportes).toMatch(/al menos un soporte/);
  });

  it("planta sin plantar: piezas y precio en lugar del importe (RO PS 8.1.9 c)", () => {
    const porPlanta = { ...reintegro, causa: "PLANTA_SIN_PLANTAR", importe: "" };
    expect(Object.keys(validarReintegro(porPlanta, 0))).toEqual(["plantas", "precioPlanta"]);
    expect(validarReintegro({ ...porPlanta, plantas: "300", precioPlanta: "4.5" }, 0)).toEqual({});
  });

  it("suma lo pagado y enmascara la CLABE", () => {
    expect(totalPagado([{ estado: "PAGADA", importe: "12775.00" }, { estado: "EN_TRAMITE", importe: null }])).toBe(12775);
    expect(clabeCorta(CLABE)).toBe("•••• 7771");
  });
});
