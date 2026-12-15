import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { API_URL, pedir } from "../api/cliente";
import { etiquetaDeDocumento, nombreDocumento, renombrarArchivo } from "../utilidades/nombresDocumentos";
import { TIPO_REGISTRO_DATOS, contratoFirmadoDe, registroDatosDe } from "../utilidades/documentos";
import { pdfComoArchivo } from "../utilidades/pdf";
import { camposDeConvocatoria } from "../datos/camposFormulario";

// El estado ya no vive en localStorage: se pide a la API de Django.
// Este archivo traduce entre los nombres del frontend (camelCase) y los de la API (snake_case),
// así las pantallas siguen recibiendo los datos con la misma forma de antes y no hubo que cambiarlas.

// Campos del formulario que en Django son columnas propias de Solicitud.
// Todo lo demás (superficie, concepto, CLABE...) viaja dentro de datos_programa.
const COLUMNAS = {
  tipoPersona: "tipo_persona",
  nombres: "nombres",
  apellidos: "primer_apellido",
  segundoApellido: "segundo_apellido",
  telefono: "telefono",
  correo: "correo",
  delegacion: "delegacion",
  Municipio_predio: "municipio",
};

// ---------- De la API al frontend ----------

const nombreDeArchivo = (url) => (url ? decodeURIComponent(url.split("/").pop()) : "");

function convocatoriaDesdeApi(c) {
  return {
    id: c.id,
    programa: c.programa,
    fechaApertura: c.fecha_apertura,
    fechaClausura: c.fecha_clausura,
    texto: c.texto,
    archivoConvocatoriaUrl: c.archivo_convocatoria,
    archivoConvocatoriaNombre: nombreDeArchivo(c.archivo_convocatoria),
    publicadaEl: c.fecha_publicacion,
    reglasNombre: nombreDeArchivo(c.reglas_operacion) || "Sin archivo",
    reglasUrl: c.reglas_operacion, // HU-1.1-02: el público descarga las reglas de operación
  };
}

// Cada documento se muestra con el requisito al que se subió y el folio: "CURP PEG-2026-0001.pdf"
function documentosDesdeApi(s) {
  const cuantos = {};
  return s.documentos.map((d) => {
    cuantos[d.tipo] = (cuantos[d.tipo] ?? 0) + 1;
    const nombre = nombreDocumento({ programa: s.programa, tipo: d.tipo, folio: s.folio, original: d.nombre, numero: cuantos[d.tipo] });
    return { id: d.id, tipo: d.tipo, nombre, nombreOriginal: d.nombre, url: d.archivo };
  });
}

function solicitudDesdeApi(s) {
  const respuestas = { ...s.datos_programa };
  const documentos = documentosDesdeApi(s);
  for (const [campoFront, campoApi] of Object.entries(COLUMNAS)) {
    respuestas[campoFront] = s[campoApi];
  }
  // Cada documento se muestra en el campo de archivo de donde salió (tipo = id del campo)
  for (const documento of documentos) {
    const anterior = respuestas[documento.tipo];
    respuestas[documento.tipo] = anterior ? [].concat(anterior, documento.nombre) : documento.nombre;
  }
  return {
    ...respuestas, // las pantallas leen s.concepto, s.superficie... directo
    respuestas,
    id: s.id,
    folio: s.folio,
    convocatoriaId: s.convocatoria,
    programa: s.programa, // clave del programa: "plantaciones", "restauracion"...
    registradaEl: s.fecha_registro,
    origen: s.origen, // "EN_LINEA" o "VENTANILLA" (HU-1.2-02)
    superficiePoligono: s.superficie_poligono, // ha que mide el polígono subido (lo calcula PostGIS)
    estado: s.estado,
    limiteSubsanacion: s.limite_subsanacion,
    historial: s.historial,
    // Documentos con su URL para abrirlos (Recepción y Dictámenes)
    documentos,
    ubicacion: s.ubicacion, // GeoJSON { type: "Point", coordinates: [longitud, latitud] } o null
    poligono: s.poligono, // GeoJSON MultiPolygon con los límites del predio (lo dibuja MapaPredio) o null
    limiteAvisoFaltantes: s.limite_aviso_faltantes, // N5: plazos calculados por Django
    fechaLimiteDictamen: s.fecha_limite_dictamen,
    // Dictámenes emitidos: [{ tipo: "TECNICO" | "JURIDICO", resultado, puntaje, fecha }]
    dictamenes: s.dictamenes ?? [],
    puntajeTecnico: s.dictamenes?.find((d) => d.tipo === "TECNICO")?.puntaje ?? null, // ordena el listado (MFS y RHF)
    desglosePuntaje: s.dictamenes?.find((d) => d.tipo === "TECNICO")?.desglose ?? [], // puntos por criterio
    // Área que dibujó el área técnica al revisar (GeoJSON Polygon) y sus hectáreas; MapaPredio la pinta sobre el predio
    areaTrazada: s.dictamenes?.find((d) => d.tipo === "TECNICO")?.area_trazada ?? null,
    areaTrazadaHa: s.dictamenes?.find((d) => d.tipo === "TECNICO")?.area_trazada_ha ?? null,
    // HU-2.5-01: puntaje que ordena el listado (RO 8.1.2) · regla: DICTAMEN_TECNICO (MFS y RHF), CRITERIOS o FECHA
    prioridad: s.prioridad ?? { regla: "FECHA", puntaje: null },
    // Monto calculado por Django con las RO (por ahora MFS y Restauración): { conceptos, total, primera, segunda } o null
    apoyoCalculado: s.apoyo,
    // Plantaciones: piezas de planta que corresponden según las RO (7.2): { minimo, maximo, detalle } o null
    planta: s.planta ?? null,
    // HU-2.5-01: datos de la aprobación del Comité (estado BENEFICIARIO); null mientras no sea beneficiaria
    folioProyecto: s.folio_proyecto,
    montoAprobado: s.monto_aprobado === null || s.monto_aprobado === undefined ? null : Number(s.monto_aprobado),
    fechaAprobacionComite: s.fecha_aprobacion_comite,
    fechaLimiteFirma: s.fecha_limite_firma, // RO 8.1.9.2 e: 10 días hábiles después de la aprobación
    // RO RHF 8.1.1.2: PTRFI actualizado que debe entregar la persona beneficiaria; null si no aplica
    ptrfiActualizado: s.ptrfi_actualizado
      ? {
          solicitadas: s.ptrfi_actualizado.solicitadas,
          asignadas: s.ptrfi_actualizado.asignadas,
          fechaLimite: s.ptrfi_actualizado.fecha_limite,
          entregado: s.ptrfi_actualizado.entregado,
        }
      : null,
  };
}

// HU-2.9-01 · Datos bancarios del beneficiario (null si todavía no los captura)
function cuentaBancariaDesdeApi(c) {
  if (!c) return null;
  return {
    folio: c.folio,
    clabe: c.clabe,
    titular: c.titular,
    banco: c.banco,
    estadoCuentaUrl: c.estado_cuenta,
    estadoCuentaNombre: nombreDeArchivo(c.estado_cuenta),
    // RO MFS 8.1.7: núcleo agrario de MFS → contrato de la cuenta mancomunada
    contratoMancomunadoUrl: c.contrato_mancomunado || null,
    contratoMancomunadoNombre: nombreDeArchivo(c.contrato_mancomunado),
    registradaEl: c.fecha_registro,
  };
}

// HU-2.8-01 · Contrato que firma en línea la persona beneficiaria (null si aún no se le envía)
function firmaContratoDesdeApi(f) {
  if (!f) return null;
  return {
    numero: f.numero,
    folioProyecto: f.folio_proyecto,
    contratoUrl: f.contrato || null, // vacío en contratos enviados antes de la firma en línea
    contratoFirmadoUrl: f.contrato_firmado || null, // con el sello de quien ya firmó en línea
    modelo: f.modelo ?? null, // modelo del documento para volver a generarlo firmado (null en contratos anteriores)
    enviadoEl: f.enviado_el,
    firmadoComiteEl: f.firmado_comite_el, // el Comité lo firma al generarlo (null en contratos anteriores)
    firmadoEl: f.firmado_el, // firma de la persona: fecha y hora (ISO) o null
    huella: f.huella,
    segundaPersona: f.segunda_persona ?? "", // "" si no designó segunda persona beneficiaria
    firmadoSegundaEl: f.firmado_segunda_el ?? null,
    huellaSegunda: f.huella_segunda ?? "",
    fechaLimiteFirma: f.fecha_limite_firma,
  };
}

