import { describe, expect, it } from "vitest";
import { convocatoriasParaInicio } from "./reglas";

const c = (id, programa, fechaApertura, fechaClausura) => ({ id, programa, fechaApertura, fechaClausura });

describe("convocatoriasParaInicio", () => {
  const ids = (lista) => convocatoriasParaInicio(lista, "2026-12-15").map((x) => x.id);

  it("con una abierta ya no muestra las cerradas del mismo programa", () => {
    expect(ids([c(1, "plantaciones", "2026-01-01", "2026-06-30"), c(2, "plantaciones", "2026-12-01", "2026-12-30")])).toEqual([2]);
  });

  it("si hubiera dos abiertas, sale la que no tiene listado aprobado", () => {
    const dos = [c(1, "restauracion", "2026-01-01", "2026-12-30"), c(2, "restauracion", "2026-12-01", "2026-12-31")];
    expect(convocatoriasParaInicio(dos, "2026-12-15", (x) => x.id === 2).map((x) => x.id)).toEqual([1]);
  });

  it("sin abiertas muestra solo la última que cerró de cada programa", () => {
    expect(ids([
      c(1, "plantaciones", "2026-01-01", "2026-06-30"), c(2, "plantaciones", "2026-07-01", "2026-11-30"),
      c(3, "restauracion", "2026-01-01", "2026-05-30"),
    ])).toEqual([2, 3]);
  });
});
