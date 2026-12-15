import { describe, expect, it } from "vitest";
import {
  densidad, plantaDisponible, resultadoVerificacion, segundaMinistracion, ultimoDiaHabilDeSeptiembre,
  validarDesglose, validarVerificacion,
} from "./plantaciones";

describe("validarDesglose (RO PS 7.2)", () => {
  it("acepta un desglose que no pasa de la superficie solicitada", () => {
    expect(validarDesglose({ concepto: "plantacion", superficie: "5", plantacionMaderable: "3", plantacionAgave: "2" })).toBe("");
    expect(validarDesglose({ concepto: "plantacion", superficie: "5" })).toBe("");
  });

  it("rechaza tipos de plantación que suman más que la superficie", () => {
    const error = validarDesglose({ concepto: "plantacion", superficie: "2", plantacionMaderable: "2", sistemasAgroforestales: "1" });
    expect(error).toContain("suman 3 ha");
  });

  it("revisa los años del mantenimiento y no aplica al navideño", () => {
    expect(validarDesglose({ concepto: "mantenimiento", superficie: "1", mantenimientoComercial2023: "1.5" })).toContain("por año");
    expect(validarDesglose({ concepto: "navideno", superficie: "1", plantacionMaderable: "9" })).toBe("");
  });
});

describe("plantaDisponible (HU-3.3-01)", () => {
  const solicitud = { planta: { minimo: 2200, maximo: 2200, detalle: [] } };

  it("descuenta todos los vales: la planta de uno vencido se pierde (RO PS 8.1.7)", () => {
    const vales = [{ estado: "ENTREGADO", cantidad: 1000 }, { estado: "VENCIDO", cantidad: 700 }, { estado: "VIGENTE", cantidad: 200 }];
    expect(plantaDisponible(solicitud, vales)).toMatchObject({ amparadas: 1900, disponibles: 300 });
  });

  it("es null cuando la solicitud no trae el cálculo de planta", () => {
    expect(plantaDisponible({ planta: null }, [])).toBeNull();
  });

  it("escribe la densidad por hectárea", () => {
    expect(densidad([1100, 1100])).toBe("1,100 por ha");
    expect(densidad([2000, 2500])).toBe("2,000 a 2,500 por ha");
    expect(densidad([0, 1250])).toBe("hasta 1,250 por ha");
  });
});

describe("verificación final en campo (RO PS 7.2, criterios generales 9 y 10)", () => {
  it("cumple con 70% o más y la planta distribuida", () => {
    expect(resultadoVerificacion(70, true).cumple).toBe(true);
    expect(resultadoVerificacion(69.9, true).cumple).toBe(false);
    expect(resultadoVerificacion(100, false).motivo).toContain("concentró");
  });

  it("pide porcentaje, distribución y visita de campo", () => {
    const errores = validarVerificacion({ modalidad: "GABINETE", resultado: "CUMPLE", porcentajeEjecutado: "", plantaDistribuida: "" });
    expect(Object.keys(errores).sort()).toEqual(["modalidad", "plantaDistribuida", "porcentajeEjecutado"]);
    expect(validarVerificacion({ modalidad: "CAMPO", resultado: "CUMPLE", porcentajeEjecutado: "120", plantaDistribuida: "true" }).porcentajeEjecutado).toContain("0 a 100");
  });

  it("no deja marcar cumple con menos de 70% ni con la planta concentrada", () => {
    const base = { modalidad: "CAMPO", resultado: "CUMPLE", porcentajeEjecutado: "85", plantaDistribuida: "true", observaciones: "Sequía" };
    expect(validarVerificacion(base)).toEqual({});
    expect(validarVerificacion({ ...base, observaciones: " " }).observaciones).toContain("justificación");
    expect(validarVerificacion({ ...base, observaciones: "", porcentajeEjecutado: "100" })).toEqual({});
    expect(validarVerificacion({ ...base, porcentajeEjecutado: "60" }).resultado).toContain("reintegro");
    expect(validarVerificacion({ ...base, plantaDistribuida: "false" }).resultado).toContain("concentró");
    expect(validarVerificacion({ ...base, resultado: "NO_CUMPLE", porcentajeEjecutado: "60" })).toEqual({});
  });
});

describe("segundaMinistracion (RO PS 7.2)", () => {
  it("al 100% paga el 30% completo", () => {
    expect(segundaMinistracion(20000, 100)).toEqual({ apoyoFinal: 20000, segunda: 6000 });
  });

  it("entre 70 y 99% paga la parte proporcional", () => {
    expect(segundaMinistracion(20000, 85)).toEqual({ apoyoFinal: 17000, segunda: 3000 });
    expect(segundaMinistracion(20000, 70)).toEqual({ apoyoFinal: 14000, segunda: 0 });
  });

  it("con menos de 70% no hay segunda ministración", () => {
    expect(segundaMinistracion(20000, 69)).toBeNull();
    expect(segundaMinistracion(20000, "")).toBeNull();
  });
});

describe("ultimoDiaHabilDeSeptiembre (RO PS 7.2, criterio general 5)", () => {
  it("es el 30 de septiembre si cae entre semana", () => {
    expect(ultimoDiaHabilDeSeptiembre("2026-03-10")).toBe("2026-09-30"); // miércoles
  });

  it("se recorre al viernes si el 30 cae en fin de semana", () => {
    expect(ultimoDiaHabilDeSeptiembre("2028-02-01")).toBe("2028-09-29"); // el 30 es sábado
  });

  it("después de septiembre es el del año siguiente", () => {
    expect(ultimoDiaHabilDeSeptiembre("2026-12-08")).toBe("2027-09-30");
  });
});
