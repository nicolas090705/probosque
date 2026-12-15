import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { PROGRAMA_PS, resultadoVerificacion, segundaMinistracion } from "../utilidades/plantaciones";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import { mesLargo, opcionesDeEvaluacion, validarInspeccion } from "../utilidades/seguimiento";
import "./Listados.css"; // misma tabla y resumen que los listados del Comité
import "./Contratos.css";
import "./Formalizacion.css";
import "../componentes/ReportesCumplimiento.css";

// HU-3.2-01 · Seguimiento e inspecciones (Área Técnica).
// Lista a las personas beneficiarias con contrato formalizado. En cada una se consulta la bitácora (reportes y
// soportes que envió, HU-3.1-01) y se registran las evaluaciones de campo o de gabinete de sus obligaciones
// intermedias y finales. La final se documenta con el FO-PB-509-A (Informe final de actividades).
export default function Seguimiento() {
  const { solicitudes, convocatorias, cargando, leerFormalizaciones, resumenSeguimiento } = useAlmacen();
  const [formalizaciones, setFormalizaciones] = useState(null); // null = cargando
  const [resumen, setResumen] = useState({});
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    Promise.all([leerFormalizaciones(), resumenSeguimiento()])
      .then(([f, r]) => vigente && (setFormalizaciones(f), setResumen(r)))
      .catch((e) => vigente && (setFormalizaciones({}), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || formalizaciones === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes en seguimiento...</p>;
  }

  const filas = beneficiariosDe(convocatorias, solicitudes)
    .filter((f) => formalizaciones[f.id])
    .map((f) => ({ ...f, formalizacion: formalizaciones[f.id], ...(resumen[f.id] ?? { reportes: [], inspecciones: [] }) }));
  const filaAbierta = filas.find((f) => f.id === abierta);
  const cumplidos = filas.filter((f) => f.inspecciones.some((i) => i.obligacion === "FINAL" && i.resultado === "CUMPLE")).length;

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Seguimiento e inspecciones</h1>
      <p className="app-entrada">
        Consulta la bitácora de reportes y soportes de cada persona beneficiaria y registra las evaluaciones de campo o
        de gabinete de sus obligaciones intermedias y finales (FO-PB-509-A).
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <Bitacora
          fila={filaAbierta}
          onCerrar={() => setAbierta(null)}
          onRegistrada={(inspeccion) => {
            setResumen((antes) => {
              const actual = antes[inspeccion.solicitud] ?? { reportes: [], inspecciones: [] };
              return { ...antes, [inspeccion.solicitud]: { ...actual, inspecciones: [inspeccion, ...actual.inspecciones] } };
            });
            setAviso(`${filaAbierta.folioProyecto}: evaluación ${inspeccion.modalidadTexto.toLowerCase()} registrada (${inspeccion.resultado === "CUMPLE" ? "cumple" : "no cumple"}).`);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay contratos formalizados. El seguimiento empieza cuando la Instancia Ejecutora registra la
          formalización del contrato de adhesión.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>En seguimiento</dt><dd>{filas.length}</dd></div>
            <div><dt>Reportes recibidos</dt><dd>{filas.reduce((suma, f) => suma + f.reportes.length, 0)}</dd></div>
            <div className="li-resumen--disponible"><dt>Cumplimiento final verificado</dt><dd>{cumplidos}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Obligaciones</th>
                  <th scope="col">Reportes</th>
                  <th scope="col">Última evaluación</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const ultima = f.inspecciones[0];
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                      <td>
                        Hasta el {fechaLarga(f.formalizacion.fechaLimite)}
                        <small>Firmado el {fechaLarga(f.formalizacion.firmadoEl)}</small>
                      </td>
                      <td>
                        {f.reportes.length}
                        {f.reportes.some((r) => r.tipo === "FINAL") && <small>Con informe final</small>}
                      </td>
                      <td>
                        {ultima ? (
                          <>
                            <span className={`app-etiqueta ${ultima.resultado === "CUMPLE" ? "" : "app-etiqueta--alerta"}`}>
                              {ultima.resultado === "CUMPLE" ? "Cumple" : "No cumple"}
                            </span>
                            <small>{ultima.obligacionTexto} · {fechaLarga(ultima.fecha)}</small>
                          </>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Sin evaluar</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className="app-boton"
                          aria-label={`Abrir la bitácora de ${f.folioProyecto}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(f.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          Abrir bitácora
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

const VACIO = {
  obligacion: "", reporte: "", modalidad: "", fecha: "", resultado: "", observaciones: "",
  porcentajeEjecutado: "", plantaDistribuida: "",
};

// Bitácora de una persona beneficiaria: reportes con soportes, evaluaciones registradas y el formulario
function Bitacora({ fila, onCerrar, onRegistrada }) {
  const { bitacoraDe, registrarInspeccion } = useAlmacen();
  const [bitacora, setBitacora] = useState(null); // null = cargando
  const [datos, setDatos] = useState(VACIO);
  const [formato, setFormato] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const hoy = hoyISO();

  useEffect(() => {
    let vigente = true;
    setBitacora(null);
    bitacoraDe(fila.id)
      .then((b) => vigente && setBitacora(b))
      .catch((e) => vigente && (setBitacora({ reportes: [], inspecciones: [] }), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la fila
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id]);

  // No se elige si es mensual o final: primero se evalúan los meses enviados y, cuando ya no queda ninguno, la final
  const opciones = bitacora && opcionesDeEvaluacion(bitacora);
  const corresponde = !opciones ? "" : opciones.pendientes.length ? "INTERMEDIA" : opciones.finalLista ? "FINAL" : "";
  useEffect(() => {
    setDatos((antes) => ({ ...antes, obligacion: corresponde, reporte: "" }));
  }, [corresponde, bitacora]);

  if (bitacora === null) return <p className="app-aviso" role="status">Cargando bitácora...</p>;

  // Qué meses (o entregable) faltan por evaluar y si ya se puede la evaluación final
  const { pendientes, finalLista, motivoFinal } = opciones;
  const esMfs = fila.programa === "manejo-forestal"; // MFS no reporta por mes: se evalúa su entregable
  const finalCumplido = bitacora.inspecciones.some((i) => i.obligacion === "FINAL" && i.resultado === "CUMPLE");

  const registrar = async (e) => {
    e.preventDefault();
    const inspeccion = { ...datos, formato: formato[0] };
    const nuevos = validarInspeccion(inspeccion, {
      firmadoEl: fila.formalizacion.firmadoEl, hoy, finalLista, motivoFinal, programa: fila.programa,
    });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      const registrada = await registrarInspeccion(fila.id, inspeccion);
      setBitacora({ ...bitacora, inspecciones: [registrada, ...bitacora.inspecciones] });
      setDatos(VACIO);
      setFormato([]);
      onRegistrada(registrada);
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const campo = (nombre) => ({
    id: `se-${nombre}`,
    value: datos[nombre],
    onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
    "aria-invalid": Boolean(errores[nombre]),
  });
  const mensaje = (nombre) => errores[nombre] && <small className="fo-error">{errores[nombre]}</small>;

  // Plantaciones: la evaluación final es la verificación en campo (RO PS 7.2, criterios generales 9 y 10).
  // Con el porcentaje y la distribución de la planta el sistema dice qué resultado corresponde y cuánto se paga.
  const esVerificacionPs = fila.programa === PROGRAMA_PS && datos.obligacion === "FINAL";
  const conDatosPs = esVerificacionPs && datos.porcentajeEjecutado !== "" && datos.plantaDistribuida !== "";
  const esperado = conDatosPs ? resultadoVerificacion(datos.porcentajeEjecutado, datos.plantaDistribuida === "true") : null;
  const ajuste = esperado?.cumple && fila.monto > 0 ? segundaMinistracion(fila.monto, datos.porcentajeEjecutado) : null;

  return (
    <section className="app-panel co-editor" aria-labelledby="se-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="se-titulo">Bitácora</h2>
          <p className="co-folio">{fila.folioProyecto} · {fila.nombre} · obligaciones hasta el {fechaLarga(fila.formalizacion.fechaLimite)}</p>
        </div>
        <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
      </header>

      <div>
        <h3 className="app-subtitulo">Reportes y soportes del beneficiario</h3>
        {bitacora.reportes.length === 0 ? (
          <p className="rc-vacio">Todavía no envía reportes.</p>
        ) : (
          <ul className="rc-lista">
            {bitacora.reportes.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{r.tipo === "FINAL" ? "Informe final de actividades" : mesLargo(r.periodo)}</strong>
                  <small>Enviado el {fechaLarga(r.enviadoEl)}</small>
                  <p>{r.actividades}</p>
                </div>
                <div className="rc-archivos">
                  <a href={r.archivoUrl} target="_blank" rel="noreferrer">{r.archivoNombre}</a>
                  {r.soportes.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.nombre}</a>)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="app-subtitulo">Evaluaciones registradas</h3>
        {bitacora.inspecciones.length === 0 ? (
          <p className="rc-vacio">Sin evaluaciones.</p>
        ) : (
          <ul className="rc-lista">
            {bitacora.inspecciones.map((i) => (
              <li key={i.id}>
                <div>
                  <strong>{i.reporteTexto || i.obligacionTexto} · {i.modalidadTexto.toLowerCase()}</strong>
                  <small>{fechaLarga(i.fecha)} · {i.resultado === "CUMPLE" ? "Cumple" : "No cumple"}</small>
                  {i.porcentajeEjecutado !== null && (
                    <small>
                      Se ejecutó el {i.porcentajeEjecutado}% de la superficie ·{" "}
                      {i.plantaDistribuida ? "planta distribuida en toda la superficie" : "planta concentrada en una fracción"}
                    </small>
                  )}
                  {i.observaciones && <p>{i.observaciones}</p>}
                </div>
                {i.formatoUrl && (
                  <div className="rc-archivos">
                    <a href={i.formatoUrl} target="_blank" rel="noreferrer">{i.formatoNombre}</a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {finalCumplido ? (
        <p className="app-aviso" role="status">El cumplimiento final de este apoyo ya está verificado.</p>
      ) : (
        <form onSubmit={registrar} noValidate>
          <h3 className="app-subtitulo">Registrar evaluación</h3>
          <div className="fo-campos">
            <div className="app-campo">
              <label htmlFor="se-obligacion">Tipo de evaluación</label>
              <input
                id="se-obligacion"
                readOnly
                value={corresponde === "FINAL" ? "Evaluación final"
                  : corresponde ? (esMfs ? "Evaluación del entregable" : "Evaluación mensual") : "Todavía no hay nada por evaluar"}
              />
              {!finalLista && <small className="se-ayuda">Evaluación final: {motivoFinal}</small>}
              {mensaje("obligacion")}
            </div>
            <div className="app-campo">
              <label htmlFor="se-reporte">Obligaciones evaluadas</label>
              {datos.obligacion === "FINAL" ? (
                <select id="se-reporte" disabled value="final">
                  <option value="final">Informe final de actividades</option>
                </select>
              ) : (
                <select {...campo("reporte")} disabled={!datos.obligacion}>
                  <option value="">{pendientes.length ? "Elige el mes..." : "Sin reportes por evaluar"}</option>
                  {pendientes.map((p) => (
                    <option key={p.id} value={p.id}>{p.texto}</option>
                  ))}
                </select>
              )}
              {mensaje("reporte")}
            </div>
            <div className="app-campo">
              <label htmlFor="se-modalidad">Modalidad</label>
              <select {...campo("modalidad")}>
                <option value="">Elige...</option>
                {/* Manejo Forestal Sustentable no tiene visitas de campo (decisión del equipo) */}
                {!esMfs && <option value="CAMPO">De campo (visita al predio)</option>}
                {!esVerificacionPs && <option value="GABINETE">De gabinete (revisión de reportes)</option>}
              </select>
              {mensaje("modalidad")}
            </div>
            <div className="app-campo">
              <label htmlFor="se-fecha">Fecha de la evaluación</label>
              <input type="date" min={fila.formalizacion.firmadoEl} max={hoy} {...campo("fecha")} />
              {mensaje("fecha")}
            </div>
            <div className="app-campo">
              <label htmlFor="se-resultado">Resultado</label>
              <select {...campo("resultado")}>
                <option value="">Elige...</option>
                <option value="CUMPLE">Cumple</option>
                <option value="NO_CUMPLE">No cumple</option>
              </select>
              {mensaje("resultado")}
            </div>
            {esVerificacionPs && (
              <>
                <div className="app-campo">
                  <label htmlFor="se-porcentajeEjecutado">Superficie con actividades realizadas (%)</label>
                  <input type="number" min="0" max="100" step="0.01" {...campo("porcentajeEjecutado")} />
                  {mensaje("porcentajeEjecutado")}
                </div>
                <div className="app-campo">
                  <label htmlFor="se-plantaDistribuida">¿La planta se distribuyó en el total de la superficie?</label>
                  <select {...campo("plantaDistribuida")}>
                    <option value="">Elige...</option>
                    <option value="true">Sí, en el 100% de la superficie asignada</option>
                    <option value="false">No, se concentró en una fracción</option>
                  </select>
                  {mensaje("plantaDistribuida")}
                </div>
                {esperado && (
                  <p className={`fo-nota fo-ancho${esperado.cumple ? "" : " fo-error"}`} role="status">
                    {esperado.cumple
                      ? ajuste
                        ? `Corresponde "Cumple". Apoyo final ${pesos(ajuste.apoyoFinal)}: la segunda ministración será de ${pesos(ajuste.segunda)} (parte proporcional, RO 7.2).`
                        : 'Corresponde "Cumple".'
                      : `Corresponde "No cumple". ${esperado.motivo}`}
                  </p>
                )}
              </>
            )}
            <div className="app-campo fo-ancho">
              <label htmlFor="se-observaciones">
                {esVerificacionPs && esperado?.cumple && Number(datos.porcentajeEjecutado) < 100
                  ? "Justificación de la persona beneficiaria por no concluir el 100% (RO 7.2, criterio general 10)"
                  : "Observaciones"}
              </label>
              <textarea rows={3} {...campo("observaciones")} />
              {mensaje("observaciones")}
            </div>
            <div className="app-campo fo-ancho">
              <label htmlFor="se-formato">
                {datos.obligacion === "FINAL"
                  ? "FO-PB-509-A · Informe final de actividades firmado (PDF)"
                  : "Formato o minuta de la evaluación (PDF, opcional)"}
              </label>
              <ZonaArchivo id="se-formato" archivos={formato} accept=".pdf" invalida={Boolean(errores.formato)} onCambiar={setFormato} />
              {mensaje("formato")}
            </div>
          </div>

          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

          <div className="fo-acciones">
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
              {guardando ? "Guardando..." : "Registrar evaluación"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
