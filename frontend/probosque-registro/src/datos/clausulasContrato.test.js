import { describe, expect, it } from "vitest";
import { PROGRAMAS } from "./catalogos";
import { CLAUSULAS, clausulasDe, fundamentoDePrograma } from "./clausulasContrato";
import { contratoDe } from "../utilidades/documentos";
import { fundamentoPorOmision } from "../utilidades/contratos";

const ctx = { beneficiario: "Ejido San Pedro", predio: '"Las Trancas"', superficie: 10, monto: 10000, ejercicio: 2026 };
const texto = (programa, cambios = {}) => clausulasDe(programa, { ...ctx, ...cambios }).join(" ");

describe("cláusulas del contrato por programa", () => {
  it("hay cláusulas para los 6 programas del catálogo", () => {
    for (const { id } of PROGRAMAS) expect(CLAUSULAS[id], id).toBeTruthy();
  });

  it("cada programa arma ocho cláusulas numeradas que citan las RO", () => {
    for (const { id } of PROGRAMAS) {
      const clausulas = clausulasDe(id, ctx);
      expect(clausulas).toHaveLength(8);
      expect(clausulas[0]).toMatch(/^PRIMERA\. Objeto\./);
      expect(clausulas[7]).toMatch(/^OCTAVA\. Firma y vigencia\./);
      expect(clausulas.join(" ")).toContain("RO 8.1.7");
      expect(clausulas.join(" ")).toContain("RO 8.2");
    }
  });

  it("calcula las ministraciones 70/30 con el monto aprobado", () => {
    expect(texto("plantaciones")).toContain("70% ($7,000.00)");
    expect(texto("plantaciones")).toContain("30% ($3,000.00)");
  });

  it("Guardabosques: hasta cuatro ministraciones, reportes mensuales y CASPEG", () => {
    const peg = texto("guardabosques", { monto: 25550 });
    expect(peg).toContain("hasta en cuatro ministraciones");
    expect(peg).toContain("reporte mensual");
    expect(peg).toContain("CASPEG");
    expect(CLAUSULAS.guardabosques.firmas).toContain("Núcleo agrario (firma y sello)");
  });

  it("Capturando Carbono: pago único hasta 5 ha y 70/30 arriba de 5 ha", () => {
    expect(texto("capturando-carbono", { superficie: 5 })).toContain("pago único del 100%");
    expect(texto("capturando-carbono", { superficie: 8 })).toContain("70% ($7,000.00)");
    expect(texto("Procarbono", { superficie: 5 })).toContain("pago único"); // clave antigua
  });

  it("Servicios Ambientales: el reintegro va al Fideicomiso y lo acuerda el Comité Técnico", () => {
    expect(texto("servicios-ambientales")).toContain("Fideicomiso");
    expect(fundamentoDePrograma("servicios-ambientales", 2026)).toContain("Comité Técnico del FIPASAHEM");
  });

  it("sin recurso económico, Plantaciones aclara que el apoyo es en especie", () => {
    expect(texto("plantaciones", { monto: 0 })).toContain("apoyo es en especie");
  });
});

describe("contrato y fundamento legal", () => {
  const solicitud = { folio: "RHF-2026-0002", respuestas: { razonSocial: "Ejido San Pedro", Nombre_predio: "Las Trancas" } };
  const resultado = { folioProyecto: "RHF-2026-P001", monto: 10000, ejercicio: 2026 };
  const contrato = { numero: "CA-RHF-2026-P001", superficie: 10, fundamento: "RO", generadoEl: "2026-12-02" };
  const clausulas = (programa) =>
    contratoDe({ solicitud, convocatoria: { programa }, resultado, contrato }).secciones.find((s) => s.titulo === "Cláusulas").parrafos;

  it("Restauración usa sus ocho cláusulas con los numerales de sus RO y su firma", () => {
    const documento = contratoDe({ solicitud, convocatoria: { programa: "restauracion" }, resultado, contrato });
    expect(clausulas("restauracion")).toHaveLength(8);
    expect(clausulas("restauracion").join(" ")).toContain("menos del 70% de la superficie");
    expect(documento.firmas).toContain("PROBOSQUE · Dirección de Restauración y Fomento Forestal");
    expect(fundamentoPorOmision("restauracion", 2026)).toContain("8.1.7");
  });

  it("Plantaciones usa sus ocho cláusulas con los numerales de sus RO", () => {
    expect(clausulas("plantaciones")).toHaveLength(8);
    expect(clausulas("plantaciones").join(" ")).toContain("último día hábil de septiembre");
    expect(clausulas("plantaciones").join(" ")).toContain("menos del 70% de la superficie");
    expect(fundamentoPorOmision("plantaciones", 2026)).toContain("Plantaciones Sustentables");
  });

  it("los demás programas conservan las cláusulas generales del equipo", () => {
    expect(clausulas("guardabosques")[0]).toMatch(/^PRIMERA\. Objeto/);
    expect(clausulas("guardabosques").join(" ")).toContain("QUINTA. Vigencia");
    expect(fundamentoPorOmision("guardabosques", 2026)).toContain("Convocatoria vigente");
  });
});
