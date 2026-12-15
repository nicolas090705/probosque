import { describe, expect, it } from "vitest";
import { formularioDePrograma } from "../datos/camposFormulario";
import { delegacionDeMunicipio, MUNICIPIOS, MUNICIPIOS_POR_DELEGACION } from "../datos/municipios";
import { DELEGACIONES } from "../datos/catalogos";
import { CUENTAS_DEMO, ROLES, seccionesDe } from "../datos/usuarios";
import { acuseDe, contratoDe, contratoFirmadoDe, dictamenDe, registroDatosDe, segundaPersonaDe } from "./documentos";

const respuestas = {
  nombres: "María",
  apellidos: "López",
  segundoApellido: "Cruz",
  tipoPersona: "Núcleo Agrario",
  razonSocial: "Ejido San Pedro",
  secretarioNombres: "Juan",
  secretarioPrimerApellido: "Pérez",
  segundaPersonaCargo: "Secretario(a)",
  correo: "maria@ejemplo.mx",
  Nombre_predio: "Las Trancas",
  Municipio_predio: "Amecameca",
  delegacion: "Amecameca",
  esRefrendo: "No",
};
const solicitud = {
  folio: "RHF-2026-0002",
  registradaEl: "2026-11-02",
  limiteAvisoFaltantes: "2026-11-12",
  fechaLimiteDictamen: "2027-01-04",
  poligono: { type: "MultiPolygon", coordinates: [] },
  documentos: [
    { id: 1, tipo: "curp", nombre: "curp.pdf" },
    { id: 2, tipo: "validacionSig", nombre: "predio.kml" },
  ],
  respuestas,
};
const convocatoria = { id: 7, programa: "restauracion" };
const campos = formularioDePrograma("restauracion").campos;
const textoDe = (documento) => JSON.stringify(documento);

describe("acuse de recepción", () => {
  const acuse = acuseDe({ solicitud, convocatoria, campos });

  it("lleva el folio, el formato y el nombre del archivo PDF", () => {
    expect(acuse.folio).toBe("RHF-2026-0002");
    expect(acuse.archivo).toBe("Acuse_RHF-2026-0002.pdf");
    expect(acuse.subtitulo).toContain("FO-PB-501A");
  });

  it("dice cuándo se liberan los dictámenes y lista los documentos presentados", () => {
    expect(textoDe(acuse)).toContain("4 de enero de 2027");
    const documentos = acuse.secciones.find((s) => s.titulo === "Documentación presentada").lista;
    expect(documentos).toHaveLength(2);
    expect(documentos.join(" | ")).toContain("curp.pdf");
    expect(documentos.join(" | ")).toContain("predio.kml");
  });

  it("nombra a la segunda persona beneficiaria según el cargo elegido en el comisariado", () => {
    expect(segundaPersonaDe(respuestas)).toBe("Juan Pérez · Secretario(a)");
    expect(segundaPersonaDe({ segundaPersonaNombres: "Ana", segundaPersonaPrimerApellido: "Ruiz" })).toBe("Ana Ruiz");
  });
});

describe("dictamen jurídico", () => {
  it("distingue el favorable del desfavorable y conserva el fundamento", () => {
    const base = { solicitud, convocatoria, campos };
    const favorable = dictamenDe({ ...base, dictamen: { resultado: "FAVORABLE", observaciones: "", fecha: "2026-11-20" } });
    const negativo = dictamenDe({
      ...base,
      dictamen: { resultado: "DESFAVORABLE", observaciones: "Escritura sin inscripción.", fecha: "2026-11-20" },
    });
    expect(textoDe(favorable)).toContain("FAVORABLE (procedente)");
    expect(textoDe(negativo)).toContain("DESFAVORABLE (no procedente)");
    expect(textoDe(negativo)).toContain("Escritura sin inscripción.");
    expect(favorable.archivo).toBe("Dictamen_juridico_RHF-2026-0002.pdf");
  });
});

describe("municipios y delegaciones", () => {
  it("cubre los 125 municipios sin repetir y usa las mismas delegaciones que el catálogo", () => {
    expect(MUNICIPIOS).toHaveLength(125);
    expect(new Set(MUNICIPIOS).size).toBe(125);
    expect(Object.keys(MUNICIPIOS_POR_DELEGACION).sort()).toEqual([...DELEGACIONES].sort());
  });

  it("encuentra la delegación sin importar acentos ni mayúsculas", () => {
    expect(delegacionDeMunicipio("teotihuacan")).toBe("Texcoco");
    expect(delegacionDeMunicipio("Atizapán")).toBe("Toluca");
    expect(delegacionDeMunicipio("Atizapán de Zaragoza")).toBe("Naucalpan");
    expect(delegacionDeMunicipio("Cuernavaca")).toBe("");
  });
});