// HU-2.8-01 · Formalización del contrato de adhesión
const formalizacionDesdeApi = (f) => ({
  firmadoEl: f.firmado_el,
  contratoFirmadoUrl: f.contrato_firmado,
  contratoFirmadoNombre: nombreDeArchivo(f.contrato_firmado),
  fechaLimite: f.fecha_limite_obligaciones,
  causaFirmaTardia: f.causa_firma_tardia ?? "",
  registradaEl: f.registrada_el,
});

// N9 · Suspensión o baja (RO MFS 8.1.9)
const sancionDesdeApi = (x) => ({
  id: x.id,
  solicitud: x.solicitud,
  folio: x.folio,
  tipo: x.tipo, // SUSPENSION o BAJA
  causa: x.causa,
  motivo: x.motivo,
  determinacionUrl: x.determinacion,
  fecha: x.fecha,
  hasta: x.hasta,
  levantadaEl: x.levantada_el,
  notaLevantamiento: x.nota_levantamiento,
  vigente: x.vigente,
  bloquea: x.bloquea, // está en el Listado de Personas Beneficiarias Incumplidas
});

// N21 · Sustitución (RO MFS 10.2)
const sustitucionDesdeApi = (x) => ({
  id: x.id,
  tipo: x.tipo, // SEGUNDA o LISTA_ESPERA
  sale: x.sale,
  folioSale: x.folio_sale,
  entra: x.entra,
  folioEntra: x.folio_entra,
  nuevaTitular: x.nueva_titular,
  monto: x.monto === null ? null : Number(x.monto),
  acuerdoUrl: x.acuerdo,
  fecha: x.fecha,
});

// ---------- Módulo 3 · Seguimiento ----------

// HU-3.1-01 · Reporte de cumplimiento con sus soportes
const reporteDesdeApi = (r) => ({
  id: r.id,
  solicitud: r.solicitud,
  tipo: r.tipo, // PERIODICO o FINAL
  tipoTexto: r.tipo_texto,
  periodo: r.periodo, // "2026-12"; vacío en el informe final
  actividades: r.actividades,
  archivoUrl: r.archivo,
  archivoNombre: nombreDeArchivo(r.archivo),
  soportes: r.soportes.map((url) => ({ url, nombre: nombreDeArchivo(url) })),
  enviadoEl: r.enviado_el,
});

// HU-3.2-01 · Evaluación de campo o de gabinete
const inspeccionDesdeApi = (i) => ({
  id: i.id,
  solicitud: i.solicitud,
  reporte: i.reporte, // id del reporte evaluado (el mes, el entregable o el informe final)
  reporteTexto: i.reporte_texto, // "Diciembre 2026"
  modalidad: i.modalidad,
  modalidadTexto: i.modalidad_texto,
  obligacion: i.obligacion,
  obligacionTexto: i.obligacion_texto,
  fecha: i.fecha,
  resultado: i.resultado, // CUMPLE o NO_CUMPLE
  observaciones: i.observaciones,
  formatoUrl: i.formato,
  formatoNombre: nombreDeArchivo(i.formato),
  // Solo la verificación final de Plantaciones (RO PS 7.2): null en las demás evaluaciones
  porcentajeEjecutado: i.porcentaje_ejecutado === null || i.porcentaje_ejecutado === undefined ? null : Number(i.porcentaje_ejecutado),
  plantaDistribuida: i.planta_distribuida ?? null,
});

// HU-3.3-01 · Vale de salida de planta
const valeDesdeApi = (v) => ({
  id: v.id,
  solicitud: v.solicitud,
  numero: v.numero,
  vivero: v.vivero,
  especies: v.especies,
  cantidad: v.cantidad,
  emitidoEl: v.emitido_el,
  fechaLimite: v.fecha_limite, // último día para recoger la planta (lo calcula Django)
  estado: v.estado, // VIGENTE, ENTREGADO o VENCIDO
  cartaCompromisoUrl: v.carta_compromiso,
  cartaCompromisoNombre: nombreDeArchivo(v.carta_compromiso),
  entregadoEl: v.entregado_el,
});

// Plantaciones · Inventario del vivero por especie
const existenciaDesdeApi = (x) => ({ id: x.id, vivero: x.vivero, especie: x.especie, cantidad: x.cantidad, disponible: x.disponible });

// ---------- Módulo 4 · Finanzas ----------

// HU-4.1-01 a 4.1-04 · Una ministración con sus soportes y lo que le falta para turnarse a Finanzas
const ministracionDesdeApi = (m) => ({
  id: m.id,
  solicitud: m.solicitud,
  folio: m.folio,
  folioProyecto: m.folio_proyecto,
  numero: m.numero,
  deTotal: m.de_total,
  esquema: m.esquema,
  monto: Number(m.monto),
  estado: m.estado, // PROGRAMADA, EN_TRAMITE o PAGADA
  asignadaEl: m.asignada_el,
  turnadaEl: m.turnada_el,
  formaPago: m.forma_pago,
  formaPagoTexto: m.forma_pago_texto,
  importe: m.importe === null ? null : Number(m.importe),
  referencia: m.referencia,
  pagadaEl: m.pagada_el,
  comprobanteUrl: m.comprobante,
  comprobanteNombre: nombreDeArchivo(m.comprobante),
  notificadaEl: m.notificada_el,
  soportes: m.soportes.map((s) => ({ id: s.id, tipo: s.tipo, tipoTexto: s.tipo_texto, url: s.archivo, nombre: nombreDeArchivo(s.archivo) })),
  justificacionCheque: m.justificacion_cheque, // Plantaciones: solo si se pagó con cheque (RO PS 7.1)
  recibida: m.recibida, // la persona confirmó: true, false o null (todavía no contesta)
  recibidaEl: m.recibida_el,
  notaRecepcion: m.nota_recepcion,
  vistoBuenoChequeUrl: m.visto_bueno_cheque,
  pendientes: m.pendientes, // motivos que impiden turnarla (vacío = lista)
});

// HU-4.2-01 y 4.2-02 · Requerimiento de reintegro
const reintegroDesdeApi = (r) => ({
  id: r.id,
  solicitud: r.solicitud,
  folio: r.folio,
  folioProyecto: r.folio_proyecto,
  causa: r.causa,
  causaTexto: r.causa_texto,
  motivo: r.motivo,
  importe: Number(r.importe),
  banco: r.banco,
  clabe: r.clabe,
  titular: r.titular,
  notificadoEl: r.notificado_el,
  bloqueo: r.bloqueo,
  determinacionUrl: r.determinacion,
  // Devolución y salida del Listado de Personas Beneficiarias Incumplidas (RO PS 8.1.9)
  nombre: r.nombre,
  situacion: r.situacion, // PENDIENTE | DEVUELTO | EXCLUSION_SOLICITADA | EXCLUIDA
  devueltoEl: r.devuelto_el,
  comprobanteDevolucionUrl: r.comprobante_devolucion,
  exclusionSolicitadaEl: r.exclusion_solicitada_el,
  escritoExclusionUrl: r.escrito_exclusion,
  exclusionResueltaEl: r.exclusion_resuelta_el,
  exclusionAprobada: r.exclusion_aprobada,
  acuerdoExclusionUrl: r.acuerdo_exclusion,
  determinacionNombre: nombreDeArchivo(r.determinacion),
  soportes: r.soportes.map((url) => ({ url, nombre: nombreDeArchivo(url) })),
});

// HU-2.5-01 · Listado de una convocatoria. Mismo formato que tenía cuando vivía en localStorage:
// { techo, montos: { [idSolicitud]: monto }, aprobadoEl, comprometido, disponible, filas }
const LISTADO_VACIO = { techo: "", montos: {} };
const numeroONada = (valor) => (valor === null || valor === undefined ? undefined : Number(valor));
const numeroONulo = (valor) => (valor === null || valor === undefined ? null : Number(valor));

