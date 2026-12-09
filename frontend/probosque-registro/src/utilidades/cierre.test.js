import { describe, expect, it } from "vitest";
import {
  calculoRhf, compromisosDe, etapaDeCierre, padronCsv, resultadoDe, resultadoTextoRhf, validarCertificado, validarVerificacion,
} from "./cierre";

const HOY = "2026-12-07";

describe("HU-5.2-01 · verificación técnica final", () => {
  it("los compromisos son las obligaciones del contrato del programa, sin revisar", () => {
    const comunes = compromisosDe("guardabosques");
    expect(comunes.length).toBe(5);
    expect(comunes.every((c) => c.cumplido === null)).toBe(true);
    expect(compromisosDe("manejo-forestal").length).toBeGreaterThan(comunes.length); // MFS lleva sus entregables
  });

  it("el resultado sale de los compromisos", () => {
    expect(resultadoDe([{ cumplido: true }, { cumplido: null }])).toBe("");
    expect(resultadoDe([{ cumplido: true }, { cumplido: true }])).toBe("CUMPLE");
    expect(resultadoDe([{ cumplido: true }, { cumplido: false }])).toBe("NO_CUMPLE");
  });

  it("pide todo lo necesario para firmar", () => {
    const base = { fecha: "2026-12-01", compromisos: [{ texto: "a", cumplido: true }], firmante: "Ana", cargo: "Jefa" };
    expect(validarVerificacion(base, { hoy: HOY })).toEqual({});
    expect(validarVerificacion({ ...base, fecha: "2026-12-31" }, { hoy: HOY }).fecha).toMatch(/posterior/);
    expect(validarVerificacion({ ...base, compromisos: [{ texto: "a", cumplido: null }] }, { hoy: HOY }).compromisos).toBeTruthy();
    expect(validarVerificacion({ ...base, compromisos: [{ texto: "a", cumplido: false }] }, { hoy: HOY }).observaciones).toBeTruthy();
    expect(validarVerificacion({ ...base, firmante: " " }, { hoy: HOY }).firmante).toBeTruthy();
    expect(validarVerificacion({ ...base, acta: { name: "foto.jpg" } }, { hoy: HOY }).acta).toMatch(/PDF/);
  });
});

describe("HU-5.2-01 · Restauración: superficie trabajada y ajuste (RO RHF 7.2 y 10.1 u)", () => {
  // $20,000 en 6 ha; la primera ministración (70%) fue de $14,000
  const guia = { superficieAsignada: 6, montoAprobado: 20000, primeraMinistracion: 14000 };
  const todos = [{ texto: "a", cumplido: true }, { texto: "b", cumplido: true }];

  it("con 100% se paga completa la segunda", () => {
    const c = calculoRhf({ superficieTrabajada: "6", compromisos: todos }, guia);
    expect(c).toMatchObject({ porcentaje: 100, montoFinal: 20000, segunda: 6000, resultado: "CUMPLE" });
    expect(resultadoTextoRhf(c)).toBe("Cumple sus compromisos");
  });

  it("con 70% o más se paga la parte proporcional", () => {
    const c = calculoRhf({ superficieTrabajada: "5.1", compromisos: todos }, guia);
    expect(c).toMatchObject({ porcentaje: 85, montoFinal: 17000, segunda: 3000, resultado: "CUMPLE" });
    expect(resultadoTextoRhf(c)).toBe("Cumple con ajuste (85% de la superficie)");
    // Con 70% exacto el apoyo termina con la primera ministración
    expect(calculoRhf({ superficieTrabajada: "4.2", compromisos: todos }, guia)).toMatchObject({ montoFinal: 14000, segunda: 0 });
  });

  it("con menos de 70% o un compromiso sin cumplir no hay ajuste: no cumple", () => {
    const poca = calculoRhf({ superficieTrabajada: "4", compromisos: todos }, guia);
    expect(poca).toMatchObject({ porcentaje: 66.67, alcanza: false, montoFinal: null, segunda: 0, resultado: "NO_CUMPLE" });
    expect(resultadoTextoRhf(poca)).toBe("No cumple (66.67% de la superficie): procede reintegro");
    const falta = calculoRhf({ superficieTrabajada: "6", compromisos: [{ texto: "a", cumplido: false }] }, guia);
    expect(falta.resultado).toBe("NO_CUMPLE");
    expect(calculoRhf({ superficieTrabajada: "6", compromisos: [{ texto: "a", cumplido: null }] }, guia).resultado).toBe("");
  });

  it("pide la superficie trabajada sin pasar de la asignada", () => {
    expect(calculoRhf({ superficieTrabajada: "", compromisos: todos }, guia)).toBeNull();
    expect(calculoRhf({ superficieTrabajada: "6.5", compromisos: todos }, guia)).toBeNull();
    const base = { fecha: "2026-12-01", compromisos: todos, firmante: "Ana", cargo: "Jefa" };
    const contexto = { hoy: HOY, superficieAsignada: 6 };
    expect(validarVerificacion({ ...base, superficieTrabajada: "" }, contexto).superficieTrabajada).toBeTruthy();
    expect(validarVerificacion({ ...base, superficieTrabajada: "6.5" }, contexto).superficieTrabajada).toMatch(/asignada/);
    expect(validarVerificacion({ ...base, superficieTrabajada: "5.1", resultado: "CUMPLE" }, contexto)).toEqual({});
    // Con poca superficie el resultado es "no cumple" aunque los compromisos estén cumplidos: pide observaciones
    expect(validarVerificacion({ ...base, superficieTrabajada: "4", resultado: "NO_CUMPLE" }, contexto).observaciones).toBeTruthy();
  });
});