describe("pantallas por rol", () => {
  const rutas = (usuario) => seccionesDe(usuario).map((s) => s.a);

  it("sin sesión se ven las convocatorias y la consulta con folio", () => {
    expect(rutas(null)).toEqual(["/", "/estatus", "/lista-oficial"]); // consulta con folio + correo y lista pública
  });

  it("cada rol ve únicamente sus pantallas de trabajo", () => {
    expect(rutas({ rol: ROLES.SOLICITANTE })).toEqual(["/", "/estatus"]);
    expect(rutas({ rol: ROLES.DELEGACION })).toEqual(["/", "/recepcion", "/diagnostico", "/pagos-disponibles", "/verificacion-final", "/expedientes"]);
    expect(rutas({ rol: ROLES.JURIDICO })).toEqual(["/", "/dictamenes", "/resultados", "/contratos", "/reintegros", "/expedientes"]);
    expect(rutas({ rol: ROLES.COMITE })).toEqual(["/", "/listados", "/resultados", "/adhesion", "/formalizacion", "/beneficiarios", "/ministraciones", "/sanciones", "/cierre", "/padron", "/certificados", "/expedientes"]);
    // El Coordinador ve lo mismo que el Comité; además aprueba el listado definitivo (en Listados.jsx)
    expect(rutas({ rol: ROLES.COORDINADOR })).toEqual(rutas({ rol: ROLES.COMITE }));
    expect(rutas({ rol: ROLES.DIRECCION })).toEqual(["/", "/publicar", "/beneficiarios", "/expedientes"]);
    expect(rutas({ rol: ROLES.TECNICO })).toEqual(["/", "/dictamen-tecnico", "/seguimiento", "/expedientes"]);
    expect(rutas({ rol: ROLES.VIVERO })).toEqual(["/", "/planta", "/expedientes"]);
    expect(rutas({ rol: ROLES.SERVICIOS })).toEqual(["/", "/solicitudes-cheque", "/expedientes"]);
    expect(rutas({ rol: ROLES.FINANZAS })).toEqual(["/", "/pagos", "/nomina", "/expedientes"]);
  });

  it("hay una cuenta de ventanilla por cada delegación", () => {
    const delegaciones = CUENTAS_DEMO.filter((c) => c.rol === ROLES.DELEGACION).map((c) => c.delegacion);
    expect(delegaciones.sort()).toEqual([...DELEGACIONES].sort());
  });
});

describe("contrato de adhesión firmado por el Comité", () => {
  // Manejo Forestal: el Comité lo firma al generarlo. Restauración firma en papel con sus propios firmantes.
  const mfs = { id: 8, programa: "manejo-forestal" };
  const resultado = { folioProyecto: "MFS-2026-P001", monto: 10000, ejercicio: "2026" };
  const contrato = { numero: "CA-MFS-2026-P001", superficie: 5, fundamento: "RO", generadoEl: "2026-12-09" };

  it("lleva el sello de firma del Comité cuando se genera firmado", () => {
    const firmado = contratoDe({ solicitud, convocatoria: mfs, resultado, contrato, conValidacion: false, firmaComite: "2026-12-09T16:30:00Z" });
    const comite = firmado.firmas.at(-1);
    expect(comite.texto).toBe("PROBOSQUE · Comité de Admisión y Seguimiento");
    expect(comite.sello).toMatch(/^Firmado electrónicamente\n9 de diciembre de 2026/);
    expect(firmado.firmas[0]).toBe("Persona beneficiaria"); // la persona firma después, en su cuenta
    expect(firmado.pie).toMatch(/firmado electrónicamente por el Comité/);
  });

  it("sin firmaComite el renglón queda vacío", () => {
    const borrador = contratoDe({ solicitud, convocatoria: mfs, resultado, contrato });
    expect(borrador.firmas.at(-1)).toBe("PROBOSQUE · Comité de Admisión y Seguimiento");
  });

  it("Restauración conserva su firmante aunque llegue firmaComite", () => {
    const rhf = contratoDe({ solicitud, convocatoria, resultado, contrato, conValidacion: false, firmaComite: "2026-12-09T16:30:00Z" });
    expect(rhf.firmas.at(-1)).toBe("PROBOSQUE · Dirección de Restauración y Fomento Forestal");
    expect(rhf.pie).not.toMatch(/firmado electrónicamente/);
  });
});

describe("registro de datos de la solicitud (HU-1.2-01)", () => {
  const registro = registroDatosDe({ solicitud, convocatoria, campos, firmadoEl: "2026-11-02T10:30:00-06:00" });

  it("lleva el folio y los datos capturados por sección", () => {
    expect(registro.archivo).toBe("Registro de datos_RHF-2026-0002.pdf");
    const texto = JSON.stringify(registro.secciones);
    expect(texto).toContain("Las Trancas");
    expect(texto).toContain("Amecameca");
    expect(texto).toContain("curp.pdf"); // y la documentación presentada
  });

  it("va firmado electrónicamente por la Ventanilla de la delegación", () => {
    const ventanilla = registro.firmas.find((f) => typeof f === "object");
    expect(ventanilla.texto).toBe("Ventanilla · Delegación Regional Forestal Amecameca");
    expect(ventanilla.sello).toContain("Firmado electrónicamente");
  });
});

describe("contrato firmado en línea (HU-2.8-01)", () => {
  const modelo = {
    archivo: "Contrato_CA-1.pdf",
    firmas: ["Persona beneficiaria", "Segunda persona beneficiaria · Juan Pérez", { texto: "Comité", sello: "Firmado" }],
  };
  const titular = { firmadoEl: "2026-12-11T10:00:00-06:00", huella: "abcdef0123456789ffff" };

  it("pone el sello de la persona beneficiaria y deja pendiente a la segunda", () => {
    const doc = contratoFirmadoDe(modelo, titular);
    expect(doc.archivo).toBe("Contrato_CA-1_firmado.pdf");
    expect(doc.firmas[0].sello).toContain("Firmado electrónicamente");
    expect(doc.firmas[0].sello).toContain("abcdef0123456789");
    expect(doc.firmas[1]).toBe("Segunda persona beneficiaria · Juan Pérez");
    expect(doc.pie).toContain("Pendiente: Segunda persona beneficiaria.");
  });

  it("con las dos firmas queda firmado por todas las partes", () => {
    const doc = contratoFirmadoDe(modelo, { ...titular, firmadoSegundaEl: "2026-12-11T11:00:00-06:00", huellaSegunda: "99" });
    expect(doc.firmas[1].texto).toBe("Segunda persona beneficiaria · Juan Pérez");
    expect(doc.firmas[1].sello).toContain("Firmado electrónicamente");
    expect(doc.pie).toContain("todas las partes");
  });
});
