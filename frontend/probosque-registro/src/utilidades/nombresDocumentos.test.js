import { describe, expect, it } from "vitest";
import { etiquetaCorta, nombreDocumento } from "./nombresDocumentos";

describe("nombre de los documentos (requisito + folio)", () => {
  it("quita la numeración y la aclaración del requisito", () => {
    expect(etiquetaCorta("1. Identificación oficial vigente con fotografía (si no trae domicilio, agrega...)"))
      .toBe("Identificación oficial vigente con fotografía");
    expect(etiquetaCorta("10 a) Autorización de funcionamiento del centro de almacenamiento (SEMARNAT)"))
      .toBe("Autorización de funcionamiento del centro de almacenamiento");
    expect(etiquetaCorta("10 d) / 12. Croquis de localización con coordenadas UTM de la industria"))
      .toBe("Croquis de localización con coordenadas UTM de la industria");
    expect(etiquetaCorta("x ".repeat(60)).length).toBeLessThanOrEqual(70);
  });

  it("arma el nombre con el folio y conserva la extensión", () => {
    expect(nombreDocumento({ programa: "manejo-forestal", tipo: "curp", folio: "PEG-2026-0001", original: "scan.PDF" }))
      .toBe("Clave Única de Registro de Población PEG-2026-0001.pdf");
    expect(nombreDocumento({ programa: "manejo-forestal", tipo: "curp", folio: "PEG-2026-0001", original: "b.jpg", numero: 2 }))
      .toBe("Clave Única de Registro de Población PEG-2026-0001 (2).jpg");
    // Un tipo que no está en el formulario conserva su id
    expect(nombreDocumento({ programa: "otro", tipo: "anexo", folio: "X-1", original: "a.pdf" })).toBe("anexo X-1.pdf");
  });
});