function listadoDesdeApi(l) {
  return {
    techo: l.techo === null ? "" : String(Number(l.techo)),
    montos: l.montos ?? {},
    aprobadoEl: l.aprobado_el,
    comprometido: numeroONada(l.comprometido),
    disponible: numeroONada(l.disponible),
    filas: l.aprobado_el ? l.filas : undefined,
    // Sesión del Comité que lo aprobó (RO 9.4.2): con ella se arma el acta en PDF
    sesion: l.aprobado_el && l.sesion && Object.keys(l.sesion).length ? l.sesion : null,
  };
}

// Migración de una sola vez: los listados que se guardaron en este navegador antes de que existiera
// /api/listados/ se suben a la base. Django no pisa los que ya tiene. Al terminar se borra la copia local.
const LLAVE_LISTADOS_NAVEGADOR = "probosque.listados";

async function importarListadosDelNavegador(enBase) {
  let locales;
  try {
    locales = JSON.parse(localStorage.getItem(LLAVE_LISTADOS_NAVEGADOR)) ?? {};
  } catch {
    return [];
  }
  const yaEnBase = new Set(enBase.map((l) => String(l.convocatoria)));
  const importados = [];
  for (const [convocatoria, l] of Object.entries(locales)) {
    if (yaEnBase.has(convocatoria)) continue;
    importados.push(
      await pedir("/listados/importar/", {
        metodo: "POST",
        datos: {
          convocatoria: Number(convocatoria),
          techo: l.techo === "" || l.techo === undefined ? null : l.techo,
          montos: Object.fromEntries(Object.entries(l.montos ?? {}).map(([id, monto]) => [id, String(monto)])),
          aprobado_el: l.aprobadoEl ?? null,
          comprometido: l.comprometido ?? null,
          disponible: l.disponible ?? null,
          filas: l.filas ?? [],
        },
      })
    );
  }
  localStorage.removeItem(LLAVE_LISTADOS_NAVEGADOR);
  return importados;
}

// HU-2.7-01 · Contrato que estructura Jurídico: { superficie, fundamento, generadoEl, validadoEl }
const contratoDesdeApi = (c) => ({
  superficie: Number(c.superficie),
  fundamento: c.fundamento,
  generadoEl: c.generado_el,
  validadoEl: c.validado_el,
});

// Igual que con los listados: los contratos que estaban en este navegador se suben una sola vez
const LLAVE_CONTRATOS_NAVEGADOR = "probosque.contratos";

async function importarContratosDelNavegador(enBase) {
  let locales;
  try {
    locales = JSON.parse(localStorage.getItem(LLAVE_CONTRATOS_NAVEGADOR)) ?? {};
  } catch {
    return [];
  }
  const yaEnBase = new Set(enBase.map((c) => String(c.solicitud)));
  const importados = [];
  for (const [solicitud, c] of Object.entries(locales)) {
    if (yaEnBase.has(solicitud) || !c?.generadoEl) continue;
    const contrato = await pedir("/contratos/importar/", {
      metodo: "POST",
      datos: {
        solicitud: Number(solicitud),
        superficie: c.superficie,
        fundamento: c.fundamento ?? "",
        generado_el: c.generadoEl,
        validado_el: c.validadoEl ?? null,
      },
    });
    if (contrato) importados.push(contrato); // null = ya no cumple las reglas, se descarta
  }
  localStorage.removeItem(LLAVE_CONTRATOS_NAVEGADOR);
  return importados;
}

const Contexto = createContext(null);

// ---------- Módulo 5 · Cierre ----------

// HU-5.2-01 · Verificación técnica final firmada por la Delegación
const verificacionDesdeApi = (v) => ({
  solicitud: v.solicitud,
  fecha: v.fecha,
  compromisos: v.compromisos, // [{ texto, cumplido }]
  resultado: v.resultado,
  resultadoTexto: v.resultado_texto,
  observaciones: v.observaciones,
  actaUrl: v.acta,
  actaNombre: nombreDeArchivo(v.acta),
  firmante: v.firmante,
  cargo: v.cargo,
  firmadaEl: v.firmada_el,
  sello: v.sello,
  selloValido: v.sello_valido,
  // Solo Restauración (RO RHF 7.2 y 10.1 u): superficie medida, porcentaje y ajuste del apoyo; null en los demás
  superficieTrabajada: numeroONulo(v.superficie_trabajada),
  superficieAsignada: numeroONulo(v.superficie_asignada),
  porcentaje: numeroONulo(v.porcentaje),
  montoFinal: numeroONulo(v.monto_final),
  conAjuste: Boolean(v.con_ajuste),
  segundaMinistracion: numeroONulo(v.segunda_ministracion),
});

// GET /verificaciones-finales/guia/: motivo = por qué todavía no se puede verificar ("" = ya se puede).
// compromisos null = los arma el frontend con el contrato del programa; Restauración los trae de Django.
const guiaVerificacionDesdeApi = (g) => ({
  programa: g.programa,
  motivo: g.motivo,
  compromisos: g.compromisos,
  superficieAsignada: numeroONulo(g.superficie_asignada),
  montoAprobado: numeroONulo(g.monto_aprobado),
  primeraMinistracion: numeroONulo(g.primera_ministracion),
  porcentajeMinimo: numeroONulo(g.porcentaje_minimo),
  fechaLimiteActividades: g.fecha_limite_actividades ?? null,
  fechaLimiteVerificacion: g.fecha_limite_verificacion ?? null,
});

// HU-5.1-01 y HU-5.3-01 · Cierre del expediente
const cierreDesdeApi = (c) => ({
  solicitud: c.solicitud,
  resultado: c.resultado,
  resultadoTexto: c.resultado_texto,
  observaciones: c.observaciones,
  cerradoEl: c.cerrado_el,
  padronEnviadoEl: c.padron_enviado_el,
});

// HU-5.4-01 y HU-5.5-01 · Certificado de graduación
const certificadoDesdeApi = (c) => ({
  solicitud: c.solicitud,
  numero: c.numero,
  generadoEl: c.generado_el,
  firmantes: c.firmantes,
  firmadoEl: c.firmado_el,
  archivoFirmadoUrl: c.archivo_firmado,
  archivoFirmadoNombre: nombreDeArchivo(c.archivo_firmado),
  fechaLimite: c.fecha_limite_entrega,
  enviadoEl: c.enviado_el,
  estado: c.estado, // GENERADO, FORMALIZADO, ENTREGADO o VENCIDO
});

// { [idSolicitud]: objeto } a partir de una lista de la API
const porSolicitud = (lista, convertir) => Object.fromEntries(lista.map((x) => [x.solicitud, convertir(x)]));

