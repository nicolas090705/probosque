import { describe, expect, it } from "vitest";
import { ROLES, puedeVerExpediente } from "../datos/usuarios";
import { expedientesVisibles } from "./expedientes";

const solicitudes = [
  { id: 1, folio: "RHF-2026-0001", programa: "restauracion", estado: "RECIBIDA", delegacion: "Amecameca",
    nombres: "José", apellidos: "Pérez", municipio: "Amecameca", registradaEl: "2026-11-01" },
  { id: 2, folio: "RHF-2026-0002", programa: "restauracion", estado: "BENEFICIARIO", delegacion: "Toluca",
    nombres: "Ana", apellidos: "López", municipio: "Zinacantepec", registradaEl: "2026-11-05", folioProyecto: "RHF-P-07" },
  { id: 3, folio: "PS-2026-0003", programa: "plantaciones", estado: "RECIBIDA", delegacion: "Amecameca",
    nombres: "Luis", apellidos: "Ruiz", municipio: "Ozumba", registradaEl: "2026-11-03" },
];

describe("quién abre el expediente", () => {
  it("todos los roles que agregan documentos o autorizan, menos la persona beneficiaria", () => {
    for (const rol of [ROLES.DELEGACION, ROLES.TECNICO, ROLES.JURIDICO, ROLES.COMITE, ROLES.COORDINADOR,
      ROLES.DIRECCION, ROLES.VIVERO, ROLES.SERVICIOS, ROLES.FINANZAS]) {
      expect(puedeVerExpediente({ rol })).toBe(true);
    }
    expect(puedeVerExpediente({ rol: ROLES.SOLICITANTE })).toBe(false);
    expect(puedeVerExpediente(null)).toBe(false);
  });
});

describe("pantalla Expedientes", () => {
  it("la Delegación solo ve su delegación; los demás, todo", () => {
    expect(expedientesVisibles(solicitudes, { rol: ROLES.DELEGACION, delegacion: "Amecameca" }).map((s) => s.id)).toEqual([3, 1]);
    expect(expedientesVisibles(solicitudes, { rol: ROLES.DELEGACION, delegacion: "Toluca" }).map((s) => s.id)).toEqual([2]);
    expect(expedientesVisibles(solicitudes, { rol: ROLES.TECNICO })).toHaveLength(3);
  });
  it("busca por folio, folio de proyecto o nombre sin importar acentos, y filtra por programa y estado", () => {
    const tecnico = { rol: ROLES.TECNICO };
    expect(expedientesVisibles(solicitudes, tecnico, { texto: "jose perez" }).map((s) => s.id)).toEqual([1]);
    expect(expedientesVisibles(solicitudes, tecnico, { texto: "rhf-p-07" }).map((s) => s.id)).toEqual([2]);
    expect(expedientesVisibles(solicitudes, tecnico, { programa: "plantaciones" }).map((s) => s.id)).toEqual([3]);
    expect(expedientesVisibles(solicitudes, tecnico, { estado: "BENEFICIARIO" }).map((s) => s.id)).toEqual([2]);
  });
});
