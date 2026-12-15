import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { CAUSAS_REINTEGRO, porSolicitud, totalPagado, validarReintegro } from "../utilidades/finanzas";
import { PROGRAMA_PS } from "../utilidades/plantaciones";
import { fechaLarga, pesos } from "../utilidades/reglas";
import SeguimientoReintegros from "./SeguimientoReintegros";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";
import "../componentes/ReportesCumplimiento.css"; // lista .rc-lista

// HU-4.2-01 · Gestión y notificación de reintegros (Unidad Jurídica, de Igualdad de Género y Erradicación de la
// Violencia). Consulta el expediente de quienes ya recibieron pagos, registra el motivo, el importe y los soportes
// del reintegro con la cuenta de PROBOSQUE, y Django lo notifica por correo. Con una determinación autorizada se
// registra el bloqueo: la persona ya no puede presentar nuevas solicitudes.
export default function Reintegros() {
  const { solicitudes, convocatorias, cargando, leerMinistraciones, leerReintegros, leerValesPlanta } = useAlmacen();
  const [pagadas, setPagadas] = useState(null); // null = cargando
  const [reintegros, setReintegros] = useState([]);
  const [vales, setVales] = useState([]); // Plantaciones: la planta entregada también se puede requerir
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    Promise.all([leerMinistraciones("?estado=PAGADA"), leerReintegros(), leerValesPlanta()])
      .then(([m, r, v]) => vigente && (setPagadas(m), setReintegros(r), setVales(v)))
      .catch((e) => vigente && (setPagadas([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || pagadas === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes...</p>;
  }

  const grupos = porSolicitud(pagadas);
  const filas = beneficiariosDe(convocatorias, solicitudes)
    .map((f) => ({
      ...f,
      plantaEntregada: f.programa === PROGRAMA_PS
        ? vales.filter((v) => v.solicitud === f.id && v.estado === "ENTREGADO").reduce((suma, v) => suma + v.cantidad, 0)
        : 0,
    }))
    .filter((f) => grupos[f.id] || f.plantaEntregada > 0)
    .map((f) => ({ ...f, pagado: totalPagado(grupos[f.id] ?? []), reintegros: reintegros.filter((r) => r.solicitud === f.id) }));
  const filaAbierta = filas.find((f) => f.id === abierta);

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Reintegros</h1>
      <p className="app-entrada">
        Registra el motivo, el importe y los soportes del reintegro y notifica a la persona beneficiaria la cuenta de
        PROBOSQUE donde debe devolver el apoyo. Con una determinación autorizada, registra el bloqueo para nuevas
        postulaciones.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <RequerirReintegro
          fila={filaAbierta}
          ultimo={reintegros[0]}
          onCerrar={() => setAbierta(null)}
          onRegistrado={(reintegro) => {
            setReintegros((antes) => [reintegro, ...antes]);
            setAviso(
              `${filaAbierta.folioProyecto}: reintegro de ${pesos(reintegro.importe)} registrado. ` +
                (reintegro.correoEnviado
                  ? "Se notificó por correo a la persona beneficiaria."
                  : "No se pudo enviar el correo; la persona lo verá en su cuenta. Avísale por otro medio.")
            );
            setAbierta(null);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">Todavía no hay personas beneficiarias con pagos o planta entregada: no hay nada que reintegrar.</p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Con pagos o planta</dt><dd>{filas.length}</dd></div>
            <div><dt>Reintegros requeridos</dt><dd>{reintegros.length}</dd></div>
            <div className="li-resumen--disponible"><dt>Con bloqueo</dt><dd>{reintegros.filter((r) => r.bloqueo).length}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col" className="li-numero">Pagado</th>
                  <th scope="col">Reintegros</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                    <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                    <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                    <td className="li-numero fi-importe">
                      {pesos(f.pagado)}
                      {f.plantaEntregada > 0 && <small>{f.plantaEntregada.toLocaleString("es-MX")} plantas</small>}
                    </td>
                    <td>
                      {f.reintegros.length === 0 ? (
                        "—"
                      ) : (
                        <>
                          {pesos(f.reintegros.reduce((suma, r) => suma + r.importe, 0))}
                          {f.reintegros.some((r) => r.bloqueo) && <> <span className="app-etiqueta app-etiqueta--alerta">Bloqueado</span></>}
                          <small>{f.reintegros.length} requerimiento(s)</small>
                        </>
                      )}
                    </td>
                    <td className="li-numero">
                      <button
                        type="button"
                        className="app-boton"
                        aria-label={`Abrir el expediente de ${f.folioProyecto}`}
                        onClick={() => {
                          setAviso("");
                          setAbierta(f.id);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Abrir expediente
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <SeguimientoReintegros
        reintegros={reintegros}
        onCambio={(nuevo, texto) => {
          setReintegros((antes) => antes.map((r) => (r.id === nuevo.id ? nuevo : r)));
          setAviso(texto);
        }}
      />
    </div>
  );
}

// La cuenta de PROBOSQUE la da Finanzas y casi no cambia: se propone la del último reintegro registrado
const vacio = (ultimo) => ({
  causa: "", motivo: "", importe: "", plantas: "", precioPlanta: "", banco: ultimo?.banco ?? "", clabe: ultimo?.clabe ?? "", titular: ultimo?.titular ?? "",
  bloqueo: false,
});

function RequerirReintegro({ fila, ultimo, onCerrar, onRegistrado }) {
  const { registrarReintegro } = useAlmacen();
  const [datos, setDatos] = useState(() => vacio(ultimo));
  const [soportes, setSoportes] = useState([]);
  const [determinacion, setDeterminacion] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const registrar = async (e) => {
    e.preventDefault();
    const reintegro = { ...datos, soportes, determinacion: datos.bloqueo ? determinacion[0] : undefined };
    const nuevos = validarReintegro(reintegro, fila.pagado);
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onRegistrado(await registrarReintegro(fila.id, reintegro));
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const porPlanta = datos.causa === "PLANTA_SIN_PLANTAR";
  // Cada causa solo se ofrece si hay de qué: dinero pagado o planta entregada
  const causas = Object.entries(CAUSAS_REINTEGRO).filter(([c]) => (c === "PLANTA_SIN_PLANTAR" ? fila.plantaEntregada > 0 : fila.pagado > 0));

  const campo = (nombre) => ({
    id: `re-${nombre}`,
    value: datos[nombre],
    onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
    "aria-invalid": Boolean(errores[nombre]),
  });
  const mensaje = (nombre) => errores[nombre] && <small className="fo-error">{errores[nombre]}</small>;

  return (
    <section className="app-panel co-editor" aria-labelledby="re-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="re-titulo">Reintegro</h2>
          <p className="co-folio">
            {fila.folioProyecto} · {fila.nombre} · {nombrePrograma(fila.programa)} · pagado {pesos(fila.pagado)}
          </p>
        </div>
        <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
      </header>

      {fila.reintegros.length > 0 && (
        <div>
          <h3 className="app-subtitulo">Reintegros requeridos</h3>
          <ul className="rc-lista">
            {fila.reintegros.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{pesos(r.importe)} · {r.causaTexto}</strong>
                  <small>Notificado el {fechaLarga(r.notificadoEl)}{r.bloqueo ? " · con bloqueo" : ""}</small>
                  <p>{r.motivo}</p>
                </div>
                <div className="rc-archivos">
                  {r.soportes.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.nombre}</a>)}
                  {r.determinacionUrl && <a href={r.determinacionUrl} target="_blank" rel="noreferrer">{r.determinacionNombre}</a>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={registrar} noValidate>
        <h3 className="app-subtitulo">Requerir reintegro</h3>
        <div className="fo-campos">
          <div className="app-campo">
            <label htmlFor="re-causa">Causa</label>
            <select {...campo("causa")}>
              <option value="">Elige...</option>
              {causas.map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
            </select>
            {mensaje("causa")}
          </div>
          {porPlanta ? (
            <>
              <div className="app-campo">
                <label htmlFor="re-plantas">Plantas sin establecer (se entregaron {fila.plantaEntregada.toLocaleString("es-MX")})</label>
                <input type="number" min="1" step="1" max={fila.plantaEntregada} {...campo("plantas")} />
                {mensaje("plantas")}
              </div>
              <div className="app-campo">
                <label htmlFor="re-precioPlanta">Precio oficial o costo de producción por planta (MXN)</label>
                <input type="number" min="0" step="0.01" {...campo("precioPlanta")} />
                <small>Importe a reintegrar: {pesos(Number(datos.plantas) * Number(datos.precioPlanta) || 0)}</small>
                {mensaje("precioPlanta")}
              </div>
            </>
          ) : (
            <div className="app-campo">
              <label htmlFor="re-importe">Importe a reintegrar (MXN)</label>
              <input type="number" min="0" step="0.01" max={fila.pagado} {...campo("importe")} />
              {mensaje("importe")}
            </div>
          )}
          <div className="app-campo fo-ancho">
            <label htmlFor="re-motivo">Motivo (lo verá la persona beneficiaria)</label>
            <textarea rows={3} {...campo("motivo")} />
            {mensaje("motivo")}
          </div>
          <div className="app-campo">
            <label htmlFor="re-banco">Banco de la cuenta de PROBOSQUE</label>
            <input type="text" {...campo("banco")} />
            {mensaje("banco")}
          </div>
          <div className="app-campo">
            <label htmlFor="re-clabe">CLABE de PROBOSQUE</label>
            <input type="text" inputMode="numeric" maxLength={18} className="fo-clabe" {...campo("clabe")} />
            {mensaje("clabe")}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="re-titular">Titular de la cuenta</label>
            <input type="text" {...campo("titular")} />
            {mensaje("titular")}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="re-soportes">Soportes del reintegro (acuerdo del Comité, actas, dictámenes · PDF, JPG o PNG)</label>
            <ZonaArchivo id="re-soportes" archivos={soportes} multiple accept=".pdf,.jpg,.jpeg,.png" invalida={Boolean(errores.soportes)} onCambiar={setSoportes} />
            {mensaje("soportes")}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="re-bloqueo" className="fi-casilla">
              <input id="re-bloqueo" type="checkbox" checked={datos.bloqueo} onChange={(e) => setDatos({ ...datos, bloqueo: e.target.checked })} />
              <span>Registrar bloqueo: existe una determinación autorizada y la persona no podrá presentar nuevas solicitudes</span>
            </label>
          </div>
          {datos.bloqueo && (
            <div className="app-campo fo-ancho">
              <label htmlFor="re-determinacion">Determinación autorizada (PDF)</label>
              <ZonaArchivo id="re-determinacion" archivos={determinacion} accept=".pdf" invalida={Boolean(errores.determinacion)} onCambiar={setDeterminacion} />
              {mensaje("determinacion")}
            </div>
          )}
        </div>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <div className="fo-acciones">
          <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
            {guardando ? "Guardando..." : "Registrar y notificar"}
          </button>
        </div>
      </form>
    </section>
  );
}
