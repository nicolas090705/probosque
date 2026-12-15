import { describe, expect, it } from "vitest";
import { esArchivoGeografico } from "./nombresDocumentos";

describe("vista previa del polígono en el cotejo", () => {
  it("reconoce el archivo del polígono por su requisito o su extensión", () => {
    expect(esArchivoGeografico({ tipo: "validacionSig", nombre: "Validación SIG RHF-2026-0001.kml" })).toBe(true);
    expect(esArchivoGeografico({ tipo: "otro", nombre: "predio.geojson" })).toBe(true);
    expect(esArchivoGeografico({ tipo: "otro", nombre: "Shapefile.zip" })).toBe(true);
  });

  it("los PDF siguen con su vista previa normal", () => {
    expect(esArchivoGeografico({ tipo: "curp", nombre: "CURP RHF-2026-0001.pdf" })).toBe(false);
  });
});
