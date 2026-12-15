import { describe, expect, it } from "vitest";
import { asignarPresupuesto, folioProyecto, ordenCronologico, ordenPrioridad, quorumDe, RESULTADO, votacionDe } from "./listados";

describe("asignarPresupuesto", () => {
  it("aprueba en orden y va restando del techo presupuestal", () => {
    const { filas, comprometido, disponible } = asignarPresupuesto(
      [{ id: 1, monto: 40000 }, { id: 2, monto: 50000 }, { id: 3, monto: 30000 }],
      100000
    );
    expect(filas.map((f) => f.resultado)).toEqual([RESULTADO.APROBADA, RESULTADO.APROBADA, RESULTADO.ESPERA]);
    expect(filas.map((f) => f.restante)).toEqual([60000, 10000, 10000]);
    expect(comprometido).toBe(90000);
    expect(disponible).toBe(10000);
  });

  it("manda a lista de espera a la que no cabe y sigue con las que sí caben", () => {
    const { filas } = asignarPresupuesto(
      [{ id: 1, monto: 80000 }, { id: 2, monto: 50000 }, { id: 3, monto: 20000 }],
      100000
    );
    expect(filas.map((f) => f.resultado)).toEqual([RESULTADO.APROBADA, RESULTADO.ESPERA, RESULTADO.APROBADA]);
  });

  it("aprueba los apoyos en especie (monto 0) sin gastar presupuesto y marca las que no tienen monto", () => {
    const { filas, comprometido } = asignarPresupuesto(
      [{ id: 1, monto: 0 }, { id: 2, monto: "" }, { id: 3, monto: 10.1 }, { id: 4, monto: 10.2 }],
      20.3
    );
    expect(filas.map((f) => f.resultado)).toEqual([
      RESULTADO.APROBADA, RESULTADO.SIN_MONTO, RESULTADO.APROBADA, RESULTADO.APROBADA,
    ]);
    expect(comprometido).toBe(20.3); // sin errores de redondeo de decimales
  });

  it("sin techo presupuestal todo lo que cuesta queda en espera", () => {
    const { filas } = asignarPresupuesto([{ id: 1, monto: 5000 }], "");
    expect(filas[0].resultado).toBe(RESULTADO.ESPERA);
  });
});

describe("ordenCronologico y folioProyecto", () => {
  it("ordena por fecha de registro y luego por id", () => {
    const orden = ordenCronologico([
      { id: 3, registradaEl: "2026-11-02" },
      { id: 2, registradaEl: "2026-11-01" },
      { id: 1, registradaEl: "2026-11-02" },
    ]);
    expect(orden.map((s) => s.id)).toEqual([2, 1, 3]);
  });

  it("arma el folio de proyecto con consecutivo de tres dígitos", () => {
    expect(folioProyecto("PS", 2026, 7)).toBe("PS-2026-P007");
  });
});

describe("ordenPrioridad", () => {
  it("usa el puntaje de los criterios de priorización (RO 8.1.2); sin puntaje va al final", () => {
    const orden = ordenPrioridad([
      { id: 1, registradaEl: "2026-02-01", prioridad: { regla: "CRITERIOS", puntaje: null } },
      { id: 2, registradaEl: "2026-02-03", prioridad: { regla: "CRITERIOS", puntaje: 15 } },
      { id: 3, registradaEl: "2026-02-02", prioridad: { regla: "CRITERIOS", puntaje: 15 } },
      { id: 4, registradaEl: "2026-02-04", prioridad: { regla: "CRITERIOS", puntaje: 22 } },
    ]).map((s) => s.id);
    expect(orden).toEqual([4, 3, 2, 1]); // 22, luego el empate de 15 por fecha, y al final el que falta evaluar
  });

  it("con la regla de fecha (Restauración) queda el orden en que llegaron", () => {
    const orden = ordenPrioridad([
      { id: 1, registradaEl: "2026-03-01", prioridad: { regla: "FECHA", puntaje: null } },
      { id: 2, registradaEl: "2026-02-01", prioridad: { regla: "FECHA", puntaje: null } },
    ]).map((s) => s.id);
    expect(orden).toEqual([2, 1]);
  });

  it("en Restauración el puntaje de preferencia del dictamen técnico no cambia el orden (RO RHF 8.1.2 n, punto 7)", () => {
    const orden = ordenPrioridad([
      { id: 1, registradaEl: "2026-03-01", puntajeTecnico: 90, prioridad: { regla: "FECHA", puntaje: null } },
      { id: 2, registradaEl: "2026-02-01", puntajeTecnico: 10, prioridad: { regla: "FECHA", puntaje: null } },
    ]).map((s) => s.id);
    expect(orden).toEqual([2, 1]);
  });

  it("primero el puntaje técnico más alto; si empatan, la que se registró antes (RO MFS 8.1.1.3)", () => {
    const orden = ordenPrioridad([
      { id: 1, registradaEl: "2026-02-10", puntajeTecnico: 80 },
      { id: 2, registradaEl: "2026-02-05", puntajeTecnico: 95 },
      { id: 3, registradaEl: "2026-02-01", puntajeTecnico: 80 },
      { id: 4, registradaEl: "2026-01-20", puntajeTecnico: null },
    ]).map((s) => s.id);
    expect(orden).toEqual([2, 3, 1, 4]);
  });

  it("sin puntajes queda el orden cronológico", () => {
    const solicitudes = [
      { id: 2, registradaEl: "2026-02-05" },
      { id: 1, registradaEl: "2026-02-01" },
    ];
    expect(ordenPrioridad(solicitudes).map((s) => s.id)).toEqual([1, 2]);
  });
});

