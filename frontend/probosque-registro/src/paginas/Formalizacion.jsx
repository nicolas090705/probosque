import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe, firmaTardia, numeroContrato, validarFormalizacion } from "../utilidades/contratos";
import { fechaHora } from "../utilidades/documentos";
import { PROGRAMA_PS, ultimoDiaHabilDeSeptiembre } from "../utilidades/plantaciones";
import "../componentes/FirmaContrato.css"; // .fc-huella
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import "./Listados.css"; // misma tabla y resumen que los listados del Comité
import "./Contratos.css";
import "./Formalizacion.css";

// HU-2.8-01 · Formalización de contratos y asignación de fechas (Instancia Ejecutora).
// Lista a las personas beneficiarias que ya recibieron su contrato de adhesión. En cada una se registra
// la fecha de firma y el contrato firmado (PDF) y se asigna la fecha límite de las obligaciones.
// Los datos bancarios que capturó el beneficiario (HU-2.9-01) se muestran como parte de los soportes.
export default function Formalizacion() {
  const { solicitudes, convocatorias, cargando, leerFormalizaciones, leerFirmas } = useAlmacen();
  const [formalizaciones, setFormalizaciones] = useState(null); // null = cargando
  const [firmas, setFirmas] = useState({}); // Plantaciones: { [idSolicitud]: firma con botón del beneficiario }
  const [abierta, setAbierta] = useState(null); // id de la solicitud que se está formalizando
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerFormalizaciones()
      .then((f) => vigente && setFormalizaciones(f))
      .catch((e) => vigente && (setFormalizaciones({}), setError(e.message)));
    leerFirmas().then((f) => vigente && setFirmas(f)).catch(() => {}); // sin firmas se formaliza en papel
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const beneficiarios = beneficiariosDe(convocatorias, solicitudes);
  const filas = beneficiarios.filter((f) => f.envio); // solo se formaliza un contrato que ya se envió
  const sinEnvio = beneficiarios.length - filas.length;
  const formalizados = filas.filter((f) => formalizaciones?.[f.id]).length;
  const filaAbierta = filas.find((f) => f.id === abierta);

  if ((cargando && convocatorias.length === 0) || formalizaciones === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando contratos...</p>;
  }

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Formalización de contratos</h1>
      <p className="app-entrada">
        Registra la firma del contrato de adhesión de cada persona beneficiaria, adjunta el contrato firmado y
        asigna la fecha límite para cumplir sus obligaciones. Los datos bancarios que capturó el beneficiario
        forman parte de los soportes del expediente.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <EditorFormalizacion
          fila={filaAbierta}
          formalizacion={formalizaciones[filaAbierta.id]}
          firma={firmas[filaAbierta.id]}
          onCancelar={() => setAbierta(null)}
          onGuardada={(id, formalizacion) => {
            setFormalizaciones((antes) => ({ ...antes, [id]: formalizacion }));
            setAbierta(null);
            setAviso(`${filaAbierta.folioProyecto}: contrato formalizado. Obligaciones hasta el ${fechaLarga(formalizacion.fechaLimite)}.`);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay contratos enviados. Aparecen aquí cuando se envía el contrato de adhesión al beneficiario
          (pantalla "Contratos de adhesión").
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Contratos enviados</dt><dd>{filas.length}</dd></div>
            <div><dt>Por formalizar</dt><dd>{filas.length - formalizados}</dd></div>
            <div className="li-resumen--disponible"><dt>Formalizados</dt><dd>{formalizados}</dd></div>
          </dl>
          {sinEnvio > 0 && (
            <p className="fo-nota">
              {sinEnvio} persona(s) beneficiaria(s) todavía no reciben su contrato; se envía en "Contratos de adhesión".
            </p>
          )}

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Contrato enviado</th>
                  <th scope="col">Formalización</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const formalizacion = formalizaciones[f.id];
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">
                        {f.folioProyecto}
                        <small>{f.folio}</small>
                      </td>
                      <td>
                        {f.nombre}
                        <small>{nombrePrograma(f.programa)} {f.ejercicio}</small>
                      </td>
                      <td>
                        {numeroContrato(f.folioProyecto)}
                        <small>{fechaLarga(f.envio.fecha)}</small>
                      </td>
                      <td>
                        {formalizacion ? (
                          <>
                            <span className="app-etiqueta">Firmado el {fechaLarga(formalizacion.firmadoEl)}</span>
                            <small>Obligaciones hasta el {fechaLarga(formalizacion.fechaLimite)}</small>
                          </>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--alerta">Por formalizar</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className={`app-boton ${formalizacion ? "" : "app-boton--primario"}`}
                          aria-label={`${formalizacion ? "Corregir" : "Registrar"} la formalización de ${f.folioProyecto}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(f.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {formalizacion ? "Corregir" : "Registrar formalización"}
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

// Formulario de una fila: soportes del expediente (contrato enviado y datos bancarios) y los datos de la firma
function EditorFormalizacion({ fila, formalizacion, firma, onCancelar, onGuardada }) {
  const { soportesDeFormalizacion, registrarFormalizacion } = useAlmacen();
  const [cuenta, setCuenta] = useState(undefined); // undefined = cargando · null = sin datos bancarios
  const [datos, setDatos] = useState({
    firmadoEl: formalizacion?.firmadoEl ?? "",
    fechaLimite: formalizacion?.fechaLimite ?? "",
    causaFirmaTardia: formalizacion?.causaFirmaTardia ?? "",
  });
  const [archivo, setArchivo] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const hoy = hoyISO();

  useEffect(() => {
    let vigente = true;
    soportesDeFormalizacion(fila.id)
      .then((c) => vigente && setCuenta(c))
      .catch((e) => vigente && (setCuenta(null), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la fila
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id]);

  // RO PS 7.2, criterio general 5: en Plantaciones las actividades concluyen el último día hábil de septiembre
  const firmadoEl = firma?.firmadoEn.slice(0, 10) || datos.firmadoEl;
  const tope = fila.programa === PROGRAMA_PS && firmadoEl ? ultimoDiaHabilDeSeptiembre(firmadoEl) : "";

  const guardar = async (e) => {
    e.preventDefault();
    const nuevos = validarFormalizacion(
      firma
        ? { ...datos, firmadoEl: firma.firmadoEn.slice(0, 10), contratoFirmado: true }
        : { ...datos, contratoFirmado: archivo[0] },
      { envio: fila.envio.fecha, hoy, yaTieneArchivo: Boolean(formalizacion), limiteFirma: fila.fechaLimiteFirma, tope }
    );
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onGuardada(fila.id, await registrarFormalizacion(fila.id, {
        ...datos,
        firmadoEl: firma ? "" : datos.firmadoEl, // con firma de botón la fecha la pone Django
        contratoFirmado: firma ? null : archivo[0] ?? null,
      }));
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  const sinCuenta = cuenta === null;

  return (
    <section className="app-panel co-editor" aria-labelledby="fo-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="fo-titulo">{formalizacion ? "Corregir formalización" : "Registrar formalización"}</h2>
          <p className="co-folio">{fila.folioProyecto} · {fila.nombre}</p>
        </div>
      </header>

      <div className="fo-soportes">
        <div>
          <h3 className="app-subtitulo">Contrato de adhesión</h3>
          <dl className="app-datos">
            <dt>Número</dt>
            <dd>{numeroContrato(fila.folioProyecto)}</dd>
            <dt>Enviado al beneficiario</dt>
            <dd>{fechaLarga(fila.envio.fecha)}</dd>
            {firma && (
              <>
                <dt>Firmó con el botón</dt>
                <dd>{fechaHora(firma.firmadoEn)} · {firma.firmante}</dd>
                <dt>Huella SHA-256</dt>
                <dd className="fc-huella">{firma.huella}</dd>
                <dt>Contrato que firmó</dt>
                <dd><a href={firma.contratoUrl} target="_blank" rel="noreferrer">{firma.contratoNombre}</a></dd>
              </>
            )}
            {!firma && !formalizacion && fila.programa === PROGRAMA_PS && (
              <>
                <dt>Firma</dt>
                <dd>La persona todavía no firma en el sistema. Puedes esperar a que firme o registrar una firma en papel.</dd>
              </>
            )}
            {formalizacion && (
              <>
                <dt>Contrato firmado</dt>
                <dd>
                  <a href={formalizacion.contratoFirmadoUrl} target="_blank" rel="noreferrer">
                    {formalizacion.contratoFirmadoNombre}
                  </a>
                </dd>
              </>
            )}
          </dl>
        </div>
        <div>
          <h3 className="app-subtitulo">Datos bancarios del beneficiario</h3>
          {cuenta === undefined && <p className="fo-nota" role="status">Cargando datos bancarios...</p>}
          {sinCuenta && (
            <p className="app-aviso app-aviso--alerta fo-sin-cuenta" role="status">
              El beneficiario todavía no captura su CLABE ni su estado de cuenta (lo hace en "Mis solicitudes" con su
              cuenta). Sin esos soportes no se puede formalizar el contrato.
            </p>
          )}
          {cuenta && (
            <dl className="app-datos">
              <dt>Titular</dt>
              <dd>{cuenta.titular}</dd>
              <dt>CLABE</dt>
              <dd className="fo-clabe">{cuenta.clabe}</dd>
              <dt>Banco</dt>
              <dd>{cuenta.banco || "Sin capturar"}</dd>
              <dt>Estado de cuenta</dt>
              <dd>
                <a href={cuenta.estadoCuentaUrl} target="_blank" rel="noreferrer">{cuenta.estadoCuentaNombre}</a>
              </dd>
            </dl>
          )}
        </div>
      </div>

      <form onSubmit={guardar} noValidate>
        <div className="fo-campos">
          {!firma && (
          <div className="app-campo">
            <label htmlFor="fo-firmado">Fecha de firma del contrato</label>
            <input
              id="fo-firmado"
              type="date"
              min={fila.envio.fecha}
              max={hoy}
              value={datos.firmadoEl}
              onChange={(e) => setDatos({ ...datos, firmadoEl: e.target.value })}
              aria-invalid={Boolean(errores.firmadoEl)}
            />
            {fila.fechaLimiteFirma && (
              <small className="fo-nota">Plazo para firmar: {fechaLarga(fila.fechaLimiteFirma)} (10 días hábiles, RO 8.1.9.2 e)</small>
            )}
            {errores.firmadoEl && <small className="fo-error">{errores.firmadoEl}</small>}
          </div>
          )}
          <div className="app-campo">
            <label htmlFor="fo-limite">Fecha límite de las obligaciones</label>
            <input
              id="fo-limite"
              type="date"
              min={firma?.firmadoEn.slice(0, 10) || datos.firmadoEl || fila.envio.fecha}
              max={tope || undefined}
              value={datos.fechaLimite}
              onChange={(e) => setDatos({ ...datos, fechaLimite: e.target.value })}
              aria-invalid={Boolean(errores.fechaLimite)}
            />
            {tope && <small>A más tardar el {fechaLarga(tope)}: último día hábil de septiembre (RO 7.2).</small>}
            {errores.fechaLimite && <small className="fo-error">{errores.fechaLimite}</small>}
          </div>
          {!firma && (
          <div className="app-campo fo-ancho">
            <label htmlFor="fo-contrato">Contrato firmado (PDF)</label>
            <ZonaArchivo
              id="fo-contrato"
              archivos={archivo}
              accept=".pdf"
              invalida={Boolean(errores.contratoFirmado)}
              texto={
                formalizacion
                  ? `Actual: ${formalizacion.contratoFirmadoNombre}. Arrastra otro para reemplazarlo`
                  : "Arrastra aquí el contrato firmado y escaneado, o haz clic para elegirlo"
              }
              onCambiar={setArchivo}
            />
            {errores.contratoFirmado && <small className="fo-error">{errores.contratoFirmado}</small>}
          </div>
          )}
          {firmaTardia(firmadoEl, fila.fechaLimiteFirma) && (
            <div className="app-campo fo-ancho">
              <label htmlFor="fo-causa">Causa justificada de la firma fuera de plazo</label>
              <textarea
                id="fo-causa"
                rows={2}
                value={datos.causaFirmaTardia}
                onChange={(e) => setDatos({ ...datos, causaFirmaTardia: e.target.value })}
                aria-invalid={Boolean(errores.causaFirmaTardia)}
              />
              <small className="fo-nota">Sin causa justificada procede la baja del programa (RO 8.1.9.2 e).</small>
              {errores.causaFirmaTardia && <small className="fo-error">{errores.causaFirmaTardia}</small>}
            </div>
          )}
        </div>

        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
          <button type="submit" className="app-boton app-boton--primario" disabled={guardando || sinCuenta || cuenta === undefined}>
            {guardando ? "Guardando..." : formalizacion ? "Guardar corrección" : "Registrar formalización"}
          </button>
        </div>
      </form>
    </section>
  );
}
