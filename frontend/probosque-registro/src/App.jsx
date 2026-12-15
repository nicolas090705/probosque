import { useState } from "react";
import { HashRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { CONCEPTOS, ESTADOS, ESTADO_CORTO, ETIQUETA_ESTADO, TONO_ESTADO, nombrePrograma, normalizarProgramaId } from "./datos/catalogos";
import { camposDeConvocatoria, etiquetaCompleta, formatearRespuesta, formularioDePrograma } from "./datos/camposFormulario";
import { INICIO_DE_ROL, ROLES, ROLES_EXPEDIENTE, descripcionDeUsuario, seccionesDe } from "./datos/usuarios";
import { ProveedorAlmacen, useAlmacen } from "./estado/Almacen";
import { ProveedorSesion, useSesion } from "./estado/Sesion";
import EnlaceUbicacion from "./componentes/EnlaceUbicacion";
import Convocatorias from "./paginas/Convocatorias";
import Documento from "./paginas/Documento";
import Estatus from "./paginas/Estatus";
import ConsultaFolio from "./paginas/ConsultaFolio";
import Formalizacion from "./paginas/Formalizacion";
import Ingreso from "./paginas/Ingreso";
import RegistrarBeneficiario from "./paginas/RegistrarBeneficiario";
import Listados from "./paginas/Listados";
import ContratosAdhesion from "./paginas/ContratosAdhesion";
import Beneficiarios from "./paginas/Beneficiarios";
import Contratos from "./paginas/Contratos";
import Resultados from "./paginas/Resultados";
import Seguimiento from "./paginas/Seguimiento";
import EntregaPlanta from "./paginas/EntregaPlanta";
import Ministraciones from "./paginas/Ministraciones";
import SolicitudesCheque from "./paginas/SolicitudesCheque";
import Pagos from "./paginas/Pagos";
import OficiosPago from "./paginas/OficiosPago";
import PagosDisponibles from "./paginas/PagosDisponibles";
import Reintegros from "./paginas/Reintegros";
import Sanciones from "./paginas/Sanciones";
import VerificacionFinal from "./paginas/VerificacionFinal";
import CierreExpedientes from "./paginas/CierreExpedientes";
import PadronUnico from "./paginas/PadronUnico";
import Certificados from "./paginas/Certificados";
import DiagnosticoCampo from "./paginas/DiagnosticoCampo";
import ListaOficial from "./paginas/ListaOficial";
import Nomina from "./paginas/Nomina";
import Expediente from "./paginas/Expediente";
import Expedientes from "./paginas/Expedientes";
import { diferenciaSuperficie } from "./utilidades/resultados";
import { apoyoDe, estadoConvocatoria, fechaLarga, hoyISO, pesos, solicitudDelMismoPredio } from "./utilidades/reglas";
import DictamenTecnico from "./vistas/DictamenTecnico";
import EmisionDictamenes from "./vistas/EmisionDictamenes";
import PublicacionConvocatorias from "./vistas/PublicacionConvocatorias";
import RecepcionSolicitudes from "./vistas/RecepcionSolicitudes";
import RegistroConvocatoria from "./vistas/RegistroConvocatoria";
import "./App.css";

// Cada "Ruta..." conecta una vista con el almacén: la vista solo dibuja y avisa.

// Aviso de error o de "enviando..." arriba de una pantalla
const Aviso = ({ texto }) =>
  texto ? <p className="app-aviso app-aviso--suelto" role="status">{texto}</p> : null;

// Ruta protegida: solo entra quien inició sesión con uno de los roles permitidos.
// Sin sesión manda a "Ingresar" (y recuerda a dónde iba); con otro rol avisa que no tiene acceso.
function Protegida({ roles, children }) {
  const { usuario } = useSesion();
  const ubicacion = useLocation();
  if (!usuario) {
    const volver = encodeURIComponent(ubicacion.pathname + ubicacion.search);
    return <Navigate to={`/ingresar?volver=${volver}`} replace />;
  }
  if (!roles.includes(usuario.rol)) {
    return (
      <div className="app-pagina app-pagina--angosta">
        <h1 className="app-titulo">Sin acceso</h1>
        <p className="app-vacio">
          Esta pantalla no corresponde a tu cuenta ({descripcionDeUsuario(usuario)}). Usa las secciones de la
          barra superior o cierra sesión para entrar con otra cuenta.
        </p>
        <p>
          <Link className="app-boton app-boton--primario" to={INICIO_DE_ROL[usuario.rol]} replace>
            Ir a mi inicio
          </Link>
        </p>
      </div>
    );
  }
  return children;
}

// Mi estatus: sin sesión se consulta con folio + correo (subsanar no pide cuenta);
// con la cuenta de beneficiario se ven "Mis solicitudes".
function RutaEstatus() {
  const { usuario } = useSesion();
  if (!usuario) return <ConsultaFolio />;
  return <Protegida roles={[ROLES.SOLICITANTE]}><Estatus /></Protegida>;
}

function RutaPublicar() {
  const { publicarConvocatoria } = useAlmacen();
  const navegar = useNavigate();
  const [aviso, setAviso] = useState("");
  return (
    <>
      <Aviso texto={aviso} />
      <PublicacionConvocatorias
        onVolver={() => navegar("/")}
        onPublicar={async (formData) => {
          setAviso("Publicando convocatoria...");
          try {
            await publicarConvocatoria({
              programa: formData.get("programa"),
              fechaApertura: formData.get("fechaApertura"),
              fechaClausura: formData.get("fechaClausura"),
              reglas: formData.get("reglas"), // el archivo completo: Django lo guarda en media/
              archivoConvocatoria: formData.get("archivoConvocatoria"),
            });
            navegar("/");
          } catch (error) {
            setAviso(`No se publicó: ${error.message}`);
          }
        }}
      />
    </>
  );
}

// HU-1.2-01 (en línea) y HU-1.2-02 (ventanilla): el mismo formulario; con `ventanilla` lo captura la Delegación
function RutaRegistro({ ventanilla = false }) {
  const { id } = useParams();
  const { convocatorias, solicitudes, cargando, registrarSolicitud } = useAlmacen();
  const navegar = useNavigate();
  const [aviso, setAviso] = useState(
    ventanilla ? "Captura en ventanilla: llena la solicitud con los datos y documentos que entrega la persona; al terminar imprímele su acuse con el folio." : ""
  );
  const [enviando, setEnviando] = useState(false);
  const convocatoria = convocatorias.find((c) => c.id === Number(id));

  if (cargando) return <Aviso texto="Cargando convocatoria..." />;
  if (!convocatoria || estadoConvocatoria(convocatoria) !== "abierta") {
    return <Navigate to="/" replace />;
  }

  return (
    <>
      <Aviso texto={aviso} />
      <RegistroConvocatoria
        nombrePrograma={nombrePrograma(convocatoria.programa)}
        formato={formularioDePrograma(convocatoria.programa)?.nombre}
        validarPredio={(respuestas) =>
          solicitudDelMismoPredio(solicitudes, convocatoria.id, respuestas.Nombre_predio, respuestas.Municipio_predio)
            ? "Este predio ya tiene una solicitud registrada en esta convocatoria. Un predio no se puede registrar dos veces."
            : ""
        }
        campos={camposDeConvocatoria(convocatoria)}
        conConceptos={normalizarProgramaId(convocatoria.programa) === "plantaciones"}
        onRegresar={() => navegar(ventanilla ? "/recepcion" : "/")}
        onFinalizar={async (respuestas, archivos) => {
          if (enviando) return; // evita registrar dos veces si se da doble clic
          setEnviando(true);
          setAviso("Enviando solicitud y documentos...");
          try {
            const solicitud = await registrarSolicitud(convocatoria, respuestas, archivos, {
              origen: ventanilla ? "VENTANILLA" : "EN_LINEA",
            });
            navegar(`/acuse/${solicitud.folio}?nuevo=1`); // el acuse con folio es el comprobante del registro
          } catch (error) {
            setAviso(`No se registró: ${error.message}`);
            window.scrollTo(0, 0);
          } finally {
            setEnviando(false);
          }
        }}
      />
    </>
  );
}

const respuestasDe = (solicitud) => solicitud.respuestas ?? solicitud;

const nombreCompleto = (solicitud, convocatorias) => {
  const respuestas = respuestasDe(solicitud);
  const nombre = [
    respuestas.nombres,
    respuestas.apellidos,
    respuestas.segundoApellido,
  ].filter(Boolean).join(" ");
  if (nombre) return nombre;
  const convocatoria = convocatorias.find((c) => c.id === solicitud.convocatoriaId);
  const campoInicial = camposDeConvocatoria(convocatoria).find(
    (campo) => campo.tipo !== "file" && campo.tipo !== "checkbox" && respuestas[campo.id]
  );
  return campoInicial
    ? `${campoInicial.etiqueta}: ${formatearRespuesta(campoInicial, respuestas[campoInicial.id])}`
    : solicitud.folio;
};

// Lo que las bandejas muestran del estado de un expediente: píldora corta, texto largo y color
const estadoDe = (s) => ({
  etiquetaEstado: ESTADO_CORTO[s.estado],
  estadoLargo: ETIQUETA_ESTADO[s.estado],
  tono: TONO_ESTADO[s.estado],
});

function RutaRecepcion() {
  const { solicitudes: todas, convocatorias, aceptarSolicitud, rechazarSolicitud, desecharSolicitud } = useAlmacen();
  const abiertas = convocatorias.filter((c) => estadoConvocatoria(c) === "abierta");
  const [convocatoriaVentanilla, setConvocatoriaVentanilla] = useState("");
  const navegar = useNavigate();
  const { usuario } = useSesion();
  const [aviso, setAviso] = useState("");
  // Cada ventanilla solo ve los expedientes de los municipios que atiende su delegación
  const solicitudes = todas.filter((s) => s.delegacion === usuario.delegacion);

  const prepararSolicitud = (s) => {
    const convocatoria = convocatorias.find((c) => c.id === s.convocatoriaId);
    const respuestas = respuestasDe(s);
    const apoyo = apoyoDe(s);
    const diferencia = diferenciaSuperficie(s);
    return {
      id: s.id,
      folio: s.folio,
      nombre: nombreCompleto(s, convocatorias),
      programa: convocatoria ? nombrePrograma(convocatoria.programa) : "",
      ...estadoDe(s),
      poligono: s.poligono,
      documentos: s.documentos,
      limiteTexto: s.limiteSubsanacion ? fechaLarga(s.limiteSubsanacion) : "la fecha que se defina",
      plazoVencido: Boolean(s.limiteSubsanacion) && hoyISO() > s.limiteSubsanacion,
      detalles: [
        ["Acuse de recepción", <Link key="acuse" to={`/acuse/${s.folio}`}>Ver acuse (PDF)</Link>],
        ["Solicitud llena", <Link key="copia" to={`/copia-solicitud/${s.folio}`}>Ver copia de la solicitud (PDF)</Link>],
        ["Registrada el", fechaLarga(s.registradaEl)],
        ["Medio de registro", s.origen === "VENTANILLA" ? "Ventanilla de la Delegación" : "En línea"],
        ["Notificar faltantes a más tardar", fechaLarga(s.limiteAvisoFaltantes)], // N5: 10 días naturales
        ["Ubicación del predio", <EnlaceUbicacion key="ubicacion" ubicacion={s.ubicacion} />],
        ...(diferencia
          ? [["Polígono contra lo declarado", diferencia.fuera ? (
              <span key="sup" className="app-texto-alerta">
                ⚠ {diferencia.texto} Si no corresponde, marca el archivo del polígono como incorrecto para pedir que lo
                corrija (RO 8.1.1.2: 5 días hábiles).
              </span>
            ) : diferencia.texto]]
          : []),
        ...camposDeConvocatoria(convocatoria)
          .filter((campo) => campo.tipo !== "file") // los archivos van en la lista de documentos
          .map((campo) => [
            etiquetaCompleta(campo),
            formatearRespuesta(campo, respuestas[campo.id]),
          ])
          .filter(([, valor]) => valor),
        ...(apoyo ? [["Apoyo calculado", apoyo.total > 0 ? pesos(apoyo.total) : "Solo planta"]] : []),
      ],
    };
  };

  const pendientes = solicitudes
    .filter((s) => s.estado === ESTADOS.RECIBIDA)
    .map(prepararSolicitud);
  const enSubsanacion = solicitudes
    .filter((s) => s.estado === ESTADOS.SUBSANACION)
    .map(prepararSolicitud);
  const atendidas = solicitudes
    .filter((s) => s.estado !== ESTADOS.RECIBIDA && s.estado !== ESTADOS.SUBSANACION)
    .map(prepararSolicitud);

  const folioDe = (id) => solicitudes.find((s) => s.id === id)?.folio;

  return (
    <>
      {aviso && <p className="app-aviso app-aviso--suelto" role="status">{aviso}</p>}
      {/* HU-1.2-02: quien llega en persona entrega sus papeles y la ventanilla captura la solicitud por él */}
      {abiertas.length > 0 && (
        <form
          className="app-ventanilla"
          onSubmit={(e) => {
            e.preventDefault();
            if (convocatoriaVentanilla) navegar(`/recepcion/registrar/${convocatoriaVentanilla}`);
          }}
        >
          <label htmlFor="ventanilla-convocatoria"><strong>Registrar en ventanilla</strong></label>
          <select
            id="ventanilla-convocatoria"
            value={convocatoriaVentanilla}
            onChange={(e) => setConvocatoriaVentanilla(e.target.value)}
          >
            <option value="">Elige la convocatoria…</option>
            {abiertas.map((c) => (
              <option key={c.id} value={c.id}>
                {nombrePrograma(c.programa)} · cierra el {fechaLarga(c.fechaClausura)}
              </option>
            ))}
          </select>
          <button type="submit" className="ps-boton" disabled={!convocatoriaVentanilla}>Capturar solicitud</button>
        </form>
      )}
      <RecepcionSolicitudes
        delegacion={usuario.delegacion}
        solicitudes={pendientes}
        enSubsanacion={enSubsanacion}
        atendidas={atendidas}
        onAceptar={async (id) => {
          try {
            await aceptarSolicitud(id);
            setAviso(`${folioDe(id)}: documentación completa. Pasó a dictaminación.`);
          } catch (error) {
            setAviso(`No se guardó: ${error.message}`);
          }
        }}
        onRechazar={async (id, faltantes, notificar) => {
          try {
            const { limite, correoEnviado, correo } = await rechazarSolicitud(id, faltantes, notificar);
            const avisoCorreo =
              correoEnviado === true ? ` Se le envió la lista por correo a ${correo}.`
              : correoEnviado === false ? " No se pudo enviar el correo: avísale por teléfono."
              : "";
            setAviso(`${folioDe(id)}: documentación incompleta. El solicitante puede subsanar hasta el ${fechaLarga(limite)}.${avisoCorreo}`);
          } catch (error) {
            setAviso(`No se guardó: ${error.message}`);
          }
        }}
        onDesechar={async (id) => {
          try {
            await desecharSolicitud(id);
            setAviso(`${folioDe(id)}: solicitud desechada por no subsanar en el plazo. Pasó al listado de no factibles.`);
          } catch (error) {
            setAviso(`No se guardó: ${error.message}`);
          }
        }}
      />
    </>
  );
}

// Dictamen de un tipo ya emitido ("TECNICO" o "JURIDICO"), o undefined
const dictamenDe = (s, tipo) => s.dictamenes?.find((d) => d.tipo === tipo);
// HU-2.3-01: Manejo Forestal Sustentable (RO MFS 8.1.1.3), Restauración Hidrológico-Forestal (RO RHF 8.1.1.1)
// y Plantaciones Sustentables (RO PS 10.1 f) llevan dictamen técnico además del jurídico
const PROGRAMAS_CON_DICTAMEN_TECNICO = ["manejo-forestal", "restauracion", "plantaciones"];
// Nombres de los tipos de plantación del FO-PB-501A (concepto I de Plantaciones)
const TIPO_PLANTACION = {
  plantacionMaderable: "maderable", plantacionNavidena: "navideña", plantacionAgave: "agave",
  plantacionCelulosico: "celulósico", plantacionDendroenergeticos: "dendroenergéticos", plantacionFollaje: "follaje",
  plantacionBiocombustible: "biocombustible", plantacionOtros: "otros", sistemasAgroforestales: "sistemas agroforestales",
};
// HU-2.2-02: programas cuyo dictamen técnico parte de la visita de campo de la Delegación (Diagnóstico Técnico)
const PROGRAMAS_CON_VISITA = ["restauracion", "plantaciones"];
const conVisita = (s) => PROGRAMAS_CON_VISITA.includes(s?.programa);
const llevaTecnico = (s) => PROGRAMAS_CON_DICTAMEN_TECNICO.includes(s.programa);
// En dictamen y sin el dictamen de ese tipo: está en la bandeja de esa área
const pendienteDe = (s, tipo) => s.estado === ESTADOS.EN_DICTAMEN && !dictamenDe(s, tipo);

// Resumen de lo que pidió una solicitud de MFS, para el Área Técnica
const lista = (valor) => [].concat(valor ?? []).filter(Boolean).join(", ");

function RutaDictamenTecnico() {
  const { solicitudes, convocatorias, evaluacionTecnica, dictaminarTecnico, medirArea } = useAlmacen();
  const [aviso, setAviso] = useState("");
  const mfs = solicitudes.filter(llevaTecnico);

  // Lo que pidió cada programa, en palabras del formulario
  const pidioDe = (s) => {
    const r = s.respuestas;
    if (s.programa === "plantaciones") {
      // "plantacionMaderable" → "maderable 2 ha"
      const tipos = Object.entries(r)
        .filter(([campo, valor]) => /^(plantacion[A-Z]|sistemasAgroforestales)/.test(campo) && Number(valor) > 0)
        .map(([campo, valor]) => `${TIPO_PLANTACION[campo] ?? campo} ${valor} ha`);
      return [
        ["Concepto de apoyo", CONCEPTOS.find((c) => c.id === r.concepto)?.nombre ?? "—"],
        ["Superficie que solicitó", Number(r.superficie) > 0 ? `${r.superficie} ha` : "—"],
        ["Tipos de plantación", tipos.join(", ") || "—"],
        ["Grupos prioritarios", lista(r.gruposPrioritarios) || "—"],
        ["Otro apoyo con el mismo propósito", r.beneficiadoOtroPrograma === "Sí" ? `Sí: ${r.otroProgramaMismoProposito ?? ""}` : r.beneficiadoOtroPrograma ?? "—"],
      ];
    }
    if (s.programa === "restauracion") {
      const ha = (v) => (Number(v) > 0 ? `${v} ha` : null);
      return [
        ["Superficie que declaró", ha(r.superficieTotal) ?? "—"],
        ["Restauración integral", ha(r.restauracionIntegral) ? `${r.restauracionIntegral} ha · ${r.modalidadRestauracion ?? "sin modalidad"}` : "—"],
        ["Bosques de agua", ha(r.bosquesAgua) ?? "—"],
        ["Preservación", [r.preservacionReforestacion2022, r.preservacionReforestacion2023, r.preservacionReforestacion2024]
          .map((v, i) => (Number(v) > 0 ? `${v} ha (${2022 + i})` : null)).filter(Boolean).join(", ") || "—"],
        ["Grupos prioritarios", lista(r.gruposPrioritarios) || "—"],
        ["Otro apoyo con el mismo propósito", r.beneficiadoOtroPrograma === "Sí" ? `Sí: ${r.otroProgramaMismoProposito ?? ""}` : r.beneficiadoOtroPrograma ?? "—"],
      ];
    }
    return [
      ["Estudios técnicos forestales", lista(r.estudiosTecnicos) || "Ninguno"],
      ["Certificaciones FSC", lista(r.certificacionesFsc) || "Ninguna"],
      ["Superficie que declaró", r.superficiePredio ? `${r.superficiePredio} ha` : "—"],
      ["Grupos prioritarios", lista(r.gruposPrioritarios) || "—"],
    ];
  };

  const preparar = (s) => {
    const tecnico = dictamenDe(s, "TECNICO");
    const esRhf = conVisita(s); // mismas pantallas y PDF para Restauración y Plantaciones
    return {
      id: s.id,
      folio: s.folio,
      nombre: nombreCompleto(s, convocatorias),
      programa: nombrePrograma(s.programa),
      ...estadoDe(s),
      poligono: s.poligono,
      areaTrazada: s.areaTrazada,
      areaTrazadaHa: s.areaTrazadaHa,
      documentos: s.documentos,
      plazo: `Dictaminar a más tardar el ${fechaLarga(s.fechaLimiteDictamen)} (45 días hábiles).`, // N5
      pidio: pidioDe(s),
      esRhf,
      // Documentos en PDF: el Diagnóstico Técnico de campo y el dictamen técnico ya emitido
      enlaces: esRhf ? (
        <p className="dt-enlaces">
          <Link to={`/documento/diagnostico/${s.folio}`}>Diagnóstico Técnico (PDF)</Link>
          {tecnico && <Link to={`/documento/dictamen-tecnico/${s.folio}`}>Dictamen técnico (PDF)</Link>}
        </p>
      ) : null,
      dictamenTecnico: tecnico && { ...tecnico, fechaTexto: fechaLarga(tecnico.fecha) },
      faltaJuridico: s.estado === ESTADOS.EN_DICTAMEN && !dictamenDe(s, "JURIDICO"),
    };
  };

  return (
    <>
      {aviso && <p className="app-aviso app-aviso--suelto" role="status">{aviso}</p>}
      <DictamenTecnico
        solicitudes={mfs.filter((s) => pendienteDe(s, "TECNICO")).map(preparar)}
        emitidos={mfs.filter((s) => dictamenDe(s, "TECNICO")).map(preparar)}
        cargarEvaluacion={evaluacionTecnica}
        medirArea={medirArea}
        onEmitir={async (id, datos) => {
          const dictamen = await dictaminarTecnico(id, datos); // si falla, la vista muestra el error
          const folio = solicitudes.find((s) => s.id === id)?.folio;
          const rhf = conVisita(solicitudes.find((s) => s.id === id));
          const siguiente = !datos.favorable
            ? "Pasó al listado de no factibles."
            : dictamen.puntaje !== null ? `${rhf ? "Priorización" : "Puntaje"}: ${dictamen.puntaje}${rhf ? "%" : " de 100"}.` : "";
          setAviso(`${folio}: dictamen técnico ${datos.favorable ? "favorable" : "desfavorable"}. ${siguiente}`);
        }}
      />
    </>
  );
}

function RutaDictamenes() {
  const { solicitudes, convocatorias, dictaminar, evaluacionJuridica } = useAlmacen();
  const [aviso, setAviso] = useState("");

  const preparar = (s) => ({
    id: s.id,
    folio: s.folio,
    nombre: nombreCompleto(s, convocatorias),
    programa: nombrePrograma(s.programa),
    ...estadoDe(s),
    documentos: s.documentos,
    poligono: s.poligono, // GeoJSON del predio; se dibuja sobre las delegaciones forestales
    delegacion: s.delegacion, // para avisar si el polígono cae en otra delegación
    plazo: `Dictaminar a más tardar el ${fechaLarga(s.fechaLimiteDictamen)} (45 días hábiles).`, // N5
    // Dictamen ya emitido: se abre como documento y se descarga en PDF
    pie: <Link to={`/dictamen/${s.folio}`}>Ver dictamen en PDF</Link>,
  });
  const enDictamen = solicitudes.filter((s) => pendienteDe(s, "JURIDICO")).map(preparar);
  // Emitidos: favorables y desfavorables, cada uno con su estado
  const emitidos = solicitudes
    .filter(
      (s) =>
        [ESTADOS.JURIDICO_FAVORABLE, ESTADOS.BENEFICIARIO, ESTADOS.NO_FACTIBLE].includes(s.estado) ||
        (s.estado === ESTADOS.EN_DICTAMEN && dictamenDe(s, "JURIDICO")) // MFS: espera el técnico
    )
    .map(preparar);

  const folioDe = (id) => solicitudes.find((s) => s.id === id)?.folio;

  return (
    <>
      {aviso && <p className="app-aviso app-aviso--suelto" role="status">{aviso}</p>}
      <EmisionDictamenes
        solicitudes={enDictamen}
        emitidos={emitidos}
        cargarEvaluacion={evaluacionJuridica}
        onFavorable={async (id, observaciones, evaluacion) => {
          try {
            await dictaminar(id, true, observaciones, evaluacion);
            setAviso(`${folioDe(id)}: dictamen jurídico favorable.`);
          } catch (error) {
            setAviso(`No se guardó: ${error.message}`);
          }
        }}
        onDesfavorable={async (id, observaciones, evaluacion) => {
          try {
            await dictaminar(id, false, observaciones, evaluacion);
            setAviso(`${folioDe(id)}: dictamen desfavorable. Pasó al listado de no factibles.`);
          } catch (error) {
            setAviso(`No se guardó: ${error.message}`);
          }
        }}
      />
    </>
  );
}

// Cuántas veces aparece un evento en el historial de la solicitud (lo anota Django con anotar())
const veces = (s, evento) => (s.historial ?? []).filter((h) => h.evento === evento).length;
// La nota del Comité lista los montos ("$x, $y"): un "$" por ministración del último esquema asignado
const totalMinistraciones = (s) =>
  (s.historial ?? []).findLast((h) => h.evento === "MINISTRACIONES_ASIGNADAS")?.nota.match(/\$/g)?.length ?? 0;

function Navegacion() {
  const { solicitudes } = useAlmacen();
  const { usuario, salir } = useSesion();
  const navegar = useNavigate();

  // Pendientes de cada bandeja; la delegación solo cuenta los expedientes de sus municipios
  const pendientes = {
    "/recepcion": solicitudes.filter(
      (s) => s.estado === ESTADOS.RECIBIDA && s.delegacion === usuario?.delegacion
    ).length,
    "/dictamen-tecnico": solicitudes.filter((s) => llevaTecnico(s) && pendienteDe(s, "TECNICO")).length,
    "/dictamenes": solicitudes.filter((s) => pendienteDe(s, "JURIDICO")).length,
    "/listados": solicitudes.filter((s) => s.estado === ESTADOS.JURIDICO_FAVORABLE).length,
    // Restauración y Plantaciones de la Delegación que esperan la visita (sin evento de diagnóstico)
    "/diagnostico": solicitudes.filter(
      (s) => conVisita(s) && s.delegacion === usuario?.delegacion && s.estado === ESTADOS.EN_DICTAMEN &&
        !(s.historial ?? []).some((h) => h.evento === "DIAGNOSTICO_REGISTRADO")
    ).length,
    // Contrato enviado que todavía no se formaliza (HU-2.8-01)
    "/formalizacion": solicitudes.filter(
      (s) => veces(s, "CONTRATO_ENVIADO") > 0 && veces(s, "CONTRATO_FORMALIZADO") === 0
    ).length,
    // Ministraciones asignadas, ninguna en trámite y aún faltan por pagar: toca armar la siguiente solicitud de cheque
    "/solicitudes-cheque": solicitudes.filter(
      (s) => veces(s, "SOLICITUD_CHEQUE_TURNADA") === veces(s, "PAGO_REGISTRADO") &&
        veces(s, "PAGO_REGISTRADO") < totalMinistraciones(s)
    ).length,
    // Turnadas a Finanzas que aún no se pagan (HU-4.1-03)
    "/pagos": solicitudes.filter((s) => veces(s, "SOLICITUD_CHEQUE_TURNADA") > veces(s, "PAGO_REGISTRADO")).length,
    // Pagadas que la delegación todavía no avisa al beneficiario (HU-4.1-04)
    "/pagos-disponibles": solicitudes.filter(
      (s) => s.delegacion === usuario?.delegacion && veces(s, "PAGO_REGISTRADO") > veces(s, "PAGO_NOTIFICADO")
    ).length,
  };

  return (
    <header className="app-barra">
      <div className="app-barra-interior">
        <Link className="app-marca" to="/">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <path d="M17 3 9 14h4l-6 8h5l-5 7h20l-5-7h5l-6-8h4z" fill="#8fc49a" />
            <rect x="15.5" y="27" width="3" height="5" fill="#8fc49a" />
          </svg>
          <div>
            <strong>PROBOSQUE</strong>
            <span>Convocatorias forestales 2026</span>
          </div>
        </Link>
        {/* El menú cambia con el rol: cada usuario solo ve sus pantallas */}
        <nav className="app-nav" aria-label="Secciones">
          {seccionesDe(usuario).map((e) => (
            <NavLink key={e.a} to={e.a} end={e.a === "/"}>
              <span className="app-nav-texto">
                {e.texto}
                {pendientes[e.a] > 0 && <b className="app-contador">{pendientes[e.a]}</b>}
              </span>
            </NavLink>
          ))}
          {!usuario && (
            <>
              <NavLink className="app-nav-ingresar" to="/registrar-beneficiario">Crear cuenta</NavLink>
              <NavLink className="app-nav-ingresar" to="/ingresar">Ingresar</NavLink>
            </>
          )}
        </nav>
      </div>
      {/* Quién tiene la sesión iniciada y con qué rol */}
      {usuario && (
        <div className="app-barra-usuario">
          <div>
            <p className="app-usuario">
              <strong>{usuario.nombre}</strong>
              <span>{descripcionDeUsuario(usuario)} · {usuario.correo}</span>
            </p>
            <button
              type="button"
              className="app-enlace"
              onClick={() => {
                salir();
                navegar("/", { replace: true });
              }}
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

function Pie() {
  const { recargar } = useAlmacen();
  return (
    <footer className="app-pie">
      <div className="app-pie-interior">
      <span>Prototipo académico (FPI, ESCOM-IPN). Los datos se guardan en el servidor (API de Django).</span>
      <button type="button" className="app-enlace" onClick={recargar}>
        Recargar datos
      </button>
      </div>
    </footer>
  );
}

// Si el backend está apagado, se avisa en todas las pantallas
function AvisoConexion() {
  const { errorConexion, recargar } = useAlmacen();
  if (!errorConexion) return null;
  return (
    <p className="app-aviso app-aviso--suelto" role="alert">
      {errorConexion}{" "}
      <button type="button" className="app-enlace" onClick={recargar}>Reintentar</button>
    </p>
  );
}

export default function App() {
  const { DIRECCION, DELEGACION, TECNICO, JURIDICO, COMITE, COORDINADOR, VIVERO, SERVICIOS, FINANZAS } = ROLES;
  return (
    <ProveedorSesion>
      <ProveedorAlmacen>
        <HashRouter>
          <Navegacion />
          <main className="app-principal">
            <AvisoConexion />
            <Routes>
              {/* Públicas */}
              <Route path="/" element={<Convocatorias />} />
              <Route path="/ingresar" element={<Ingreso />} />
              <Route path="/registrar-beneficiario" element={<RegistrarBeneficiario />} />
              {/* Registro público: no se necesita crear una cuenta */}
              <Route path="/registro/:id" element={<RutaRegistro />} />
              <Route path="/acuse/:folio" element={<Documento tipo="acuse" />} />
              <Route path="/copia-solicitud/:folio" element={<Documento tipo="solicitud" />} />
              <Route path="/estatus" element={<RutaEstatus />} />
              <Route path="/lista-oficial" element={<ListaOficial />} />
              {/* Personal de PROBOSQUE */}
              <Route path="/publicar" element={<Protegida roles={[DIRECCION]}><RutaPublicar /></Protegida>} />
              <Route path="/recepcion" element={<Protegida roles={[DELEGACION]}><RutaRecepcion /></Protegida>} />
              <Route path="/recepcion/registrar/:id" element={<Protegida roles={[DELEGACION]}><RutaRegistro ventanilla /></Protegida>} />
              <Route path="/dictamen-tecnico" element={<Protegida roles={[TECNICO]}><RutaDictamenTecnico /></Protegida>} />
              <Route path="/dictamenes" element={<Protegida roles={[JURIDICO]}><RutaDictamenes /></Protegida>} />
              <Route path="/dictamen/:folio" element={<Protegida roles={ROLES_EXPEDIENTE}><Documento tipo="dictamen" /></Protegida>} />
              <Route path="/listados" element={<Protegida roles={[COMITE, COORDINADOR]}><Listados /></Protegida>} />
              <Route path="/resultados" element={<Protegida roles={[COMITE, COORDINADOR, JURIDICO]}><Resultados /></Protegida>} />
              <Route path="/contratos" element={<Protegida roles={[JURIDICO]}><Contratos /></Protegida>} />
              <Route path="/adhesion" element={<Protegida roles={[COMITE, COORDINADOR]}><ContratosAdhesion /></Protegida>} />
              <Route path="/formalizacion" element={<Protegida roles={[COMITE, COORDINADOR]}><Formalizacion /></Protegida>} />
              <Route path="/beneficiarios" element={<Protegida roles={[COMITE, COORDINADOR, DIRECCION]}><Beneficiarios /></Protegida>} />
              {/* Expediente completo por carpetas: lo abren todos los roles que le agregan documentos (ROLES_EXPEDIENTE) */}
              <Route path="/expedientes" element={<Protegida roles={ROLES_EXPEDIENTE}><Expedientes /></Protegida>} />
              <Route path="/expediente/:folio" element={<Protegida roles={ROLES_EXPEDIENTE}><Expediente /></Protegida>} />
              {/* Módulo 3 · Seguimiento (el beneficiario envía sus reportes en "Mis solicitudes") */}
              <Route path="/seguimiento" element={<Protegida roles={[TECNICO]}><Seguimiento /></Protegida>} />
              <Route path="/planta" element={<Protegida roles={[VIVERO]}><EntregaPlanta /></Protegida>} />
              {/* Módulo 4 · Finanzas */}
              <Route path="/ministraciones" element={<Protegida roles={[COMITE, COORDINADOR]}><Ministraciones /></Protegida>} />
              <Route path="/solicitudes-cheque" element={<Protegida roles={[SERVICIOS]}><SolicitudesCheque /></Protegida>} />
              <Route path="/pagos" element={<Protegida roles={[FINANZAS]}><Pagos /></Protegida>} />
              <Route path="/nomina" element={<Protegida roles={[FINANZAS]}><Nomina /></Protegida>} />
              <Route path="/oficios-pago" element={<Protegida roles={[DELEGACION]}><OficiosPago /></Protegida>} />
              <Route path="/pagos-disponibles" element={<Protegida roles={[DELEGACION]}><PagosDisponibles /></Protegida>} />
              <Route path="/reintegros" element={<Protegida roles={[JURIDICO]}><Reintegros /></Protegida>} />
              <Route path="/sanciones" element={<Protegida roles={[COMITE, COORDINADOR]}><Sanciones /></Protegida>} />
              {/* Módulo 5 · Cierre */}
              <Route path="/verificacion-final" element={<Protegida roles={[DELEGACION]}><VerificacionFinal /></Protegida>} />
              <Route path="/cierre" element={<Protegida roles={[COMITE, COORDINADOR]}><CierreExpedientes /></Protegida>} />
              <Route path="/padron" element={<Protegida roles={[COMITE, COORDINADOR]}><PadronUnico /></Protegida>} />
              <Route path="/certificados" element={<Protegida roles={[COMITE, COORDINADOR]}><Certificados /></Protegida>} />
              {/* Restauración Hidrológico-Forestal · visita de campo de la Delegación Regional (HU-2.2-01) */}
              <Route path="/diagnostico" element={<Protegida roles={[DELEGACION]}><DiagnosticoCampo /></Protegida>} />
              {/* Documentos en PDF: diagnostico y dictamen-tecnico */}
              <Route
                path="/documento/:tipo/:folio"
                element={<Protegida roles={ROLES_EXPEDIENTE}><Documento /></Protegida>}
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <Pie />
        </HashRouter>
      </ProveedorAlmacen>
    </ProveedorSesion>
  );
}