export function ProveedorAlmacen({ children }) {
  const [convocatorias, setConvocatorias] = useState([]);
  const [solicitudes, setSolicitudes] = useState([]);
  const [listados, setListados] = useState({}); // { [idConvocatoria]: listado }
  const [contratos, setContratos] = useState({}); // { [idSolicitud]: contrato de Jurídico }
  const [cargando, setCargando] = useState(true);
  const [errorConexion, setErrorConexion] = useState("");

  // Pide las convocatorias y las solicitudes al mismo tiempo (como dos fetch con Promise.all en Node)
  const recargar = useCallback(async () => {
    setCargando(true);
    try {
      const [listaConvocatorias, listaSolicitudes, listaListados, listaContratos] = await Promise.all([
        pedir("/convocatorias/"),
        pedir("/solicitudes/"),
        pedir("/listados/"),
        pedir("/contratos/"),
      ]);
      const todos = [...listaListados, ...(await importarListadosDelNavegador(listaListados))];
      const todosContratos = [...listaContratos, ...(await importarContratosDelNavegador(listaContratos))];
      setContratos(Object.fromEntries(todosContratos.map((c) => [c.solicitud, contratoDesdeApi(c)])));
      setConvocatorias(listaConvocatorias.map(convocatoriaDesdeApi));
      setSolicitudes(listaSolicitudes.map(solicitudDesdeApi));
      setListados(Object.fromEntries(todos.map((l) => [l.convocatoria, listadoDesdeApi(l)])));
      setErrorConexion("");
    } catch (error) {
      setErrorConexion(error.message);
    } finally {
      setCargando(false);
    }
  }, []);

  // Se ejecuta una vez, cuando se abre la aplicación
  useEffect(() => {
    recargar();
  }, [recargar]);

  // Reemplaza una solicitud en la lista con la versión que regresó Django
  const actualizar = (solicitudApi) => {
    const solicitud = solicitudDesdeApi(solicitudApi);
    setSolicitudes((actuales) => actuales.map((s) => (s.id === solicitud.id ? solicitud : s)));
    return solicitud;
  };

  // Guarda en el almacén el listado que regresó Django
  const ponerListado = (listadoApi) =>
    setListados((actuales) => ({ ...actuales, [listadoApi.convocatoria]: listadoDesdeApi(listadoApi) }));

  const acciones = {
    recargar,

    // HU-2.5-01 · Listado de una convocatoria (vacío si todavía no se ha capturado nada)
    leerListado: (convocatoriaId) => listados[convocatoriaId] ?? LISTADO_VACIO,

    // Borrador: techo presupuestal y montos capturados a mano
    async guardarListado(convocatoriaId, { techo, montos }) {
      const respuesta = await pedir("/listados/guardar/", {
        metodo: "POST",
        datos: { convocatoria: convocatoriaId, techo: techo === "" ? null : techo, montos },
      });
      ponerListado(respuesta);
    },

    // Dirección General · HU-1.1-01
    async publicarConvocatoria({ programa, fechaApertura, fechaClausura, reglas, archivoConvocatoria }) {
      const datos = new FormData(); // FormData porque lleva los archivos de la convocatoria
      datos.append("programa", programa);
      datos.append("fecha_apertura", fechaApertura);
      datos.append("fecha_clausura", fechaClausura);
      datos.append("archivo_convocatoria", archivoConvocatoria);
      if (reglas) datos.append("reglas_operacion", reglas);
      const creada = convocatoriaDesdeApi(await pedir("/convocatorias/", { metodo: "POST", datos }));
      setConvocatorias((actuales) => [...actuales, creada]);
      return creada;
    },

    // Solicitante · HU-1.2-01 y HU-1.3-01
    // respuestas: { campo: valor }   archivos: { campo: [File, File...] }
    // origen: "EN_LINEA" (el solicitante) o "VENTANILLA" (la captura la Delegación, HU-1.2-02)
    async registrarSolicitud(convocatoria, respuestas, archivos = {}, { origen = "EN_LINEA" } = {}) {
      // 1) Crear la solicitud con los datos (JSON)
      const cuerpo = { convocatoria: convocatoria.id, origen, datos_programa: {} };
      for (const [campo, valor] of Object.entries(respuestas)) {
        if (campo in archivos) continue; // los archivos se suben en el paso 2
        if (COLUMNAS[campo]) cuerpo[COLUMNAS[campo]] = valor;
        else cuerpo.datos_programa[campo] = valor;
      }
      const creada = await pedir("/solicitudes/", { metodo: "POST", datos: cuerpo });

      // 2) Subir cada archivo, ligado a la solicitud recién creada
      for (const [tipo, lista] of Object.entries(archivos)) {
        for (const [i, archivo] of lista.entries()) {
          const datos = new FormData();
          datos.append("solicitud", creada.id);
          datos.append("tipo", tipo);
          // Se guarda con el nombre del requisito y el folio, no con el que traía en la computadora
          datos.append("archivo", renombrarArchivo(archivo, { programa: convocatoria.programa, tipo, folio: creada.folio, numero: i + 1 }));
          await pedir("/documentos/", { metodo: "POST", datos });
        }
      }

      // 3) El registro de datos en PDF, firmado por la Ventanilla, se integra al expediente
      let solicitud = solicitudDesdeApi(await pedir(`/solicitudes/${creada.id}/`));
      try {
        const modelo = registroDatosDe({ solicitud, convocatoria, campos: camposDeConvocatoria(convocatoria) });
        const datos = new FormData();
        datos.append("solicitud", creada.id);
        datos.append("tipo", TIPO_REGISTRO_DATOS);
        datos.append("archivo", await pdfComoArchivo(modelo));
        await pedir("/documentos/", { metodo: "POST", datos });
        // 4) Volver a pedirla para tenerla completa, ya con todos sus documentos
        solicitud = solicitudDesdeApi(await pedir(`/solicitudes/${creada.id}/`));
      } catch (error) {
        // La solicitud ya quedó registrada: no se pierde por el PDF; la Ventanilla lo ve sin él
        console.error("No se integró el registro de datos al expediente:", error);
      }
      setSolicitudes((actuales) => [...actuales, solicitud]);
      return solicitud;
    },

    // Solicitante sin cuenta: abre su solicitud con el folio del acuse y el correo con que se registró.
    // Django responde 404 con el mismo mensaje si cualquiera de los dos no coincide.
    async consultarSolicitud(folio, correo) {
      const datos = { folio: folio.trim().toUpperCase(), correo: correo.trim() };
      return solicitudDesdeApi(await pedir("/solicitudes/consultar/", { metodo: "POST", datos }));
    },

    // Solicitante: atiende los faltantes dentro del plazo. Django pide el correo de la solicitud.
    // archivos: { campo: [File, ...] }. Cada campo que se manda sustituye a sus archivos anteriores.
    // Regresa la solicitud actualizada (la consulta sin cuenta la guarda en su propio estado).
    // solicitud: { programa, folio } para nombrar los archivos (la consulta sin cuenta no está en la lista)
    async reenviarDocumentacion(id, archivos = {}, correo = "", solicitud = solicitudes.find((s) => s.id === id)) {
      const datos = new FormData();
      datos.append("correo", correo);
      for (const [tipo, lista] of Object.entries(archivos)) {
        for (const [i, archivo] of lista.entries()) {
          const nuevo = solicitud
            ? renombrarArchivo(archivo, { programa: solicitud.programa, tipo, folio: solicitud.folio, numero: i + 1 })
            : archivo;
          datos.append(tipo, nuevo); // mismo nombre de campo = varios archivos
        }
      }
      return actualizar(await pedir(`/solicitudes/${id}/reenviar/`, { metodo: "POST", datos }));
    },

    // Beneficiario · RO RHF 8.1.1.2: entrega el PTRFI ajustado a la superficie asignada (PDF). Es el único documento
    // que Django recibe después del cotejo; con él, Jurídica elabora el contrato (HU-2.7-01).
    async entregarPtrfiActualizado(solicitudId, archivo) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      datos.append("tipo", "ptrfiActualizado");
      datos.append("archivo", archivo);
      await pedir("/documentos/", { metodo: "POST", datos });
      return actualizar(await pedir(`/solicitudes/${solicitudId}/`));
    },

    // Beneficiario · HU-2.9-01: sus datos bancarios (pide el token de su cuenta).
    // null si todavía no los captura (Django responde 204 sin contenido).
    async leerCuentaBancaria() {
      return cuentaBancariaDesdeApi(await pedir("/cuentas-bancarias/mia/", { conToken: true }));
    },
    // { clabe, titular, banco, estadoCuenta: File | null }. Sin archivo nuevo se conserva el anterior.
    async guardarCuentaBancaria({ clabe, titular, banco, estadoCuenta, contratoMancomunado }) {
      const datos = new FormData();
      datos.append("clabe", clabe);
      datos.append("titular", titular);
      datos.append("banco", banco);
      if (estadoCuenta) datos.append("estado_cuenta", estadoCuenta);
      if (contratoMancomunado) datos.append("contrato_mancomunado", contratoMancomunado);
      return cuentaBancariaDesdeApi(await pedir("/cuentas-bancarias/mia/", { metodo: "POST", datos, conToken: true }));
    },


    // ---------- Lista oficial (HU-2.6-01) ----------
    // Django ya regresa estos datos listos para mostrarse; solo se cambian las llaves a camelCase.
    async leerListaOficial() {
      return (await pedir("/publico/resultados/")).map((f) => ({
        folioProyecto: f.folio_proyecto, programa: f.programa, clave: f.clave, ejercicio: f.ejercicio,
        municipio: f.municipio, delegacion: f.delegacion, monto: f.monto,
      }));
    },

    // Instancia Ejecutora · HU-2.8-01: formalización del contrato.
    // { [idSolicitud]: { firmadoEl, contratoFirmadoUrl, contratoFirmadoNombre, fechaLimite, registradaEl } }
    async leerFormalizaciones() {
      const lista = await pedir("/formalizaciones/");
      return Object.fromEntries(lista.map((f) => [f.solicitud, formalizacionDesdeApi(f)]));
    },
    // HU-2.8-01 · La persona beneficiaria firma su contrato en línea (con el token de su cuenta)
    // null si todavía no se le envía el contrato
    async leerMiContrato() {
      return firmaContratoDesdeApi(await pedir("/firma-contrato/mio/", { conToken: true }));
    },
    // como: "TITULAR" (la persona beneficiaria) o "SEGUNDA" (la segunda persona beneficiaria)
    // Después de firmar se genera el PDF del contrato con su sello electrónico y se guarda en Django
    async firmarMiContrato(solicitudId, como = "TITULAR") {
      let firma = firmaContratoDesdeApi(
        await pedir("/firma-contrato/firmar/", { metodo: "POST", datos: { acepto: true, como }, conToken: true })
      );
      if (firma.modelo) {
        try {
          const datos = new FormData();
          datos.append("archivo", await pdfComoArchivo(contratoFirmadoDe(firma.modelo, firma)));
          firma = firmaContratoDesdeApi(await pedir("/firma-contrato/pdf/", { metodo: "POST", datos, conToken: true }));
        } catch (error) {
          // La firma ya quedó registrada (con su huella); solo faltó el PDF
          console.error("No se guardó el contrato firmado en PDF:", error);
        }
      }
      actualizar(await pedir(`/solicitudes/${solicitudId}/`)); // la firma queda en el historial
      return firma;
    },
    // Instancia Ejecutora: la firma en línea de la persona (null si no se ha enviado el contrato)
    async firmaContratoDe(id) {
      const respuesta = await pedir(`/formalizaciones/soportes/?solicitud=${id}`);
      return firmaContratoDesdeApi(respuesta.firma_contrato);
    },
    // Soportes: los datos bancarios que capturó el beneficiario (null si todavía no los captura)
    async soportesDeFormalizacion(id) {
      const respuesta = await pedir(`/formalizaciones/soportes/?solicitud=${id}`);
      return cuentaBancariaDesdeApi(respuesta.cuenta_bancaria);
    },
    // { firmadoEl, fechaLimite, contratoFirmado: File | null }. Al corregir, sin PDF nuevo se conserva el anterior.
    async registrarFormalizacion(id, { firmadoEl, fechaLimite, contratoFirmado, causaFirmaTardia = "" }) {
      const datos = new FormData();
      datos.append("solicitud", id);
      datos.append("causa_firma_tardia", causaFirmaTardia);
      datos.append("firmado_el", firmadoEl);
      datos.append("fecha_limite_obligaciones", fechaLimite);
      if (contratoFirmado) datos.append("contrato_firmado", contratoFirmado);
      const formalizacion = formalizacionDesdeApi(await pedir("/formalizaciones/registrar/", { metodo: "POST", datos }));
      // La nota de la formalización queda en el historial: se vuelve a pedir la solicitud para verla
      actualizar(await pedir(`/solicitudes/${id}/`));
      return formalizacion;
    },

    // ---------- Módulo 3 · Seguimiento ----------

    // Beneficiario · HU-3.1-01: sus reportes y las fechas de su contrato (con el token de su cuenta)
    // { firmadoEl, fechaLimite, reportes: [...] }
    async leerMisReportes() {
      const r = await pedir("/reportes/mios/", { conToken: true });
      return {
        firmadoEl: r.firmado_el,
        fechaLimite: r.fecha_limite_obligaciones,
        tipos: r.tipos ?? ["PERIODICO", "FINAL"], // MFS: ENTREGABLE y FINAL (RO MFS 8.2)
        reportes: r.reportes.map(reporteDesdeApi),
      };
    },
    // { tipo, periodo, actividades, archivo: File, soportes: [File] }
    async enviarReporte(solicitudId, { tipo, periodo, actividades, archivo, soportes = [] }) {
      const datos = new FormData();
      datos.append("tipo", tipo);
      datos.append("periodo", periodo ?? "");
      datos.append("actividades", actividades);
      datos.append("archivo", archivo);
      for (const soporte of soportes) datos.append("soportes", soporte); // mismo nombre = varios archivos
      const reporte = reporteDesdeApi(await pedir("/reportes/mios/", { metodo: "POST", datos, conToken: true }));
      actualizar(await pedir(`/solicitudes/${solicitudId}/`)); // la nota del envío queda en el historial
      return reporte;
    },

    // Área técnica · HU-3.2-01: bitácora (reportes) y evaluaciones de una solicitud
    async bitacoraDe(solicitudId) {
      const [reportes, inspecciones] = await Promise.all([
        pedir(`/reportes/?solicitud=${solicitudId}`),
        pedir(`/inspecciones/?solicitud=${solicitudId}`),
      ]);
      return { reportes: reportes.map(reporteDesdeApi), inspecciones: inspecciones.map(inspeccionDesdeApi) };
    },
    // Todas las evaluaciones y reportes, para el resumen de la tabla: { [idSolicitud]: { reportes, inspecciones } }
    async resumenSeguimiento() {
      const [reportes, inspecciones] = await Promise.all([pedir("/reportes/"), pedir("/inspecciones/")]);
      const resumen = {};
      const de = (id) => (resumen[id] ??= { reportes: [], inspecciones: [] });
      reportes.map(reporteDesdeApi).forEach((r) => de(r.solicitud).reportes.push(r));
      inspecciones.map(inspeccionDesdeApi).forEach((i) => de(i.solicitud).inspecciones.push(i));
      return resumen;
    },
    // { modalidad, obligacion, fecha, resultado, observaciones, formato: File | null }
    // Plantaciones (verificación final): además porcentajeEjecutado y plantaDistribuida ("true" | "false")
    async registrarInspeccion(solicitudId, { reporte, modalidad, obligacion, fecha, resultado, observaciones, formato, porcentajeEjecutado, plantaDistribuida }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      if (reporte) datos.append("reporte", reporte); // la evaluación final no lo manda: es la del informe final
      datos.append("modalidad", modalidad);
      datos.append("obligacion", obligacion);
      datos.append("fecha", fecha);
      datos.append("resultado", resultado);
      datos.append("observaciones", observaciones ?? "");
      if (formato) datos.append("formato", formato);
      if (porcentajeEjecutado !== undefined && porcentajeEjecutado !== "") datos.append("porcentaje_ejecutado", porcentajeEjecutado);
      if (plantaDistribuida) datos.append("planta_distribuida", plantaDistribuida);
      const inspeccion = inspeccionDesdeApi(await pedir("/inspecciones/", { metodo: "POST", datos }));
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return inspeccion;
    },

    // Responsable de entrega de planta · HU-3.3-01
    async leerValesPlanta() {
      return (await pedir("/vales-planta/")).map(valeDesdeApi);
    },
    // Plantaciones · Inventario del vivero (necesidad 37)
    async leerExistencias() {
      return (await pedir("/existencias-planta/")).map(existenciaDesdeApi);
    },
    // { vivero, especie, cantidad }: entrada (+) o merma (−); si la especie ya existe en ese vivero, se suma
    async moverExistencia(movimiento) {
      return existenciaDesdeApi(await pedir("/existencias-planta/", { metodo: "POST", datos: movimiento }));
    },
    // { vivero, especies, cantidad, cartaCompromiso: File | null } · en Plantaciones, existencia en lugar de vivero y especies
    async emitirVale(solicitudId, { vivero, especies, existencia, cantidad, cartaCompromiso }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      if (existencia) datos.append("existencia", existencia);
      else {
        datos.append("vivero", vivero);
        datos.append("especies", especies);
      }
      datos.append("cantidad", cantidad);
      if (cartaCompromiso) datos.append("carta_compromiso", cartaCompromiso);
      const vale = valeDesdeApi(await pedir("/vales-planta/", { metodo: "POST", datos }));
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return vale;
    },
    // { entregadoEl, cartaCompromiso: File | null }
    async entregarPlanta(vale, { entregadoEl, cartaCompromiso }) {
      const datos = new FormData();
      datos.append("entregado_el", entregadoEl);
      if (cartaCompromiso) datos.append("carta_compromiso", cartaCompromiso);
      const entregado = valeDesdeApi(await pedir(`/vales-planta/${vale.id}/entregar/`, { metodo: "POST", datos }));
      actualizar(await pedir(`/solicitudes/${vale.solicitud}/`));
      return entregado;
    },

    // ---------- Módulo 4 · Finanzas ----------

    // Todas las ministraciones (filtro opcional: "?estado=PAGADA", "?solicitud=7")
    async leerMinistraciones(filtro = "") {
      return (await pedir(`/ministraciones/${filtro}`)).map(ministracionDesdeApi);
    },
    // Comité · HU-4.1-01: esquemas que permiten las RO → [{ clave, nombre, montos: [número] }]
    async esquemasDe(solicitudId) {
      const esquemas = await pedir(`/ministraciones/esquemas/?solicitud=${solicitudId}`);
      return esquemas.map((e) => ({ ...e, montos: e.montos.map(Number) }));
    },
    async asignarEsquema(solicitudId, esquema) {
      const creadas = await pedir("/ministraciones/asignar/", { metodo: "POST", datos: { solicitud: solicitudId, esquema } });
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return creadas.map(ministracionDesdeApi);
    },
    // Área Responsable del Programa (solicitud de pago) · HU-4.1-02: { tipo, archivo: File }
    async subirSoporteMinistracion(ministracion, { tipo, archivo }) {
      const datos = new FormData();
      datos.append("tipo", tipo);
      datos.append("archivo", archivo);
      return ministracionDesdeApi(await pedir(`/ministraciones/${ministracion.id}/soportes/`, { metodo: "POST", datos }));
    },
    async turnarMinistracion(ministracion) {
      const turnada = ministracionDesdeApi(await pedir(`/ministraciones/${ministracion.id}/turnar/`, { metodo: "POST" }));
      actualizar(await pedir(`/solicitudes/${ministracion.solicitud}/`));
      return turnada;
    },
    // Finanzas · HU-4.1-03: { formaPago, importe, referencia, pagadaEl, comprobante: File }
    async registrarPago(ministracion, { formaPago, importe, referencia, pagadaEl, comprobante, justificacionCheque, vistoBuenoCheque }) {
      const datos = new FormData();
      datos.append("forma_pago", formaPago);
      datos.append("importe", importe);
      datos.append("referencia", referencia.trim());
      datos.append("pagada_el", pagadaEl);
      datos.append("comprobante", comprobante);
      if (formaPago === "CHEQUE" && justificacionCheque) datos.append("justificacion_cheque", justificacionCheque.trim());
      if (formaPago === "CHEQUE" && vistoBuenoCheque) datos.append("visto_bueno_cheque", vistoBuenoCheque);
      const respuesta = await pedir(`/ministraciones/${ministracion.id}/pagar/`, { metodo: "POST", datos });
      actualizar(await pedir(`/solicitudes/${ministracion.solicitud}/`));
      // Django avisa a la persona por correo en automático; correoEnviado dice si salió
      return { ...ministracionDesdeApi(respuesta), correoEnviado: respuesta.correo_enviado };
    },
    // Ventanilla · HU-4.1-04: Django manda el correo a la persona beneficiaria
    async notificarPago(ministracion) {
      const notificada = ministracionDesdeApi(await pedir(`/ministraciones/${ministracion.id}/notificar/`, { metodo: "POST" }));
      actualizar(await pedir(`/solicitudes/${ministracion.solicitud}/`));
      return notificada;
    },

    // Comité · N9 (RO 8.1.9): suspensiones y bajas · N21 (RO 10.2): sustituciones
    async leerSanciones() {
      return (await pedir("/sanciones/")).map(sancionDesdeApi);
    },
    // { tipo, causa, motivo, hasta, determinacion: File }. La baja cambia el estado: se vuelve a pedir la solicitud.
    async registrarSancion(solicitudId, { tipo, causa, motivo, hasta, determinacion }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      datos.append("tipo", tipo);
      datos.append("causa", causa);
      datos.append("motivo", motivo);
      if (hasta) datos.append("hasta", hasta);
      if (determinacion) datos.append("determinacion", determinacion);
      const sancion = sancionDesdeApi(await pedir("/sanciones/", { metodo: "POST", datos }));
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return sancion;
    },
    async levantarSancion(id, nota) {
      return sancionDesdeApi(await pedir(`/sanciones/${id}/levantar/`, { metodo: "POST", datos: { nota } }));
    },
    async leerSustituciones() {
      return (await pedir("/sustituciones/")).map(sustitucionDesdeApi);
    },
    // SEGUNDA { sale, nuevaTitular, acuerdo } · LISTA_ESPERA { sale, entra, monto, acuerdo }
    async registrarSustitucion({ tipo, sale, entra, nuevaTitular, monto, acuerdo }) {
      const datos = new FormData();
      datos.append("tipo", tipo);
      datos.append("sale", sale);
      if (entra) datos.append("entra", entra);
      if (nuevaTitular) datos.append("nueva_titular", nuevaTitular);
      if (monto) datos.append("monto", monto);
      if (acuerdo) datos.append("acuerdo", acuerdo);
      const sustitucion = sustitucionDesdeApi(await pedir("/sustituciones/", { metodo: "POST", datos }));
      await recargar(); // la que entra ahora es beneficiaria y tiene folio de proyecto
      return sustitucion;
    },

    // Unidad Jurídica · HU-4.2-01
    async leerReintegros() {
      return (await pedir("/reintegros/")).map(reintegroDesdeApi);
    },
    // { causa, motivo, importe, banco, clabe, titular, bloqueo, determinacion: File | null, soportes: [File] }
    // Regresa el reintegro con correoEnviado (false si el correo no salió; el reintegro sí quedó guardado)
    // Planta sin plantar: plantas y precioPlanta en lugar del importe (lo calcula Django)
    async registrarReintegro(solicitudId, { causa, motivo, importe, plantas, precioPlanta, banco, clabe, titular, bloqueo, determinacion, soportes }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      datos.append("causa", causa);
      datos.append("motivo", motivo.trim());
      if (causa === "PLANTA_SIN_PLANTAR") {
        datos.append("plantas_no_establecidas", plantas);
        datos.append("precio_planta", precioPlanta);
      } else datos.append("importe", importe);
      datos.append("banco", banco.trim());
      datos.append("clabe", clabe.trim());
      datos.append("titular", titular.trim());
      datos.append("bloqueo", bloqueo ? "true" : "false");
      if (determinacion) datos.append("determinacion", determinacion);
      for (const soporte of soportes) datos.append("soportes", soporte); // mismo nombre = varios archivos
      const respuesta = await pedir("/reintegros/", { metodo: "POST", datos });
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return { ...reintegroDesdeApi(respuesta), correoEnviado: respuesta.correo_enviado };
    },
    // HU-4.2-01 · Devolución y salida del Listado de Personas Beneficiarias Incumplidas (RO PS 8.1.9).
    //   paso: "devolucion" { devuelto_el, comprobante } · "solicitar-exclusion" { escrito } ·
    //         "resolver-exclusion" { aprobada, acuerdo }
    async seguirReintegro(reintegroId, paso, campos) {
      const datos = new FormData();
      for (const [nombre, valor] of Object.entries(campos)) datos.append(nombre, valor);
      const respuesta = await pedir(`/reintegros/${reintegroId}/${paso}/`, { metodo: "POST", datos });
      actualizar(await pedir(`/solicitudes/${respuesta.solicitud}/`));
      return reintegroDesdeApi(respuesta);
    },
    // Beneficiario: sus ministraciones (pagadas y por pagar) con comprobante y documentos (con el token de su cuenta)
    async leerMisPagos() {
      return (await pedir("/ministraciones/mias/", { conToken: true })).map(ministracionDesdeApi);
    },
    // Beneficiario: contesta si recibió el pago. Con "no" se manda una nota de qué pasó.
    async confirmarPago(ministracion, recibida, nota = "") {
      const m = await pedir(`/ministraciones/${ministracion.id}/confirmar/`, { metodo: "POST", datos: { recibida, nota }, conToken: true });
      actualizar(await pedir(`/solicitudes/${ministracion.solicitud}/`));
      return ministracionDesdeApi(m);
    },
    // Beneficiario · HU-4.2-02: sus requerimientos de reintegro (con el token de su cuenta)
    async leerMisReintegros() {
      return (await pedir("/reintegros/mios/", { conToken: true })).map(reintegroDesdeApi);
    },

    // Delegación Regional · HU-2.1-01
    async aceptarSolicitud(id) {
      actualizar(await pedir(`/expedientes/${id}/aceptar/`, { metodo: "POST" }));
    },
    // notificar = true → Django manda por correo los faltantes al solicitante
    async rechazarSolicitud(id, faltantes, notificar = false) {
      const respuesta = await pedir(`/expedientes/${id}/rechazar/`, { metodo: "POST", datos: { faltantes, notificar } });
      const solicitud = actualizar(respuesta);
      return {
        limite: solicitud.limiteSubsanacion, // Django calcula el plazo (5 días hábiles)
        correoEnviado: respuesta.correo_enviado, // true, false (falló el envío) o undefined (no se pidió)
        correo: solicitud.correo,
      };
    },

    // Comité · HU-2.5-01: las aprobadas del listado definitivo pasan a BENEFICIARIO en la base
    //   definitivo: { techo, comprometido, disponible, filas, aprobadas: [{ solicitud: id, folio_proyecto, monto }] }
    // Django guarda la foto del listado y le manda a cada beneficiaria un correo con su folio para crear
    // su cuenta. Regresa los folios a los que no les llegó el correo (servidor de correo caído).
    async aprobarListado(convocatoriaId, definitivo) {
      const respuesta = await pedir("/listados/aprobar/", {
        metodo: "POST",
        datos: { convocatoria: convocatoriaId, ...definitivo },
      });
      respuesta.solicitudes.forEach(actualizar);
      ponerListado(respuesta.listado);
      return { sinCorreo: respuesta.sin_correo };
    },

    // RO 9.4.1 · Quiénes integran el Comité del programa y cuántos dan quórum (para la lista de asistencia)
    leerComite: (programa) => pedir(`/listados/comite/?programa=${encodeURIComponent(programa)}`),

    // RO 9.4.2 · Registra quién firmó el acta de la sesión
    async firmarActa(convocatoriaId, claves) {
      ponerListado(await pedir("/listados/firmar-acta/", { metodo: "POST", datos: { convocatoria: convocatoriaId, claves } }));
    },

    // Reabrir: el listado vuelve a borrador y las beneficiarias regresan a "Jurídico favorable"
    async reabrirListado(convocatoriaId) {
      const respuesta = await pedir("/listados/reabrir/", { metodo: "POST", datos: { convocatoria: convocatoriaId } });
      respuesta.solicitudes.forEach(actualizar);
      ponerListado(respuesta.listado);
    },

    // Unidad Jurídica · HU-2.7-01: genera (o vuelve a generar) el contrato con la superficie y el fundamento
    async generarContrato(solicitudId, { superficie, fundamento }) {
      const c = await pedir("/contratos/generar/", {
        metodo: "POST",
        datos: { solicitud: solicitudId, superficie, fundamento },
      });
      setContratos((actuales) => ({ ...actuales, [solicitudId]: contratoDesdeApi(c) }));
    },

    // validado = true lo deja listo para formalización; false le quita la validación para corregirlo
    async cambiarValidacionContrato(solicitudId, validado) {
      const c = await pedir("/contratos/validar/", { metodo: "POST", datos: { solicitud: solicitudId, validado } });
      setContratos((actuales) => ({ ...actuales, [solicitudId]: contratoDesdeApi(c) }));
    },

    // Comité · HU-2.7-01: manda el contrato (PDF) al correo del beneficiario con la notificación de alta
    // modelo: el documento con el que se generó el PDF; se guarda para generarlo firmado cuando la persona firme
    async enviarContrato(id, archivo, numero, folioProyecto, modelo = null) {
      const datos = new FormData();
      datos.append("contrato", archivo);
      if (modelo) datos.append("modelo", JSON.stringify(modelo));
      datos.append("numero", numero);
      datos.append("folio_proyecto", folioProyecto);
      return actualizar(await pedir(`/expedientes/${id}/enviar-contrato/`, { metodo: "POST", datos }));
    },

    // Unidad Jurídica · HU-2.4-01
    // evaluacion: lista de requisitos legales de Restauración { JURIDICA: { e: true, ... } } (los demás programas: {})
    async dictaminar(id, favorable, observaciones = "", evaluacion = {}) {
      await pedir("/dictamenes/", {
        metodo: "POST",
        datos: { solicitud: id, tipo: "JURIDICO", resultado: favorable ? "FAVORABLE" : "DESFAVORABLE", observaciones, evaluacion },
      });
      actualizar(await pedir(`/solicitudes/${id}/`)); // el dictamen cambió el estado: se pide de nuevo
    },

    // Área Técnica · HU-2.3-01: tablas de criterios, superficie del polígono y sobreposiciones (no guarda nada)
    evaluacionTecnica(id) {
      return pedir(`/dictamenes/evaluacion-tecnica/?solicitud=${id}`);
    },
    // HU-2.3-01: hectáreas de un área dibujada en el mapa (PostGIS, EPSG 6372) → { hectareas, dentro_del_predio }
    medirArea(id, area) {
      return pedir("/dictamenes/medir-area/", { metodo: "POST", datos: { solicitud: id, area } });
    },
    // Emite el dictamen técnico. evaluacion: { ETF: { "1": true, "2": false, ... } }
    async dictaminarTecnico(id, { favorable, superficieArbolada, evaluacion, observaciones = "", areaTrazada = null }) {
      const dictamen = await pedir("/dictamenes/", {
        metodo: "POST",
        datos: {
          solicitud: id,
          tipo: "TECNICO",
          resultado: favorable ? "FAVORABLE" : "DESFAVORABLE",
          superficie_arbolada: superficieArbolada === "" ? null : superficieArbolada,
          evaluacion,
          observaciones,
          area_trazada: areaTrazada, // lo dibujado en el mapa (o null); la persona solicitante lo verá
        },
      });
      actualizar(await pedir(`/solicitudes/${id}/`)); // pudo cambiar el estado (factible o no factible)
      return dictamen; // trae el puntaje calculado por Django
    },

    // Dictamen jurídico ya emitido de una solicitud (para generar su PDF). null si no tiene.
    async dictamenJuridicoDe(id) {
      const dictamenes = await pedir(`/dictamenes/?solicitud=${id}&tipo=JURIDICO`);
      return dictamenes[0] ?? null; // la API los ordena del más reciente al más antiguo
    },
    async dictamenTecnicoDe(id) {
      const dictamenes = await pedir(`/dictamenes/?solicitud=${id}&tipo=TECNICO`);
      return dictamenes[0] ?? null;
    },

    // ---------- Restauración Hidrológico-Forestal ----------

    // Ventanilla · HU-2.1-01: venció la subsanación sin respuesta → la solicitud se desecha (RO RHF 8.1.1.2)
    async desecharSolicitud(id) {
      return actualizar(await pedir(`/expedientes/${id}/desechar/`, { metodo: "POST" }));
    },

    // Unidad Jurídica · HU-2.4-01: lista de requisitos legales (vacía en los programas que no la tienen)
    evaluacionJuridica(id) {
      return pedir(`/dictamenes/evaluacion-juridica/?solicitud=${id}`);
    },

    // Delegación Regional (visita de campo) · HU-2.2-01: lo que pidió, la lista de campo y el diagnóstico si ya existe
    async diagnosticoDe(id) {
      const [guia, registrados] = await Promise.all([
        pedir(`/diagnosticos/guia/?solicitud=${id}`),
        pedir(`/diagnosticos/?solicitud=${id}`),
      ]);
      return { guia, diagnostico: registrados[0] ?? null };
    },
    async leerDiagnosticos() {
      return pedir("/diagnosticos/");
    },
    // Plantaciones · Agenda de visitas técnicas (necesidad 11): { fecha, hora, lugar, tecnico }
    async leerVisitas() {
      return pedir("/diagnosticos/visitas/");
    },
    async programarVisita(solicitud, cita) {
      const visita = await pedir("/diagnosticos/programar/", { metodo: "POST", datos: { solicitud, ...cita } });
      actualizar(await pedir(`/solicitudes/${solicitud}/`));
      return visita;
    },
    // Unidad Jurídica · HU-2.7-01 (RHF): superficie verificada en campo, la que asienta el contrato (RO RHF 8.1.7 g)
    async superficieVerificada(id) {
      const [diagnostico] = await pedir(`/diagnosticos/?solicitud=${id}`);
      return diagnostico ? Number(diagnostico.superficie_verificada) : null;
    },
    // datos: { fechaVisita, tecnico, zonaClimatica, tipoVegetacion, coberturaArborea, sobrevivencia,
    //          observaciones, respuestas, superficies, archivoPoligono: File|null, fotos: [File] }
    async registrarDiagnostico(id, d) {
      const datos = new FormData();
      datos.append("solicitud", id);
      datos.append("fecha_visita", d.fechaVisita);
      datos.append("tecnico", d.tecnico);
      datos.append("zona_climatica", d.zonaClimatica);
      datos.append("tipo_vegetacion", d.tipoVegetacion);
      datos.append("cobertura_arborea", d.coberturaArborea);
      if (d.sobrevivencia !== "" && d.sobrevivencia !== null) datos.append("sobrevivencia", d.sobrevivencia);
      if (d.acuerdoSobrevivencia) datos.append("acuerdo_sobrevivencia", d.acuerdoSobrevivencia);
      datos.append("observaciones", d.observaciones ?? "");
      datos.append("desviaciones", d.desviaciones ?? "");
      datos.append("respuestas", JSON.stringify(d.respuestas)); // multipart no manda objetos: va como texto JSON
      datos.append("superficies", JSON.stringify(d.superficies));
      if (d.archivoPoligono) datos.append("archivo_poligono", d.archivoPoligono);
      for (const foto of d.fotos ?? []) datos.append("fotos", foto);
      const diagnostico = await pedir("/diagnosticos/registrar/", { metodo: "POST", datos });
      actualizar(await pedir(`/solicitudes/${id}/`)); // cambia el polígono, el monto y el historial
      return diagnostico;
    },


    // Comité · HU-2.5-01: criterios de priorización de una solicitud (RO 8.1.2)
    // → { regla, explicacion, criterios: [{ clave, texto, opciones: [{ valor, etiqueta, puntos }] }],
    //     respuestas, sugeridas, puntaje, maximo }
    async criteriosDePrioridad(solicitudId) {
      return pedir(`/priorizaciones/criterios/?solicitud=${solicitudId}`);
    },
    async evaluarPrioridad(solicitudId, respuestas) {
      const detalle = await pedir("/priorizaciones/evaluar/", { metodo: "POST", datos: { solicitud: solicitudId, respuestas } });
      actualizar(await pedir(`/solicitudes/${solicitudId}/`)); // trae el puntaje nuevo: el listado se reordena solo
      return detalle;
    },

    // ---------- Módulo 5 · Cierre ----------

    // Delegación · HU-5.2-01: { [idSolicitud]: verificación }
    async leerVerificacionesFinales() {
      return porSolicitud(await pedir("/verificaciones-finales/"), verificacionDesdeApi);
    },
    // Qué falta para la visita final y, en Restauración, compromisos, superficie asignada y plazos (RO RHF 10.1 t)
    async leerGuiaVerificacion(solicitudId) {
      return guiaVerificacionDesdeApi(await pedir(`/verificaciones-finales/guia/?solicitud=${solicitudId}`));
    },
    // { fecha, compromisos: [{ texto, cumplido }], resultado, observaciones, firmante, cargo, acta: File | null,
    //   superficieTrabajada (solo Restauración) }
    async firmarVerificacionFinal(solicitudId, { fecha, compromisos, resultado, observaciones, firmante, cargo, acta, superficieTrabajada }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      datos.append("fecha", fecha);
      datos.append("compromisos", JSON.stringify(compromisos)); // en multipart el JSON viaja como texto
      datos.append("resultado", resultado);
      datos.append("observaciones", observaciones ?? "");
      datos.append("firmante", firmante);
      datos.append("cargo", cargo);
      if (acta) datos.append("acta", acta);
      if (superficieTrabajada !== undefined && superficieTrabajada !== null && superficieTrabajada !== "") {
        datos.append("superficie_trabajada", superficieTrabajada);
      }
      const verificacion = verificacionDesdeApi(await pedir("/verificaciones-finales/firmar/", { metodo: "POST", datos }));
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return verificacion;
    },

    // Instancia Ejecutora · HU-5.1-01: cierres, verificaciones y certificados de una sola vez
    // → { cierres: {id: ...}, verificaciones: {id: ...}, certificados: {id: ...} }
    async leerCierre() {
      const [cierres, verificaciones, certificados] = await Promise.all([
        pedir("/cierres/"), pedir("/verificaciones-finales/"), pedir("/certificados/"),
      ]);
      return {
        cierres: porSolicitud(cierres, cierreDesdeApi),
        verificaciones: porSolicitud(verificaciones, verificacionDesdeApi),
        certificados: porSolicitud(certificados, certificadoDesdeApi),
      };
    },
    // [{ etapa, documento, listo, detalle }]
    // HU-5.1-01 · Todos los archivos de la persona, de la solicitud al cierre. Los de la solicitud se nombran con su
    // requisito y el folio, igual que en Recepción. solicitud: { id, programa, folio }
    async documentosDeExpediente(solicitud) {
      const lista = await pedir(`/cierres/documentos/?solicitud=${solicitud.id}`);
      const cuantos = {};
      return lista.map((d) => {
        if (!d.tipo) return { ...d, extension: d.nombre.split(".").pop().toLowerCase() };
        cuantos[d.tipo] = (cuantos[d.tipo] ?? 0) + 1;
        const nombre = nombreDocumento({ programa: solicitud.programa, tipo: d.tipo, folio: solicitud.folio, original: d.nombre, numero: cuantos[d.tipo] });
        return {
          ...d,
          documento: etiquetaDeDocumento(solicitud.programa, d.tipo),
          nombre,
          extension: d.nombre.split(".").pop().toLowerCase(),
        };
      });
    },
    async expedienteDe(solicitudId) {
      return pedir(`/cierres/expediente/?solicitud=${solicitudId}`);
    },
    async cerrarExpediente(solicitudId, { resultado, observaciones }) {
      const cierre = cierreDesdeApi(
        await pedir("/cierres/cerrar/", { metodo: "POST", datos: { solicitud: solicitudId, resultado, observaciones } })
      );
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return cierre;
    },
    // Informe de cumplimiento por programa y ejercicio fiscal (lo calcula Django)
    async leerInformeCierre() {
      return pedir("/cierres/informe/");
    },
    // HU-5.3-01: registra que esas solicitudes ya se exportaron al Padrón Único
    async registrarEnvioPadron(ids) {
      return (await pedir("/cierres/padron/", { metodo: "POST", datos: { solicitudes: ids } })).map(cierreDesdeApi);
    },

    // HU-5.4-01 y HU-5.5-01 · Certificado de graduación
    async generarCertificado(solicitudId) {
      return certificadoDesdeApi(await pedir("/certificados/generar/", { metodo: "POST", datos: { solicitud: solicitudId } }));
    },
    // { firmantes, firmadoEl, archivoFirmado: File | null }. Al corregir, sin PDF nuevo se conserva el anterior.
    async formalizarCertificado(solicitudId, { firmantes, firmadoEl, archivoFirmado }) {
      const datos = new FormData();
      datos.append("solicitud", solicitudId);
      datos.append("firmantes", firmantes);
      datos.append("firmado_el", firmadoEl);
      if (archivoFirmado) datos.append("archivo_firmado", archivoFirmado);
      return certificadoDesdeApi(await pedir("/certificados/formalizar/", { metodo: "POST", datos }));
    },
    async enviarCertificado(solicitudId) {
      const certificado = certificadoDesdeApi(
        await pedir("/certificados/enviar/", { metodo: "POST", datos: { solicitud: solicitudId } })
      );
      actualizar(await pedir(`/solicitudes/${solicitudId}/`));
      return certificado;
    },
  };

  return (
    <Contexto.Provider value={{ convocatorias, solicitudes, contratos, cargando, errorConexion, ...acciones }}>
      {children}
    </Contexto.Provider>
  );
}

export const useAlmacen = () => useContext(Contexto);