describe("HU-5.1-01 · etapa del cierre", () => {
  it("sigue el orden verificación → cierre", () => {
    expect(etapaDeCierre({})).toBe("SIN_VERIFICAR");
    expect(etapaDeCierre({ verificacion: { resultado: "NO_CUMPLE" } })).toBe("NO_CUMPLE");
    expect(etapaDeCierre({ verificacion: { resultado: "CUMPLE" } })).toBe("POR_CERRAR");
    expect(etapaDeCierre({ cierre: { resultado: "CONCLUIDO" } })).toBe("CONCLUIDO");
    expect(etapaDeCierre({ cierre: { resultado: "NO_CONCLUIDO" } })).toBe("NO_CONCLUIDO");
  });
});

describe("HU-5.3-01 · archivo del Padrón Único", () => {
  it("arma el CSV con encabezados y escapa comas y comillas", () => {
    const csv = padronCsv([{ folio_proyecto: "MFS-2026-P001", nombre: 'Ejido "El Oyamel", S.C.', monto_aprobado: "625000.00" }]);
    const [encabezado, renglon] = csv.replace("﻿", "").split("\r\n");
    expect(encabezado.startsWith("Folio de proyecto,Folio de solicitud")).toBe(true);
    expect(renglon).toContain('"Ejido ""El Oyamel"", S.C."');
    expect(renglon.startsWith("MFS-2026-P001,")).toBe(true);
  });
});

describe("HU-5.5-01 · formalización del certificado", () => {
  const base = { firmantes: "Director General", firmadoEl: "2026-12-05", archivoFirmado: { name: "cert.pdf" } };
  it("pide firmantes, fecha válida y el PDF firmado", () => {
    expect(validarCertificado(base, { generadoEl: "2026-12-01", hoy: HOY })).toEqual({});
    expect(validarCertificado({ ...base, firmantes: "\n " }, { hoy: HOY }).firmantes).toBeTruthy();
    expect(validarCertificado({ ...base, firmadoEl: "2026-11-30" }, { generadoEl: "2026-12-01", hoy: HOY }).firmadoEl).toMatch(/anterior/);
    expect(validarCertificado({ ...base, archivoFirmado: undefined }, { hoy: HOY }).archivoFirmado).toBeTruthy();
    expect(validarCertificado({ ...base, archivoFirmado: undefined }, { hoy: HOY, yaTieneArchivo: true })).toEqual({});
  });
});