describe("predios públicos (RO MFS 8.1.1.1 y RO RHF 8.1.2 m)", () => {
  it("van al final aunque tengan mejor puntaje", () => {
    const orden = ordenPrioridad([
      { id: 1, registradaEl: "2026-01-01", puntajeTecnico: 90, predioPublico: "Sí" },
      { id: 2, registradaEl: "2026-01-02", puntajeTecnico: 50, predioPublico: "No" },
    ]);
    expect(orden.map((s) => s.id)).toEqual([2, 1]);
  });

  it("en Restauración lo dice el criterio m del dictamen técnico, aunque se haya registrado antes", () => {
    const fecha = { regla: "FECHA", puntaje: null };
    const orden = ordenPrioridad([
      { id: 1, programa: "restauracion", registradaEl: "2026-01-01", prioridad: fecha,
        desglosePuntaje: [{ criterio: "8.1.2 m)", cumple: false }] },
      { id: 2, programa: "restauracion", registradaEl: "2026-01-02", prioridad: fecha,
        desglosePuntaje: [{ criterio: "8.1.2 m)", cumple: true }] },
      { id: 3, programa: "restauracion", registradaEl: "2026-01-03", prioridad: fecha, desglosePuntaje: [] },
    ]);
    expect(orden.map((s) => s.id)).toEqual([2, 3, 1]);
  });
});

describe("factiblesTardias", () => {
  it("regresa las factibles que no están en la foto del listado aprobado, en el mismo orden", async () => {
    const { factiblesTardias } = await import("./listados");
    const preliminar = [{ id: 7 }, { id: 3 }, { id: 9 }];
    expect(factiblesTardias(preliminar, [{ id: 3, resultado: "APROBADA" }]).map((s) => s.id)).toEqual([7, 9]);
    expect(factiblesTardias(preliminar)).toHaveLength(3);
  });
});

describe("quórum de la sesión del Comité (RO 9.4.2)", () => {
  const comite = {
    integrantes: [
      { clave: "PRESIDENCIA", cargo: "Presidencia · SECAMPO", cuenta_quorum: true },
      { clave: "SECRETARIA", cargo: "Secretaría Técnica · PROBOSQUE", cuenta_quorum: true },
      { clave: "VOCAL_1", cargo: "Vocal · CONAFOR", cuenta_quorum: true },
      { clave: "VOCAL_2", cargo: "Vocal · SEMARNAT", cuenta_quorum: true },
      { clave: "OIC", cargo: "Invitado · Órgano Interno de Control", cuenta_quorum: false },
    ],
    obligatorios: ["PRESIDENCIA", "SECRETARIA", "OIC"],
    minimo_presentes: "todos",
    base_quorum: 4,
    quorum: 3,
  };
  const asistieron = (...claves) => Object.fromEntries(claves.map((c) => [c, { asistio: true }]));

  it("hay quórum con la mitad más uno y las presencias obligatorias", () => {
    expect(quorumDe(comite, asistieron("PRESIDENCIA", "SECRETARIA", "VOCAL_1", "OIC")).hay).toBe(true);
  });

  it("los invitados no cuentan para la mitad más uno", () => {
    const q = quorumDe(comite, asistieron("PRESIDENCIA", "SECRETARIA", "OIC"));
    expect([q.presentes, q.hay]).toEqual([2, false]);
  });

  it("dice a quién le falta estar presente", () => {
    expect(quorumDe(comite, asistieron("PRESIDENCIA", "VOCAL_1", "VOCAL_2")).faltan).toEqual([
      "Secretaría Técnica",
      "Órgano Interno de Control",
    ]);
  });

  it("en Guardabosques basta la Presidencia o la Secretaría Técnica", () => {
    const peg = { ...comite, obligatorios: ["PRESIDENCIA", "SECRETARIA"], minimo_presentes: "alguno" };
    expect(quorumDe(peg, asistieron("SECRETARIA", "VOCAL_1", "VOCAL_2")).hay).toBe(true);
    expect(quorumDe(peg, asistieron("VOCAL_1", "VOCAL_2")).faltan).toEqual(["Presidencia", "Secretaría Técnica"]);
  });
});

describe("votacionDe (RO 9.4.1)", () => {
  const comite = { integrantes: ["PRESIDENCIA", "SECRETARIA", "VOCAL_1", "OIC"].map((clave) => ({ clave, calidad: clave === "OIC" ? "SOLO_VOZ" : "VOZ_Y_VOTO" })) };
  const con = (votos) => votacionDe(comite, Object.fromEntries(Object.entries(votos).map(([k, voto]) => [k, { asistio: true, voto }])));

  it("gana la mayoría y en empate decide la Presidencia", () => {
    expect(con({ PRESIDENCIA: "EN_CONTRA", SECRETARIA: "A_FAVOR", VOCAL_1: "A_FAVOR" }).aprobado).toBe(true);
    expect(con({ PRESIDENCIA: "A_FAVOR", SECRETARIA: "EN_CONTRA" }).aprobado).toBe(true);
    expect(con({ PRESIDENCIA: "EN_CONTRA", SECRETARIA: "A_FAVOR" }).aprobado).toBe(false);
  });

  it("no espera el voto de las personas invitadas", () => {
    expect(con({ PRESIDENCIA: "A_FAVOR", OIC: "" }).faltan).toBe(0);
    expect(con({ PRESIDENCIA: "" }).faltan).toBe(1);
  });
});
