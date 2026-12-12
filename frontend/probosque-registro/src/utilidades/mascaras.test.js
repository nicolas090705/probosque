import { describe, expect, it } from "vitest";
import { aplicarMascara, errorDeMascara, mascaraDe } from "./mascaras";

describe("máscaras de captura", () => {
  it("el teléfono solo guarda 10 dígitos", () => {
    expect(aplicarMascara("telefono", "55-12a34 5678 99")).toBe("5512345678");
    expect(errorDeMascara("telefono", "55123")).toMatch(/10 dígitos/);
    expect(errorDeMascara("telefono", "5512345678")).toBe("");
  });

  it("los nombres no aceptan números", () => {
    expect(aplicarMascara("nombre", "José1 María  Núñez")).toBe("José María Núñez");
  });

  it("las claves van en mayúsculas", () => {
    expect(aplicarMascara("clave", "rhf 2026")).toBe("RHF2026");
    expect(aplicarMascara("folios", "rhf-2024-1, mfs#2")).toBe("RHF-2024-1, MFS2");
  });

  it("el correo se valida", () => {
    expect(aplicarMascara("correo", " Ana@Correo.MX ")).toBe("ana@correo.mx");
    expect(errorDeMascara("correo", "ana@correo")).not.toBe("");
  });

  it("la máscara sale del tipo si el campo no la dice", () => {
    expect(mascaraDe({ tipo: "tel" })).toBe("telefono");
    expect(mascaraDe({ tipo: "text", mascara: "nombre" })).toBe("nombre");
    expect(mascaraDe({ tipo: "text" })).toBeUndefined();
  });
});
