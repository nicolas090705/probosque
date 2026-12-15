import { describe, expect, it } from "vitest";
import { diagnosticoTecnicoDe, seccionesDeTablas } from "./documentos";
import { avisoPtrfi, documentoPtrfi, planta, validarDiagnostico } from "./restauracion";

// Misma forma que GET /api/diagnosticos/guia/
const guia = {
  conceptos: [
    { concepto: "BOSQUES_AGUA", nombre: "Bosques de agua", pedidas: 4, lleva_planta: true },
    { concepto: "PRESERVACION", nombre: "Preservación", pedidas: 2, lleva_planta: false },
  ],
  listas: [{ clave: "SELECCION", titulo: "Selección", criterios: [{ numero: "b", texto: "Sin cambio de uso" }] }],
  plantas_por_hectarea: [
    { cobertura_hasta: "30", minimo: { TEMPLADA: 600, CALIDA: 500 }, maximo: 800 },
    { cobertura_hasta: "49", minimo: { TEMPLADA: 250, CALIDA: 200 }, maximo: 400 },
  ],
  sobrevivencia_minima: { TEMPLADA: "70", CALIDA: "40" },
};
const datos = {
  fechaVisita: "2026-11-20", tecnico: "Ing. Ruiz", zonaClimatica: "TEMPLADA", tipoVegetacion: "Pino",
  coberturaArborea: "25", sobrevivencia: "80", observaciones: "",
};
const base = { datos, superficies: { BOSQUES_AGUA: 4, PRESERVACION: 2 }, respuestas: { SELECCION: { b: true } }, guia,
  hoy: "2026-12-01", registradaEl: "2026-11-02", conPoligono: true, conFotos: true };

describe("planta por hectárea (RO RHF 10.1 s)", () => {
  it("usa el rango de la cobertura y solo los conceptos con planta", () => {
    expect(planta(guia, datos, base.superficies)).toEqual({ porHa: [600, 800], hectareas: 4, minimo: 2400, maximo: 3200 });
  });
  it("con 40% de cobertura en zona cálida baja la densidad", () => {
    expect(planta(guia, { coberturaArborea: 40, zonaClimatica: "CALIDA" }, base.superficies).porHa).toEqual([200, 400]);
  });
  it("con más de 49% no hay planta (no es elegible)", () => {
    expect(planta(guia, { coberturaArborea: 60, zonaClimatica: "TEMPLADA" }, base.superficies)).toBeNull();
  });
});

describe("Diagnóstico Técnico (HU-2.2-01)", () => {
  it("completo no tiene errores", () => {
    expect(validarDiagnostico(base)).toEqual({});
  });
  it("no deja pasar más hectáreas de las que pidió", () => {
    const errores = validarDiagnostico({ ...base, superficies: { BOSQUES_AGUA: 5, PRESERVACION: 2 } });
    expect(errores["ha-BOSQUES_AGUA"]).toMatch(/4 ha/);
  });
  it("Preservación pide sobrevivencia; sin polígono ni fotos no se guarda", () => {
    const errores = validarDiagnostico({ ...base, datos: { ...datos, sobrevivencia: "" }, conPoligono: false, conFotos: false });
    expect(Object.keys(errores).sort()).toEqual(["fotos", "poligono", "sobrevivencia"]);
  });
  it("el mantenimiento de Plantaciones también pide sobrevivencia (RO PS 7.2 II)", () => {
    const ps = { ...base, guia: { ...guia, conceptos: [{ concepto: "mantenimiento", pedidas: 2 }] }, superficies: { mantenimiento: 2 } };
    expect(validarDiagnostico({ ...ps, datos: { ...datos, sobrevivencia: "" } }).sobrevivencia).toMatch(/Mantenimiento/);
    expect(validarDiagnostico({ ...ps, datos: { ...datos, sobrevivencia: "120" } }).sobrevivencia).toMatch(/0 y 100/);
    expect(validarDiagnostico({ ...ps, datos: { ...datos, sobrevivencia: "70" } }).sobrevivencia).toBeUndefined();
  });
  it("todos los criterios de campo deben contestarse", () => {
    expect(validarDiagnostico({ ...base, respuestas: {} }).respuestas).toMatch(/faltan 1/);
  });
  it("la visita no puede ser futura ni anterior al registro", () => {
    expect(validarDiagnostico({ ...base, datos: { ...datos, fechaVisita: "2026-12-05" } }).fechaVisita).toMatch(/posterior/);
    expect(validarDiagnostico({ ...base, datos: { ...datos, fechaVisita: "2026-10-01" } }).fechaVisita).toMatch(/anterior/);
  });
});

describe("documentos PDF de Restauración", () => {
  const solicitud = { folio: "RHF-2026-0008", registradaEl: "2026-11-02", respuestas: { nombres: "Ana" }, documentos: [] };
  const convocatoria = { programa: "restauracion" };

  it("las listas se imprimen con su respuesta", () => {
    expect(seccionesDeTablas(guia.listas, { SELECCION: { b: false } })[0].lista).toEqual(["b) Sin cambio de uso: No"]);
  });
  it("el Diagnóstico Técnico lleva superficies, planta y motivos", () => {
    const doc = diagnosticoTecnicoDe({
      solicitud, convocatoria, guia,
      diagnostico: {
        fecha_visita: "2026-11-20", registrado_el: "2026-11-21", tecnico: "Ing. Ruiz", zona_climatica: "TEMPLADA",
        tipo_vegetacion: "Pino", cobertura_arborea: "25", sobrevivencia: null, superficie_poligono: "6",
        superficies: [{ concepto: "BOSQUES_AGUA", nombre: "Bosques de agua", hectareas: "4" }], superficie_verificada: "4",
        plantas: { minimo_por_ha: 600, maximo_por_ha: 800, hectareas: "4", minimo: 2400, maximo: 3200 },
        respuestas: { SELECCION: { b: true } }, resultado: "NO_FACTIBLE", motivos: ["Cobertura mayor a 49%"], evidencias: [{}],
      },
    });
    const texto = JSON.stringify(doc);
    expect(doc.archivo).toBe("Diagnostico_tecnico_RHF-2026-0008.pdf");
    expect(texto).toContain("NO FACTIBLE");
    expect(texto).toContain("Cobertura mayor a 49%");
    expect(texto).toContain("2,400 a 3,200");
  });
});


describe("RO RHF 8.1.1.2 · PTRFI actualizado", () => {
  const ptrfi = { solicitadas: 6, asignadas: 5, fechaLimite: "2026-12-15", entregado: false };

  it("avisa el plazo y, vencido, la posible baja", () => {
    expect(avisoPtrfi(null, "2026-12-09")).toBe("");
    expect(avisoPtrfi(ptrfi, "2026-12-09")).toMatch(/asignaron 5 ha .* pidieron 6 ha: ajusta el PTRFI/);
    expect(avisoPtrfi(ptrfi, "2026-12-16")).toMatch(/8\.1\.9 b num\. 4/);
    expect(avisoPtrfi({ ...ptrfi, entregado: true }, "2026-12-16")).toMatch(/ya se entregó/);
  });

  it("toma el último PTRFI que subió la persona", () => {
    const solicitud = { documentos: [
      { tipo: "ptrfiActualizado", nombre: "v1.pdf" }, { tipo: "curp", nombre: "curp.pdf" }, { tipo: "ptrfiActualizado", nombre: "v2.pdf" },
    ] };
    expect(documentoPtrfi(solicitud).nombre).toBe("v2.pdf");
    expect(documentoPtrfi({ documentos: [] })).toBeNull();
  });
});
