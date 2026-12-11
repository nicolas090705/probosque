import { describe, expect, it } from "vitest";
import { ROLES, ROLES_EXPEDIENTE } from "../datos/usuarios";
import { CARPETAS, carpetasDe, veExpedienteCompleto } from "./carpetas";

const claves = (rol) => carpetasDe(rol).map((c) => c.clave);

describe("carpetas del expediente por rol (RO RHF 9.4 y 10.1)", () => {
  it("son 13 carpetas con clave única y fundamento", () => {
    expect(CARPETAS).toHaveLength(13);
    expect(new Set(CARPETAS.map((c) => c.clave)).size).toBe(13);
    CARPETAS.forEach((c) => expect(c.fundamento).toBeTruthy());
  });

  it("la Secretaría Técnica (Instancia Ejecutora), su Coordinador y la Dirección General ven el expediente completo", () => {
    [ROLES.COMITE, ROLES.COORDINADOR, ROLES.DIRECCION].forEach((rol) => {
      expect(veExpedienteCompleto(rol)).toBe(true);
      expect(carpetasDe(rol)).toHaveLength(13);
    });
  });

  it("los roles operativos solo ven lo suyo", () => {
    expect(claves(ROLES.DELEGACION)).toContain("campo"); // la visita de campo es de la Delegación (HU-2.2-01)
    expect(claves(ROLES.VIVERO)).toEqual(["comite", "planta", "historial"]);
    expect(claves(ROLES.FINANZAS)).toEqual(["comite", "contrato", "bancarios", "pagos", "reintegros", "historial"]);
    expect(claves(ROLES.TECNICO)).toContain("tecnico");
    expect(claves(ROLES.JURIDICO)).not.toContain("tecnico"); // el dictamen técnico es del Área Técnica
    expect(claves(ROLES.DELEGACION)).not.toContain("bancarios"); // datos personales: solo quien paga
    [ROLES.DELEGACION, ROLES.TECNICO, ROLES.JURIDICO, ROLES.VIVERO, ROLES.SERVICIOS, ROLES.FINANZAS]
      .forEach((rol) => expect(veExpedienteCompleto(rol)).toBe(false));
  });

  it("todo rol con acceso al expediente tiene al menos el historial; la persona beneficiaria no tiene carpetas", () => {
    ROLES_EXPEDIENTE.forEach((rol) => expect(claves(rol)).toContain("historial"));
    expect(carpetasDe(ROLES.SOLICITANTE)).toEqual([]);
  });

});
