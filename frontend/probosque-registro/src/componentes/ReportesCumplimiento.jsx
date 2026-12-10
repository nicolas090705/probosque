import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import { mesLargo, periodosPendientes, validarReporte } from "../utilidades/seguimiento";
import ZonaArchivo from "./ZonaArchivo";
import "./DatosBancarios.css"; // mismo panel y formulario de dos columnas
import "./ReportesCumplimiento.css";

// HU-3.1-01 · La persona beneficiaria carga, envía y consulta sus reportes de cumplimiento con sus soportes.
// Aparece en "Mis solicitudes" cuando el contrato ya está formalizado (HU-2.8-01).
const VACIO = { tipo: "PERIODICO", periodo: "", actividades: "" };
const TITULO = { FINAL: "Informe final de actividades", ENTREGABLE: "Entregable del concepto aprobado" };

export default function ReportesCumplimiento({ solicitudId }) {
  const { leerMisReportes, enviarReporte } = useAlmacen();
  const [datosContrato, setDatosContrato] = useState(undefined); // undefined = cargando
  const [abierto, setAbierto] = useState(false);
  const [datos, setDatos] = useState(VACIO);
  const [archivo, setArchivo] = useState([]);
  const [soportes, setSoportes] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let vigente = true;
    leerMisReportes()
      .then((d) => vigente && setDatosContrato(d))
      .catch((e) => vigente && (setDatosContrato(null), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (datosContrato === undefined) return <p className="app-aviso" role="status">Cargando tus reportes...</p>;
  if (datosContrato === null) return <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>;

  const { firmadoEl, fechaLimite, reportes, tipos } = datosContrato;
  // MFS no reporta por mes: entrega su entregable (bitácora o autorización / solicitud de auditoría) y el final
  const mensual = tipos.includes("PERIODICO");
  const enviados = reportes.filter((r) => r.tipo === "PERIODICO").map((r) => r.periodo);
  const periodos = mensual ? periodosPendientes(firmadoEl, fechaLimite, hoyISO(), enviados) : [];
  const tieneFinal = reportes.some((r) => r.tipo === "FINAL");
  const faltaEntregable = tipos.includes("ENTREGABLE") && !reportes.some((r) => r.tipo === "ENTREGABLE");
  // El informe final va al último: primero todos los mensuales (o, en MFS, el entregable). Django lo vuelve a revisar
  const puedeFinal = !tieneFinal && periodos.length === 0 && !faltaEntregable;

  const abrir = () => {
    const tipo = periodos.length ? "PERIODICO" : faltaEntregable ? "ENTREGABLE" : "FINAL";
    setDatos({ ...VACIO, periodo: periodos[0] ?? "", tipo });
    setArchivo([]);
    setSoportes([]);
    setErrores({});
    setError("");
    setAviso("");
    setAbierto(true);
  };

  const enviar = async (e) => {
    e.preventDefault();
    const reporte = { ...datos, archivo: archivo[0], soportes };
    const nuevos = validarReporte(reporte);
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setEnviando(true);
    setError("");
    try {
      const enviado = await enviarReporte(solicitudId, reporte);
      setDatosContrato({ ...datosContrato, reportes: [...reportes, enviado] });
      setAbierto(false);
      setAviso(enviado.tipo === "PERIODICO" ? `Enviaste tu reporte de ${mesLargo(enviado.periodo)}.` : `Enviaste tu ${TITULO[enviado.tipo].toLowerCase()}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setEnviando(false);
    }
  };

  const puedeEnviar = periodos.length > 0 || faltaEntregable || !tieneFinal;

  return (
    <section className="app-panel db rc" aria-labelledby="rc-titulo">
      <h2 id="rc-titulo" className="app-subtitulo">Reportes de cumplimiento</h2>
      <p className="db-nota">
        Contrato firmado el {fechaLarga(firmadoEl)}. Entrega un reporte por mes con las actividades que realizaste y
        sus soportes (fotos, listas, minutas) hasta el {fechaLarga(fechaLimite)}; al terminar, envía tu informe final.
      </p>

      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {reportes.length === 0 ? (
        <p className="rc-vacio">Todavía no envías reportes.</p>
      ) : (
        <ul className="rc-lista">
          {reportes.map((r) => (
            <li key={r.id}>
              <div>
                <strong>{r.tipo === "PERIODICO" ? mesLargo(r.periodo) : TITULO[r.tipo]}</strong>
                <small>Enviado el {fechaLarga(r.enviadoEl)}</small>
                <p>{r.actividades}</p>
              </div>
              <div className="rc-archivos">
                <a href={r.archivoUrl} target="_blank" rel="noreferrer">{r.archivoNombre}</a>
                {r.soportes.map((s) => (
                  <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.nombre}</a>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!abierto && puedeEnviar && (
        <button type="button" className="app-boton app-boton--primario" onClick={abrir}>Enviar un reporte</button>
      )}
      {!puedeEnviar && <p className="rc-vacio">Ya enviaste todos tus reportes y tu informe final.</p>}
      {!tieneFinal && !puedeFinal && (
        <p className="rc-vacio">
          El informe final se envía al último:{" "}
          {periodos.length > 0
            ? `te ${periodos.length === 1 ? "falta el reporte mensual de" : "faltan los reportes mensuales de"} ${periodos
                .map(mesLargo)
                .join(", ")}.`
            : "primero envía el entregable de tu concepto aprobado."}
        </p>
      )}
      {faltaEntregable && (
        <p className="rc-vacio">
          Manejo Forestal no pide reportes mensuales: envía el entregable de tu concepto (bitácora o autorización del
          estudio técnico, o la solicitud de auditoría FSC) y al final tu informe (RO MFS 8.2).
        </p>
      )}

      {abierto && (
        <form onSubmit={enviar} noValidate className="rc-formulario">
          <div className="db-campos">
            <div className="app-campo">
              <label htmlFor="rc-tipo">Tipo de reporte</label>
              <select id="rc-tipo" value={datos.tipo} onChange={(e) => setDatos({ ...datos, tipo: e.target.value })}>
                {periodos.length > 0 && <option value="PERIODICO">Reporte mensual</option>}
                {faltaEntregable && <option value="ENTREGABLE">{TITULO.ENTREGABLE}</option>}
                {puedeFinal && <option value="FINAL">Informe final de actividades</option>}
              </select>
            </div>
            {datos.tipo === "PERIODICO" && (
              <div className="app-campo">
                <label htmlFor="rc-periodo">Mes que reportas</label>
                <select
                  id="rc-periodo"
                  value={datos.periodo}
                  onChange={(e) => setDatos({ ...datos, periodo: e.target.value })}
                  aria-invalid={Boolean(errores.periodo)}
                >
                  {periodos.map((p) => <option key={p} value={p}>{mesLargo(p)}</option>)}
                </select>
                {errores.periodo && <small className="db-error">{errores.periodo}</small>}
              </div>
            )}
            <div className="app-campo db-ancho">
              <label htmlFor="rc-actividades">Actividades realizadas</label>
              <textarea
                id="rc-actividades"
                rows={4}
                value={datos.actividades}
                onChange={(e) => setDatos({ ...datos, actividades: e.target.value })}
                aria-invalid={Boolean(errores.actividades)}
              />
              {errores.actividades && <small className="db-error">{errores.actividades}</small>}
            </div>
            <div className="app-campo db-ancho">
              <label htmlFor="rc-archivo">Reporte en el formato establecido (PDF)</label>
              <ZonaArchivo id="rc-archivo" archivos={archivo} accept=".pdf" invalida={Boolean(errores.archivo)} onCambiar={setArchivo} />
              {errores.archivo && <small className="db-error">{errores.archivo}</small>}
            </div>
            <div className="app-campo db-ancho">
              <label htmlFor="rc-soportes">Soportes: fotos o documentos (PDF, JPG o PNG)</label>
              <ZonaArchivo
                id="rc-soportes"
                archivos={soportes}
                accept=".pdf,.jpg,.jpeg,.png"
                multiple
                invalida={Boolean(errores.soportes)}
                onCambiar={setSoportes}
              />
              {errores.soportes && <small className="db-error">{errores.soportes}</small>}
            </div>
          </div>

          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

          <div className="db-acciones">
            <button type="button" className="app-boton" onClick={() => setAbierto(false)} disabled={enviando}>Cancelar</button>
            <button type="submit" className="app-boton app-boton--primario" disabled={enviando}>
              {enviando ? "Enviando..." : "Enviar reporte"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
