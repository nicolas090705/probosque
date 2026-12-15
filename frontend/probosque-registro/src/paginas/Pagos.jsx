import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { nombreSolicitante } from "../utilidades/resultados";
import { ETIQUETA_MINISTRACION, TONO_MINISTRACION, nombreMinistracion, validarPago } from "../utilidades/finanzas";
import { PROGRAMA_PS } from "../utilidades/plantaciones";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";
import "../componentes/ReportesCumplimiento.css"; // lista .rc-lista

// HU-4.1-03 · Emisión de cheques o depósitos (Dirección de Administración, Finanzas y de Gestión Documental).
// Consulta las ministraciones turnadas, sus soportes y los datos bancarios de la persona beneficiaria;
// emite el cheque o el depósito y registra la operación (importe, fecha, referencia y comprobante).
export default function Pagos() {
  const { solicitudes, convocatorias, leerMinistraciones } = useAlmacen();
  const [ministraciones, setMinistraciones] = useState(null); // null = cargando
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMinistraciones()
      .then((m) => vigente && setMinistraciones(m.filter((x) => x.estado !== "PROGRAMADA")))
      .catch((e) => vigente && (setMinistraciones([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ministraciones === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando pagos...</p>;

  const datosDe = (m) => {
    const solicitud = solicitudes.find((s) => s.id === m.solicitud);
    const convocatoria = convocatorias.find((c) => c.id === solicitud?.convocatoriaId);
    return { nombre: solicitud ? nombreSolicitante(solicitud) : m.folio, programa: convocatoria?.programa ?? "" };
  };
  // Primero las que esperan pago (las más antiguas arriba), después las pagadas
  const filas = [...ministraciones].sort((a, b) =>
    a.estado === b.estado ? String(a.turnadaEl).localeCompare(String(b.turnadaEl)) : a.estado === "EN_TRAMITE" ? -1 : 1
  );
  const porPagar = filas.filter((m) => m.estado === "EN_TRAMITE");
  const abiertaM = filas.find((m) => m.id === abierta);

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Pagos</h1>
      <p className="app-entrada">
        Tramita la emisión del cheque o del depósito de cada solicitud turnada por el Área Responsable del Programa y registra la
        operación para documentar la entrega del apoyo.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {abiertaM && (
        <RegistroPago
          ministracion={abiertaM}
          datos={datosDe(abiertaM)}
          onCerrar={() => setAbierta(null)}
          onPagada={(pagada) => {
            setMinistraciones((antes) => antes.map((m) => (m.id === pagada.id ? pagada : m)));
            setAviso(
              `${pagada.folioProyecto}: se registró el pago de la ministración ${pagada.numero} (${pesos(pagada.importe)}). ` +
                (pagada.correoEnviado
                  ? "Se avisó por correo a la persona beneficiaria."
                  : "No se pudo enviar el correo a la persona beneficiaria; el pago sí quedó registrado.")
            );
            setAbierta(null);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">No hay solicitudes de cheque turnadas. El Área Responsable del Programa las turna cuando están completas.</p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Por pagar</dt><dd>{porPagar.length}</dd></div>
            <div><dt>Importe por pagar</dt><dd>{pesos(porPagar.reduce((suma, m) => suma + m.monto, 0))}</dd></div>
            <div className="li-resumen--disponible">
              <dt>Pagado</dt><dd>{pesos(filas.reduce((suma, m) => suma + (m.importe ?? 0), 0))}</dd>
            </div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Ministración</th>
                  <th scope="col" className="li-numero">Monto</th>
                  <th scope="col">Estado</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((m) => {
                  const { nombre, programa } = datosDe(m);
                  return (
                    <tr key={m.id} className={m.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{m.folioProyecto}<small>{m.folio}</small></td>
                      <td>{nombre}<small>{nombrePrograma(programa)}</small></td>
                      <td>{nombreMinistracion(m)}<small>Turnada el {fechaLarga(m.turnadaEl)}</small></td>
                      <td className="li-numero fi-importe">{pesos(m.monto)}</td>
                      <td>
                        <span className={`app-etiqueta ${TONO_MINISTRACION[m.estado] ?? ""}`}>{ETIQUETA_MINISTRACION[m.estado]}</span>
                        {m.pagadaEl && <small>{m.formaPagoTexto} · {m.referencia}</small>}
                        {m.pagadaEl && (
                          <small>
                            {m.recibida ? `La persona lo recibió el ${fechaLarga(m.recibidaEl)}`
                            : m.recibida === false ? `No lo ha recibido: ${m.notaRecepcion}` : "Falta que la persona confirme si lo recibió"}
                          </small>
                        )}
                      </td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className="app-boton"
                          aria-label={`Abrir el pago de ${m.folioProyecto}, ministración ${m.numero}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(m.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {m.estado === "EN_TRAMITE" ? "Registrar pago" : "Consultar"}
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

// Soportes, datos bancarios y formulario del pago de una ministración
function RegistroPago({ ministracion: m, datos, onCerrar, onPagada }) {
  const { soportesDeFormalizacion, registrarPago } = useAlmacen();
  const [cuenta, setCuenta] = useState(undefined); // undefined = cargando · null = sin datos bancarios
  const [pago, setPago] = useState({ formaPago: "TRANSFERENCIA", importe: String(m.monto), referencia: "", pagadaEl: "", justificacionCheque: "" });
  const [vistoBueno, setVistoBueno] = useState([]);
  const [comprobante, setComprobante] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const hoy = hoyISO();

  useEffect(() => {
    let vigente = true;
    setCuenta(undefined);
    soportesDeFormalizacion(m.solicitud)
      .then((c) => vigente && setCuenta(c))
      .catch((e) => vigente && (setCuenta(null), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la solicitud
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.solicitud]);

  const registrar = async (e) => {
    e.preventDefault();
    const datosPago = { ...pago, comprobante: comprobante[0], vistoBuenoCheque: vistoBueno[0] };
    const nuevos = validarPago(datosPago, m, { hoy, tieneCuenta: Boolean(cuenta), programa: datos.programa });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onPagada(await registrarPago(m, datosPago));
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const campo = (nombre) => ({
    id: `pa-${nombre}`,
    value: pago[nombre],
    onChange: (e) => setPago({ ...pago, [nombre]: e.target.value }),
    "aria-invalid": Boolean(errores[nombre]),
  });
  const mensaje = (nombre) => errores[nombre] && <small className="fo-error">{errores[nombre]}</small>;

  return (
    <section className="app-panel co-editor" aria-labelledby="pa-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="pa-titulo">Pago · {nombreMinistracion(m)}</h2>
          <p className="co-folio">{m.folioProyecto} · {datos.nombre} · {nombrePrograma(datos.programa)} · {pesos(m.monto)}</p>
        </div>
        <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
      </header>

      <div className="fo-soportes">
        <div>
          <h3 className="app-subtitulo">Soportes de la solicitud de cheque</h3>
          <ul className="rc-lista">
            {m.soportes.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{s.tipoTexto}</strong>
                  <a href={s.url} target="_blank" rel="noreferrer">{s.nombre}</a>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="app-subtitulo">Datos bancarios del beneficiario</h3>
          {cuenta === undefined && <p className="fo-nota" role="status">Cargando datos bancarios...</p>}
          {cuenta === null && <p className="app-aviso app-aviso--alerta fo-sin-cuenta">Sin datos bancarios: solo se puede pagar con cheque.</p>}
          {cuenta && (
            <dl className="app-datos">
              <dt>Titular</dt>
              <dd>{cuenta.titular}</dd>
              <dt>CLABE</dt>
              <dd className="fo-clabe">{cuenta.clabe}</dd>
              <dt>Banco</dt>
              <dd>{cuenta.banco || "Sin capturar"}</dd>
              <dt>Estado de cuenta</dt>
              <dd><a href={cuenta.estadoCuentaUrl} target="_blank" rel="noreferrer">{cuenta.estadoCuentaNombre}</a></dd>
            </dl>
          )}
        </div>
      </div>

      {m.estado === "PAGADA" ? (
        <div>
          <h3 className="app-subtitulo">Operación registrada</h3>
          <dl className="app-datos">
            <dt>Forma de pago</dt>
            <dd>{m.formaPagoTexto}</dd>
            <dt>Importe</dt>
            <dd>{pesos(m.importe)}</dd>
            <dt>Fecha</dt>
            <dd>{fechaLarga(m.pagadaEl)}</dd>
            <dt>Referencia</dt>
            <dd>{m.referencia}</dd>
            <dt>Comprobante</dt>
            <dd><a href={m.comprobanteUrl} target="_blank" rel="noreferrer">{m.comprobanteNombre}</a></dd>
            {m.justificacionCheque && (
              <>
                <dt>Causa del cheque</dt>
                <dd>{m.justificacionCheque} · <a href={m.vistoBuenoChequeUrl} target="_blank" rel="noreferrer">visto bueno</a></dd>
              </>
            )}
            <dt>Aviso al beneficiario</dt>
            <dd>{m.notificadaEl ? `Notificado el ${fechaLarga(m.notificadaEl)}` : "Pendiente (lo envía la Ventanilla)"}</dd>
          </dl>
        </div>
      ) : (
        <form onSubmit={registrar} noValidate>
          <h3 className="app-subtitulo">Registrar la operación</h3>
          <p className="fo-nota">
            El apoyo se entrega por transferencia; el cheque es solo para casos excepcionales con causa justificada.
          </p>
          <div className="fo-campos">
            <div className="app-campo">
              <label htmlFor="pa-formaPago">Forma de pago</label>
              <select {...campo("formaPago")}>
                <option value="TRANSFERENCIA">Depósito por transferencia</option>
                <option value="CHEQUE">Cheque</option>
              </select>
              {mensaje("formaPago")}
            </div>
            <div className="app-campo">
              <label htmlFor="pa-importe">Importe (MXN)</label>
              <input type="number" min="0" step="0.01" {...campo("importe")} />
              {mensaje("importe")}
            </div>
            <div className="app-campo">
              <label htmlFor="pa-referencia">{pago.formaPago === "CHEQUE" ? "Número de cheque" : "Clave de rastreo"}</label>
              <input type="text" {...campo("referencia")} />
              {mensaje("referencia")}
            </div>
            <div className="app-campo">
              <label htmlFor="pa-pagadaEl">Fecha del pago</label>
              <input type="date" min={m.turnadaEl} max={hoy} {...campo("pagadaEl")} />
              {mensaje("pagadaEl")}
            </div>
            <div className="app-campo fo-ancho">
              <label htmlFor="pa-comprobante">
                {pago.formaPago === "CHEQUE" ? "Copia del cheque (PDF)" : "Comprobante del depósito (PDF)"}
              </label>
              <ZonaArchivo id="pa-comprobante" archivos={comprobante} accept=".pdf" invalida={Boolean(errores.comprobante)} onCambiar={setComprobante} />
              {mensaje("comprobante")}
            </div>
            {pago.formaPago === "CHEQUE" && datos.programa === PROGRAMA_PS && (
              <>
                <div className="app-campo fo-ancho">
                  <label htmlFor="pa-justificacionCheque">Causa que justifica el cheque (RO PS 7.1)</label>
                  <textarea rows={2} {...campo("justificacionCheque")} />
                  {mensaje("justificacionCheque")}
                </div>
                <div className="app-campo fo-ancho">
                  <label htmlFor="pa-vistoBueno">Visto bueno de la Dirección de Restauración y Fomento Forestal (PDF)</label>
                  <ZonaArchivo id="pa-vistoBueno" archivos={vistoBueno} accept=".pdf" invalida={Boolean(errores.vistoBuenoCheque)} onCambiar={setVistoBueno} />
                  {mensaje("vistoBuenoCheque")}
                </div>
              </>
            )}
          </div>
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
              {guardando ? "Guardando..." : "Registrar pago"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
