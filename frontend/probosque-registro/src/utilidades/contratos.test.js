import { describe, expect, it } from "vitest";
import { ESTADO_CONTRATO, estadoContrato, numeroContrato, validarContrato } from "./contratos";

describe("estadoContrato", () => {
  it("pasa de por generar a generado y a validado", () => {
    expect(estadoContrato(undefined)).toBe(ESTADO_CONTRATO.POR_GENERAR);
    expect(estadoContrato({ generadoEl: "2026-12-01" })).toBe(ESTADO_CONTRATO.GENERADO);
    expect(estadoContrato({ generadoEl: "2026-12-01", validadoEl: "2026-12-02" })).toBe(ESTADO_CONTRATO.VALIDADO);
  });
});

describe("validarContrato", () => {
  it("acepta superficie y fundamento correctos", () => {
    expect(validarContrato({ superficie: "10", fundamento: "RO numeral 10.1" }, 12)).toEqual({});
  });

  it("pide superficie mayor que cero y fundamento legal", () => {
    const errores = validarContrato({ superficie: "", fundamento: "   " });
    expect(Object.keys(errores)).toEqual(["superficie", "fundamento"]);
    expect(validarContrato({ superficie: "0", fundamento: "x" }).superficie).toBeTruthy();
  });

  it("no deja aprobar más superficie de la solicitada", () => {
    expect(validarContrato({ superficie: "15", fundamento: "x" }, 12).superficie).toContain("12 ha");
    expect(validarContrato({ superficie: "15", fundamento: "x" }, null)).toEqual({});
  });
});

describe("numeroContrato", () => {
  it("se arma con el folio de proyecto", () => {
    expect(numeroContrato("PS-2026-P001")).toBe("CA-PS-2026-P001");
  });
});

// ---------- Vista del Comité ----------
import { beneficiariosDe, contratoParaEnviar, envioDeContrato, porConvocatoria } from "./contratos";

const historial = (...estados) => estados.map(([estado, fecha, extra]) => ({ estado, fecha, nota: "", ...extra }));
const aprobada = (id, extra = {}) => ({
  id, folio: `MFS-2026-000${id}`, resultado: "APROBADA", folioProyecto: `MFS-2026-P00${id}`,
  programa: "manejo-forestal", ejercicio: "2026", fecha: "2026-11-20", monto: 65000, ...extra,
});
const conDictamen = (id, extraHistorial = []) => ({
  id, estado: "JURIDICO_FAVORABLE", superficiePredio: "120",
  historial: historial(["RECIBIDA", "2026-10-01"], ["EN_DICTAMEN", "2026-10-05"], ["JURIDICO_FAVORABLE", "2026-10-20"], ...extraHistorial),
});

describe("beneficiariosDe", () => {
  const convocatorias = [{ id: 3, programa: "manejo-forestal", fechaApertura: "2026-02-02" }];
  const beneficiario = (id, folioProyecto) => ({
    ...conDictamen(id), estado: "BENEFICIARIO", convocatoriaId: 3, nombres: `Ejido ${id}`, delegacion: "Toluca",
    folioProyecto, montoAprobado: 65000, fechaAprobacionComite: "2026-11-20",
  });

  it("solo toma las solicitudes con estado BENEFICIARIO de la base, ordenadas por folio de proyecto", () => {
    const solicitudes = [beneficiario(2, "MFS-2026-P002"), conDictamen(5), beneficiario(1, "MFS-2026-P001")];
    const filas = beneficiariosDe(convocatorias, solicitudes);
    expect(filas.map((f) => f.folioProyecto)).toEqual(["MFS-2026-P001", "MFS-2026-P002"]);
    expect(filas[0]).toMatchObject({
      nombre: "Ejido 1", programa: "manejo-forestal", ejercicio: "2026", monto: 65000, delegacion: "Toluca",
      fechas: { ventanilla: "2026-10-05", dictamen: "2026-10-20", listado: "2026-11-20" },
      envio: null,
    });
  });

  it("encuentra el último envío del contrato en el historial", () => {
    const s = conDictamen(1, [
      ["JURIDICO_FAVORABLE", "2026-11-21", { evento: "CONTRATO_ENVIADO" }],
      ["JURIDICO_FAVORABLE", "2026-11-25", { evento: "CONTRATO_ENVIADO" }],
    ]);
    expect(envioDeContrato(s).fecha).toBe("2026-11-25");
  });
});

