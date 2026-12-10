import { describe, expect, it } from "vitest";
import { geojsonDe, insertarPunto, puntosDe } from "./poligonoMapa";

const cuadro = { type: "MultiPolygon", coordinates: [[[[-98.74, 19.11], [-98.73, 19.11], [-98.73, 19.12], [-98.74, 19.12], [-98.74, 19.11]]]] };

describe("trazo de la poligonal en el mapa (HU-2.2-01)", () => {
  it("toma los puntos del polígono del solicitante sin repetir el cierre", () => {
    expect(puntosDe(cuadro)).toEqual([[19.11, -98.74], [19.11, -98.73], [19.12, -98.73], [19.12, -98.74]]);
    expect(puntosDe(null)).toEqual([]);
  });
  it("un punto nuevo entra en el lado más cercano, no al final", () => {
    const puntos = puntosDe(cuadro);
    // Cerca del lado de abajo (entre el punto 0 y el 1)
    expect(insertarPunto(puntos, [19.105, -98.735])[1]).toEqual([19.105, -98.735]);
  });
  it("con menos de 3 puntos no hay polígono; con 3 se cierra el anillo en GeoJSON", () => {
    expect(geojsonDe([[19.1, -98.7], [19.1, -98.6]])).toBeNull();
    const anillo = geojsonDe([[19.1, -98.7], [19.1, -98.6], [19.2, -98.6]]).features[0].geometry.coordinates[0];
    expect(anillo).toEqual([[-98.7, 19.1], [-98.6, 19.1], [-98.6, 19.2], [-98.7, 19.1]]);
  });
});
