import { describe, expect, it } from "vitest";
import { formularioDePrograma } from "../datos/camposFormulario";
import { delegacionDeMunicipio, MUNICIPIOS, MUNICIPIOS_POR_DELEGACION } from "../datos/municipios";
import { DELEGACIONES } from "../datos/catalogos";
import { CUENTAS_DEMO, ROLES, seccionesDe } from "../datos/usuarios";
import {
  acuseDe, actaSesionComiteDe, actaVerificacionDe, certificadoDe, constanciaCierreDe, contratoDe, contratoFirmadoDe, diagnosticoTecnicoDe,
  dictamenDe, dictamenTecnicoRhfDe, firmaElectronica, informeCierreDe, oficioSolicitudPagoDe, reciboMinistracionDe, registroDatosDe,
  reporteCumplimientoDe, segundaPersonaDe, solicitudChequeDe, valePlantaDe,
} from "./documentos";
import { FIRMAS_CERTIFICADO } from "./cierre";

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
    expect(rutas({ rol: ROLES.DELEGACION })).toEqual(["/", "/recepcion", "/diagnostico", "/oficios-pago", "/pagos-disponibles", "/verificacion-final", "/expedientes"]);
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

  it("Restauración conserva su firmante y también lo firma al generarlo", () => {
    const rhf = contratoDe({ solicitud, convocatoria, resultado, contrato, conValidacion: false, firmaComite: "2026-12-09T16:30:00Z" });
    expect(rhf.firmas.at(-1).texto).toBe("PROBOSQUE · Dirección de Restauración y Fomento Forestal");
    expect(rhf.firmas.at(-1).sello).toMatch(/^Firmado electrónicamente\n9 de diciembre de 2026/);
    expect(rhf.firmas[0]).toBe("Persona beneficiaria"); // firma en papel en la Delegación
  });

  it("la Unidad Jurídica firma el contrato que validó", () => {
    const validado = contratoDe({ solicitud, convocatoria: mfs, resultado, contrato: { ...contrato, validadoEl: "2026-12-10" } });
    const juridica = validado.firmas.find((f) => typeof f === "object");
    expect(juridica.texto).toBe("Unidad Jurídica · elaboró y validó");
    expect(juridica.sello).toBe("Firmado electrónicamente\n10 de diciembre de 2026");
    expect(validado.firmas.at(-1)).toBe("PROBOSQUE · Comité de Admisión y Seguimiento"); // el Comité firma al enviarlo
    // El proyecto que todavía no valida también sale firmado por quien lo elaboró
    const proyecto = contratoDe({ solicitud, convocatoria: mfs, resultado, contrato: { ...contrato, generadoEl: "2026-12-08" } });
    expect(proyecto.firmas.find((f) => typeof f === "object").texto).toBe("Unidad Jurídica · elaboró (proyecto sin validar)");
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

describe("cada documento lo firma electrónicamente el rol que lo genera", () => {
  const firmadas = (doc) => doc.firmas.filter((f) => typeof f === "object").map((f) => f.texto);
  const SELLO = /^Firmado electrónicamente\n/;
  const m = { numero: 1, folioProyecto: "RHF-2026-P001", folio: "RHF-2026-0002", esquema: "70% y 30%", monto: 1000 };
  const fila = { folioProyecto: "RHF-2026-P001", folio: "RHF-2026-0002", programa: "restauracion", ejercicio: "2026", monto: 1000 };

  it("una fecha sin hora no se recorre al día anterior y una fecha con hora lleva la hora", () => {
    expect(firmaElectronica("Ventanilla", "2026-12-15").sello).toBe("Firmado electrónicamente\n15 de diciembre de 2026");
    expect(firmaElectronica("Ventanilla", "2026-12-15T17:05:00Z").sello).toMatch(/15 de diciembre de 2026.*\d{2}:\d{2}/);
    expect(firmaElectronica("Ventanilla").sello).toMatch(SELLO); // sin fecha: la de ahora
  });

  it.each([
    ["acuse", acuseDe({ solicitud, convocatoria, campos }), "Ventanilla · Delegación Regional Forestal Amecameca"],
    ["dictamen jurídico", dictamenDe({ solicitud, convocatoria, campos, dictamen: { resultado: "FAVORABLE", fecha: "2026-12-01" } }),
      "Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia"],
    ["diagnóstico", diagnosticoTecnicoDe({ solicitud, convocatoria, diagnostico: { tecnico: "Ing. Laura Pérez", registrado_el: "2026-12-01" } }),
      "Ing. Laura Pérez\nPersonal técnico de la Delegación Regional Forestal"],
    ["dictamen técnico", dictamenTecnicoRhfDe({ solicitud, convocatoria, dictamen: { resultado: "FAVORABLE", fecha: "2026-12-02" } }),
      "Área Técnica del Programa"],
    ["vale de planta", valePlantaDe({ solicitud, convocatoria, vale: { numero: "VP-1", emitidoEl: "2026-12-03", cantidad: 10 } }),
      "Responsable de entrega de planta"],
    ["solicitud de cheque", solicitudChequeDe({ ministracion: m, solicitud, convocatoria, nombre: "Ejido", hoy: "2026-12-04" }),
      "Área Responsable del Programa"],
    ["oficio de solicitud de pago", oficioSolicitudPagoDe({ ministracion: m, solicitud, convocatoria, nombre: "Ejido",
      delegacion: "Toluca", numeroOficio: "DRF-TOL/OP-1", hoy: "2026-12-04" }), "Delegación Regional Forestal Toluca"],
    ["recibo", reciboMinistracionDe({ ministracion: m, solicitud, convocatoria, nombre: "Ejido", hoy: "2026-12-04" }),
      "Área Responsable del Programa · elaboró"],
    ["reporte", reporteCumplimientoDe({ solicitud: { folio: "X", nombres: "Ana" }, tipo: "PERIODICO", periodoTexto: "dic 2026", actividades: "a", hoy: "2026-12-05" }),
      "Ana"],
    ["acta de verificación", actaVerificacionDe({ solicitud, convocatoria, fila,
      verificacion: { firmante: "Ing. Pérez", cargo: "Delegación", fecha: "2026-12-06", compromisos: [], sello: "abc" } }), "Ing. Pérez\nDelegación"],
    ["constancia de cierre", constanciaCierreDe({ solicitud, convocatoria, fila, cierre: { cerradoEl: "2026-12-07" }, expediente: [] }),
      "Instancia Ejecutora del programa"],
    ["informe de cierre", informeCierreDe([], "2026-12-08"), "Instancia Ejecutora"],
    ["certificado", certificadoDe({ solicitud, convocatoria, fila, certificado: { numero: "CG-1", generadoEl: "2026-12-09" }, firmas: FIRMAS_CERTIFICADO }),
      "Titular de la Instancia Ejecutora del programa"],
  ])("%s", (_, documento, quien) => {
    expect(firmadas(documento)).toEqual([quien]);
    expect(documento.firmas.find((f) => typeof f === "object").sello).toMatch(SELLO);
  });

  it("las demás partes quedan con su renglón para firmar", () => {
    const vale = valePlantaDe({ solicitud, convocatoria, vale: { numero: "VP-1", emitidoEl: "2026-12-03", cantidad: 10 } });
    expect(vale.firmas[1]).toBe("Persona beneficiaria");
    const certificado = certificadoDe({ solicitud, convocatoria, fila, certificado: { numero: "CG-1", generadoEl: "2026-12-09" }, firmas: FIRMAS_CERTIFICADO });
    expect(certificado.firmas[0]).toBe("Director(a) General de PROBOSQUE"); // se recaba al formalizarlo (HU-5.5-01)
  });
});

describe("acta de la sesión del Comité (RO 9.4.2)", () => {
  const sesion = {
    numero: "Primera Sesión Ordinaria 2026", tipo: "ORDINARIA", modalidad: "PRESENCIAL", lugar: "Metepec",
    fecha: "2026-12-14", hora: "10:00", convocada_el: "2026-12-08",
    organo: "Comité de Admisión y Seguimiento del Programa Restauración Hidrológico-Forestal", numeral: "RO RHF 9.4",
    quorum: { presentes: 5, base: 7, requerido: 4 },
    asistentes: [
      { clave: "PRESIDENCIA", nombre: "Ana Ruiz", suplente: true, cargo: "Presidencia · SECAMPO", calidad: "VOZ_Y_VOTO" },
      { clave: "SECRETARIA", nombre: "Luis Mora", suplente: false, cargo: "Secretaría Técnica · PROBOSQUE", calidad: "VOZ_Y_VOTO" },
      { clave: "VOCAL_1", nombre: "Eva Paz", suplente: false, cargo: "Vocal · CONAFOR", calidad: "VOZ_Y_VOTO" },
      { clave: "OIC", nombre: "Raúl Gil", suplente: false, cargo: "Invitado · Órgano Interno de Control", calidad: "SOLO_VOZ" },
    ],
    otros: [{ nombre: "Juan Soto", cargo: "Asesor" }],
  };
  const listado = {
    techo: "50000", comprometido: 20000, disponible: 30000, aprobadoEl: "2026-12-14", sesion,
    filas: [
      { folio: "RHF-2026-0001", folioProyecto: "RHF-2026-P001", nombre: "Ejido Uno", monto: 20000, resultado: "APROBADA" },
      { folio: "RHF-2026-0002", folioProyecto: "", nombre: "Ejido Dos", monto: 40000, resultado: "ESPERA" },
    ],
  };
  const acta = actaSesionComiteDe({
    convocatoria: { id: 5, programa: "restauracion", fechaApertura: "2026-01-01" },
    listado,
    rechazadas: [{ folio: "RHF-2026-0003", nombre: "Ejido Tres" }],
  });

  it("constata la sesión, la asistencia y el quórum", () => {
    expect(acta.folio).toBe("Primera Sesión Ordinaria 2026");
    expect(textoDe(acta)).toContain("Ana Ruiz (suplente)");
    expect(textoDe(acta)).toContain("Asiste también: Juan Soto, Asesor");
    expect(textoDe(acta)).toContain("con la asistencia de 5 de las 7 personas integrantes");
  });

  it("registra los acuerdos con las listas de beneficiarias, espera y no factibles", () => {
    const acuerdos = acta.secciones.find((s) => s.titulo === "Acuerdos").parrafos.join(" ");
    expect(acuerdos).toContain("con 1 solicitud(es)");
    expect(acuerdos).toContain("lista de espera con 1");
    expect(acuerdos).toContain("1 solicitud(es) no factible(s)");
    expect(acta.secciones.find((s) => s.titulo === "Lista de personas beneficiarias").filas[0][0]).toBe("RHF-2026-P001");
  });

  it("dice cómo votó cada quien y pone el sello de quien ya firmó", () => {
    const votada = actaSesionComiteDe({
      convocatoria: { id: 5, programa: "plantaciones", fechaApertura: "2026-01-01" },
      listado: {
        ...listado,
        sesion: {
          ...sesion,
          votacion: { A_FAVOR: 1, EN_CONTRA: 1, ABSTENCION: 0, aprobado: true, voto_de_calidad: true },
          asistentes: sesion.asistentes.map((a) => (a.clave === "PRESIDENCIA" ? { ...a, voto: "A_FAVOR", firmada_el: "2026-12-15T09:00:00-06:00" } : a)),
        },
      },
    });
    expect(textoDe(votada)).toContain("votó: a favor");
    expect(textoDe(votada)).toContain("voto de calidad de la Presidencia");
    expect(votada.firmas[1].sello).toContain("15 de diciembre de 2026");
  });

  it("la Secretaría Técnica la firma electrónicamente y quienes tienen voto firman en su renglón", () => {
    expect(acta.firmas[0].texto).toBe("Luis Mora\nSecretaría Técnica");
    expect(acta.firmas[0].sello).toBe("Firmado electrónicamente\n14 de diciembre de 2026");
    expect(acta.firmas.slice(1)).toEqual([
      "Ana Ruiz (suplente)\nPresidencia", "Eva Paz\nVocal: CONAFOR", expect.stringContaining("Raúl Gil"),
    ]);
  });
});

describe("oficio de solicitud de pago de la Delegación", () => {
  it("cita el numeral de las RO de cada ministración", () => {
    const base = { solicitud: { programa: "restauracion" }, convocatoria: { programa: "restauracion" }, nombre: "Ejido",
      delegacion: "Toluca", hoy: "2026-12-04" };
    const m = { folioProyecto: "P-1", folio: "RHF-1", numero: 1, deTotal: 2, esquema: "70/30", monto: 100 };
    const texto = (d) => JSON.stringify(d.secciones);
    expect(texto(oficioSolicitudPagoDe({ ...base, ministracion: m }))).toMatch(/10\.1 inciso l\)/);
    expect(texto(oficioSolicitudPagoDe({ ...base, ministracion: { ...m, numero: 2 } }))).toMatch(/10\.1 inciso o\)/);
  });
});