describe("porConvocatoria", () => {
  it("agrupa por convocatoria, la más reciente primero, y respeta el orden de cada grupo", () => {
    const convocatorias = [
      { id: 3, programa: "manejo-forestal", fechaApertura: "2026-02-02" },
      { id: 10, programa: "manejo-forestal", fechaApertura: "2026-12-08" },
      { id: 4, programa: "plantaciones", fechaApertura: "2026-02-02" },
    ];
    const filas = [
      { id: 1, convocatoriaId: 3 }, { id: 2, convocatoriaId: 4 }, { id: 3, convocatoriaId: 3 }, { id: 4, convocatoriaId: 10 },
    ];
    const grupos = porConvocatoria(filas, convocatorias);
    expect(grupos.map((g) => g.convocatoria.id)).toEqual([10, 3, 4]); // 3 y 4 abren igual: por programa
    expect(grupos[1].filas.map((f) => f.id)).toEqual([1, 3]);
  });
});

describe("contratoParaEnviar", () => {
  it("usa lo que capturó Jurídico o, si no hay, la superficie solicitada", () => {
    const r = aprobada(1);
    const s = conDictamen(1);
    expect(contratoParaEnviar(r, s, undefined, "2026-12-02")).toMatchObject({
      numero: "CA-MFS-2026-P001", superficie: 120, generadoEl: "2026-12-02",
    });
    expect(contratoParaEnviar(r, s, { superficie: 100, fundamento: "RO MFS" }, "2026-12-02")).toMatchObject({
      superficie: 100, fundamento: "RO MFS",
    });
  });
});

import { validarFormalizacion } from "./contratos";

describe("validarFormalizacion (HU-2.8-01)", () => {
  const contexto = { envio: "2026-12-01", hoy: "2026-12-04" };
  const archivo = { name: "contrato_firmado.pdf" };

  it("acepta firma entre el envío y hoy, con fecha límite posterior y PDF", () => {
    expect(validarFormalizacion({ firmadoEl: "2026-12-02", fechaLimite: "2027-06-30", contratoFirmado: archivo }, contexto)).toEqual({});
  });

  it("rechaza firma futura o anterior al envío", () => {
    expect(validarFormalizacion({ firmadoEl: "2026-12-05", fechaLimite: "2027-01-01", contratoFirmado: archivo }, contexto)).toHaveProperty("firmadoEl");
    expect(validarFormalizacion({ firmadoEl: "2026-11-30", fechaLimite: "2027-01-01", contratoFirmado: archivo }, contexto)).toHaveProperty("firmadoEl");
  });

  it("la fecha límite debe ser posterior a la firma", () => {
    expect(validarFormalizacion({ firmadoEl: "2026-12-02", fechaLimite: "2026-12-02", contratoFirmado: archivo }, contexto)).toHaveProperty("fechaLimite");
  });

  it("el PDF solo es opcional al corregir", () => {
    const datos = { firmadoEl: "2026-12-02", fechaLimite: "2027-06-30", contratoFirmado: null };
    expect(validarFormalizacion(datos, contexto)).toHaveProperty("contratoFirmado");
    expect(validarFormalizacion(datos, { ...contexto, yaTieneArchivo: true })).toEqual({});
  });
});

describe("firma fuera de plazo (RO 8.1.9.2 e)", () => {
  const contexto = { envio: "2026-12-01", hoy: "2026-12-20", yaTieneArchivo: true, limiteFirma: "2026-12-10" };
  it("pide la causa solo si se firmó después del límite", () => {
    const datos = { firmadoEl: "2026-12-15", fechaLimite: "2027-06-30" };
    expect(validarFormalizacion(datos, contexto).causaFirmaTardia).toMatch(/causa justificada/);
    expect(validarFormalizacion({ ...datos, causaFirmaTardia: "Asamblea pospuesta" }, contexto)).toEqual({});
    expect(validarFormalizacion({ ...datos, firmadoEl: "2026-12-09" }, contexto)).toEqual({});
  });
});

describe("firmaDeContrato (HU-2.8-01)", () => {
  it("encuentra la firma en línea en el historial", async () => {
    const { firmaDeContrato } = await import("./contratos");
    expect(firmaDeContrato({ historial: [{ evento: "CONTRATO_ENVIADO", fecha: "2026-12-01" }] })).toBeNull();
    expect(firmaDeContrato({ historial: [{ evento: "CONTRATO_FIRMADO_BENEFICIARIO", fecha: "2026-12-03" }] }).fecha).toBe("2026-12-03");
  });
});
