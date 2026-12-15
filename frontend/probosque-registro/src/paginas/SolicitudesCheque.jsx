import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { nombreSolicitante } from "../utilidades/resultados";
import {
  ETIQUETA_MINISTRACION, TIPOS_SOPORTE, TONO_MINISTRACION, clabeCorta, nombreMinistracion, validarSoporte,
} from "../utilidades/finanzas";
import { solicitudChequeDe } from "../utilidades/documentos";
import { pdfComoArchivo } from "../utilidades/pdf";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";
import "../componentes/ReportesCumplimiento.css"; // lista .rc-lista

// HU-4.1-02 · Soportes de la solicitud de cheque (Área Responsable del Programa, RO RHF 10.1 l y o; la HU la llama "Departamento de Servicios Ambientales").
// Por cada ministración por pagar se integran y consultan los soportes, junto con lo que ya está en el expediente
// (contrato firmado y datos bancarios). Cuando no falta nada, la solicitud de cheque se turna a Finanzas.
export default function SolicitudesCheque() {
  const { solicitudes, convocatorias, leerMinistraciones } = useAlmacen();
  const [ministraciones, setMinistraciones] = useState(null); // null = cargando
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMinistraciones()
      .then((m) => vigente && setMinistraciones(m))
      .catch((e) => vigente && (setMinistraciones([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ministraciones === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando solicitudes de cheque...</p>;

  const reemplazar = (nueva) => setMinistraciones((antes) => antes.map((m) => (m.id === nueva.id ? nueva : m)));
  const datosDe = (m) => {
    const solicitud = solicitudes.find((s) => s.id === m.solicitud);
    const convocatoria = convocatorias.find((c) => c.id === solicitud?.convocatoriaId);
    return { solicitud, convocatoria, nombre: solicitud ? nombreSolicitante(solicitud) : m.folio, programa: convocatoria?.programa ?? "" };
  };
  const porPagar = ministraciones.filter((m) => m.estado !== "PAGADA");
  const abiertaM = ministraciones.find((m) => m.id === abierta);

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Solicitudes de cheque</h1>
      <p className="app-entrada">
        Integra la documentación comprobatoria de cada ministración y turna la solicitud de cheque a la Dirección de
        Administración y Finanzas para que emita el pago.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {abiertaM && (
        <Expediente
          ministracion={abiertaM}
          datos={datosDe(abiertaM)}
          onCerrar={() => setAbierta(null)}
          onCambio={(nueva, texto) => {
            reemplazar(nueva);
            if (texto) {
              setAviso(texto);
              setAbierta(null);
            }
          }}
        />
      )}

      {porPagar.length === 0 ? (
        <p className="app-vacio">
          No hay ministraciones por tramitar. Aparecen aquí cuando el Comité asigna el esquema de pago de un expediente.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Por integrar</dt><dd>{porPagar.filter((m) => m.estado === "PROGRAMADA").length}</dd></div>
            <div><dt>Turnadas a Finanzas</dt><dd>{porPagar.filter((m) => m.estado === "EN_TRAMITE").length}</dd></div>
            <div className="li-resumen--disponible">
              <dt>Pagadas</dt><dd>{ministraciones.length - porPagar.length}</dd>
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
                {porPagar.map((m) => {
                  const { nombre, programa } = datosDe(m);
                  return (
                    <tr key={m.id} className={m.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{m.folioProyecto}<small>{m.folio}</small></td>
                      <td>{nombre}<small>{nombrePrograma(programa)}</small></td>
                      <td>{nombreMinistracion(m)}<small>{m.soportes.length} soporte(s)</small></td>
                      <td className="li-numero fi-importe">{pesos(m.monto)}</td>
                      <td>
                        <span className={`app-etiqueta ${TONO_MINISTRACION[m.estado] ?? ""}`}>{ETIQUETA_MINISTRACION[m.estado]}</span>
                        {m.turnadaEl && <small>Turnada el {fechaLarga(m.turnadaEl)}</small>}
                      </td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className="app-boton"
                          aria-label={`Abrir la solicitud de cheque de ${m.folioProyecto}, ministración ${m.numero}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(m.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {m.estado === "PROGRAMADA" ? "Integrar soportes" : "Consultar"}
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

// Expediente de una ministración: lo que ya está en el expediente, sus soportes y el formulario para agregar más
function Expediente({ ministracion: m, datos, onCerrar, onCambio }) {
  const { leerFormalizaciones, soportesDeFormalizacion, subirSoporteMinistracion, turnarMinistracion } = useAlmacen();
  const [expediente, setExpediente] = useState(null); // { formalizacion, cuenta }
  const [tipo, setTipo] = useState("");
  const [archivo, setArchivo] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    setExpediente(null);
    Promise.all([leerFormalizaciones(), soportesDeFormalizacion(m.solicitud)])
      .then(([f, cuenta]) => vigente && setExpediente({ formalizacion: f[m.solicitud], cuenta }))
      .catch((e) => vigente && (setExpediente({}), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la solicitud
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.solicitud]);

  const trabajar = async (accion) => {
    setGuardando(true);
    setError("");
    try {
      await accion();
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const adjuntar = (e) => {
    e.preventDefault();
    const nuevos = validarSoporte({ tipo, archivo: archivo[0] });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    trabajar(async () => {
      onCambio(await subirSoporteMinistracion(m, { tipo, archivo: archivo[0] }));
      setTipo("");
      setArchivo([]);
    });
  };

  // La solicitud de cheque la arma el sistema con los datos del expediente (sin redactar ni escanear). El oficio de
  // la Delegación Regional no: lo emite la Delegación y el Área Responsable lo adjunta abajo
  const GENERABLES = { SOLICITUD_CHEQUE: solicitudChequeDe };
  const faltanGenerar = Object.keys(GENERABLES).filter((t) => !m.soportes.some((s) => s.tipo === t));
  const generar = () =>
    trabajar(async () => {
      let actual = m;
      for (const t of faltanGenerar) {
        const documento = GENERABLES[t]({
          ministracion: m, solicitud: datos.solicitud, convocatoria: datos.convocatoria,
          cuenta: expediente?.cuenta, nombre: datos.nombre, hoy: hoyISO(),
        });
        actual = await subirSoporteMinistracion(actual, { tipo: t, archivo: await pdfComoArchivo(documento) });
      }
      onCambio(actual);
    });

  const turnar = () =>
    trabajar(async () => {
      const turnada = await turnarMinistracion(m);
      onCambio(turnada, `${m.folioProyecto}: la solicitud de cheque de la ministración ${m.numero} se turnó a Finanzas.`);
    });

  return (
    <section className="app-panel co-editor" aria-labelledby="sc-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="sc-titulo">Solicitud de cheque · {nombreMinistracion(m)}</h2>
          <p className="co-folio">{m.folioProyecto} · {datos.nombre} · {pesos(m.monto)} · {m.esquema}</p>
        </div>
        <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
      </header>

      <div className="fo-soportes">
        <div>
          <h3 className="app-subtitulo">En el expediente</h3>
          {expediente === null ? (
            <p className="fo-nota" role="status">Cargando expediente...</p>
          ) : (
            <dl className="app-datos">
              <dt>Programa</dt>
              <dd>{nombrePrograma(datos.programa)}</dd>
              <dt>Contrato firmado</dt>
              <dd>
                {expediente.formalizacion ? (
                  <a href={expediente.formalizacion.contratoFirmadoUrl} target="_blank" rel="noreferrer">
                    {expediente.formalizacion.contratoFirmadoNombre}
                  </a>
                ) : "Sin formalizar"}
              </dd>
              <dt>Cuenta bancaria</dt>
              <dd>
                {expediente.cuenta ? (
                  <>
                    {expediente.cuenta.banco || "Banco sin capturar"} · CLABE {clabeCorta(expediente.cuenta.clabe)} ·{" "}
                    <a href={expediente.cuenta.estadoCuentaUrl} target="_blank" rel="noreferrer">estado de cuenta</a>
                  </>
                ) : "Sin datos bancarios"}
              </dd>
            </dl>
          )}
        </div>
        <div>
          <h3 className="app-subtitulo">Soportes de la solicitud</h3>
          {m.soportes.length === 0 ? (
            <p className="rc-vacio">Todavía no hay soportes.</p>
          ) : (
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
          )}
        </div>
      </div>

      {m.estado !== "PROGRAMADA" ? (
        <p className="app-aviso" role="status">
          La solicitud de cheque se turnó a Finanzas el {fechaLarga(m.turnadaEl)}; ya no se le agregan soportes.
        </p>
      ) : (
        <>
          {datos.programa !== "guardabosques" && !m.soportes.some((s) => s.tipo === "OFICIO_DELEGACION") && (
            <p className="app-aviso" role="status">
              Falta el oficio de solicitud de pago de la Delegación Regional Forestal {datos.solicitud?.delegacion}. La
              Delegación lo emite en su pantalla "Oficios de pago" y aparece aquí en automático.
            </p>
          )}
          {faltanGenerar.length > 0 && (
            <div className="fi-generar">
              <p className="fo-nota">
                El sistema genera en PDF, con los datos del expediente: {faltanGenerar.map((t) => TIPOS_SOPORTE[t]).join(" · ")}.
              </p>
              <button type="button" className="app-boton app-boton--primario" disabled={guardando || expediente === null} onClick={generar}>
                {guardando ? "Generando..." : "Generar documentos"}
              </button>
            </div>
          )}

          <form onSubmit={adjuntar} noValidate>
            <h3 className="app-subtitulo">Adjuntar otro soporte (opcional)</h3>
            <div className="fo-campos">
              <div className="app-campo">
                <label htmlFor="sc-tipo">Documento</label>
                <select id="sc-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-invalid={Boolean(errores.tipo)}>
                  <option value="">Elige...</option>
                  {/* El oficio no se adjunta aquí: lo emite la Delegación en su pantalla "Oficios de pago" */}
                  {Object.entries(TIPOS_SOPORTE)
                    .filter(([valor]) => valor !== "OFICIO_DELEGACION")
                    .map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
                </select>
                {errores.tipo && <small className="fo-error">{errores.tipo}</small>}
              </div>
              <div className="app-campo">
                <label htmlFor="sc-archivo">Archivo (PDF, JPG o PNG)</label>
                <ZonaArchivo id="sc-archivo" archivos={archivo} accept=".pdf,.jpg,.jpeg,.png" invalida={Boolean(errores.archivo)} onCambiar={setArchivo} />
                {errores.archivo && <small className="fo-error">{errores.archivo}</small>}
              </div>
            </div>
            <div className="fo-acciones">
              <button type="submit" className="app-boton" disabled={guardando}>Adjuntar soporte</button>
            </div>
          </form>

          <h3 className="app-subtitulo">Turnar a Finanzas</h3>
          {m.pendientes.length > 0 ? (
            <>
              <p className="fo-nota">Antes de turnar la solicitud falta:</p>
              <ul className="fi-pendientes">{m.pendientes.map((p) => <li key={p}>{p}</li>)}</ul>
            </>
          ) : (
            <p className="fo-nota">La solicitud está completa.</p>
          )}
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="button" className="app-boton app-boton--primario" disabled={guardando || m.pendientes.length > 0} onClick={turnar}>
              {guardando ? "Guardando..." : "Turnar a Finanzas"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
