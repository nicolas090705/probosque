import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { ETIQUETA_CERTIFICADO, FIRMAS_CERTIFICADO, TONO_CERTIFICADO, validarCertificado } from "../utilidades/cierre";
import { beneficiariosDe } from "../utilidades/contratos";
import { certificadoDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Cierre.css";

// HU-5.4-01 · Generación del certificado de graduación y HU-5.5-01 · Formalización y distribución (Instancia Ejecutora).
// 1) Generar: Django le asigna número (CG-<folio de proyecto>) y la plantilla arma el PDF para firmarlo.
// 2) Formalizar: quiénes firmaron, la fecha y el PDF firmado y escaneado.
// 3) Entregar: se manda el PDF firmado al correo de la persona, dentro del plazo de entrega.
export default function Certificados() {
  const { solicitudes, convocatorias, cargando, leerCierre, generarCertificado, enviarCertificado } = useAlmacen();
  const [datos, setDatos] = useState(null); // { cierres, certificados } · null = cargando
  const [abierta, setAbierta] = useState(null);
  const [trabajando, setTrabajando] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerCierre()
      .then((d) => vigente && setDatos(d))
      .catch((e) => vigente && (setDatos({ cierres: {}, certificados: {} }), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || datos === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando certificados...</p>;
  }

  // RO RHF 8.2 y RO PS 8.2: Restauración y Plantaciones no llevan certificado (concluyen con el cierre y el Padrón Único)
  const concluidos = beneficiariosDe(convocatorias, solicitudes).filter((f) => datos.cierres[f.id]?.resultado === "CONCLUIDO");
  const filas = concluidos.filter((f) => !["restauracion", "plantaciones"].includes(f.programa));
  const sinCertificado = concluidos.length - filas.length;
  const entregados = filas.filter((f) => datos.certificados[f.id]?.enviadoEl).length;
  const filaAbierta = filas.find((f) => f.id === abierta);
  const guardar = (certificado) =>
    setDatos((antes) => ({ ...antes, certificados: { ...antes.certificados, [certificado.solicitud]: certificado } }));

  const ejecutar = async (f, accion) => {
    setTrabajando(f.id);
    setAviso("");
    setError("");
    try {
      await accion();
    } catch (e) {
      setError(`${f.folioProyecto}: ${e.message}`);
    } finally {
      setTrabajando(null);
    }
  };

  // Genera (o vuelve a pedir) el certificado y descarga la plantilla en PDF para firmarla
  const generar = (f) =>
    ejecutar(f, async () => {
      const certificado = await generarCertificado(f.id);
      guardar(certificado);
      await descargarPdf(
        certificadoDe({
          solicitud: f.solicitud,
          convocatoria: convocatorias.find((c) => c.id === f.convocatoriaId),
          fila: f,
          certificado,
          firmas: FIRMAS_CERTIFICADO,
        })
      );
      setAviso(`${f.folioProyecto}: certificado ${certificado.numero} generado. Imprímelo, recaba las firmas y formalízalo.`);
    });

  const entregar = (f) =>
    ejecutar(f, async () => {
      const certificado = await enviarCertificado(f.id);
      guardar(certificado);
      setAviso(`${f.folioProyecto}: certificado ${certificado.numero} enviado a ${f.solicitud.correo}.`);
    });

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Certificados de graduación</h1>
      <p className="app-entrada">
        Genera el certificado de cada persona que concluyó el programa, formalízalo con las firmas requeridas y
        entrégalo por correo dentro del plazo establecido.
      </p>
      {sinCertificado > 0 && (
        <p className="app-aviso" role="status">
          {sinCertificado === 1 ? "1 expediente concluido" : `${sinCertificado} expedientes concluidos`} de Restauración
          Hidrológico-Forestal o de Plantaciones Sustentables no aparece{sinCertificado === 1 ? "" : "n"} aquí: sus Reglas de Operación (8.2) dan el
          apoyo por concluido con el cierre del expediente y su envío al Padrón Único, sin certificado de graduación.
        </p>
      )}

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <EditorCertificado
          fila={filaAbierta}
          certificado={datos.certificados[filaAbierta.id]}
          onCancelar={() => setAbierta(null)}
          onGuardado={(certificado) => {
            guardar(certificado);
            setAbierta(null);
            setAviso(`${filaAbierta.folioProyecto}: certificado ${certificado.numero} formalizado. Ya se puede entregar.`);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay expedientes concluidos. El certificado se genera cuando el proyecto se concluye en "Cierre de expedientes".
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Concluidos</dt><dd>{filas.length}</dd></div>
            <div><dt>Por entregar</dt><dd>{filas.length - entregados}</dd></div>
            <div className="li-resumen--disponible"><dt>Entregados</dt><dd>{entregados}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Certificado</th>
                  <th scope="col">Entrega</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const c = datos.certificados[f.id];
                  const firmado = Boolean(c?.firmadoEl && c?.archivoFirmadoUrl);
                  const ocupado = trabajando !== null;
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                      <td>
                        {c ? (
                          <>
                            {c.numero}
                            <small>Generado el {fechaLarga(c.generadoEl)}</small>
                            {firmado && (
                              <small>
                                Firmado el {fechaLarga(c.firmadoEl)} ·{" "}
                                <a href={c.archivoFirmadoUrl} target="_blank" rel="noreferrer">PDF firmado</a>
                              </small>
                            )}
                          </>
                        ) : (
                          "Sin generar"
                        )}
                      </td>
                      <td>
                        {c ? (
                          <>
                            <span className={`app-etiqueta ${TONO_CERTIFICADO[c.estado]}`}>{ETIQUETA_CERTIFICADO[c.estado]}</span>
                            <small>{c.enviadoEl ? `El ${fechaLarga(c.enviadoEl)}` : `Plazo: ${fechaLarga(c.fechaLimite)}`}</small>
                          </>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Pendiente</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <div className="co-acciones">
                          {!c?.enviadoEl && (
                            <button
                              type="button"
                              className={`app-boton ${c ? "" : "app-boton--primario"}`}
                              disabled={ocupado}
                              onClick={() => generar(f)}
                            >
                              {trabajando === f.id && !c ? "Generando..." : c ? "Descargar para firmar" : "Generar certificado"}
                            </button>
                          )}
                          {c && !c.enviadoEl && (
                            <button
                              type="button"
                              className={`app-boton ${firmado ? "" : "app-boton--primario"}`}
                              disabled={ocupado}
                              onClick={() => {
                                setAviso("");
                                setAbierta(f.id);
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                            >
                              {firmado ? "Corregir firmas" : "Formalizar"}
                            </button>
                          )}
                          {firmado && !c.enviadoEl && (
                            <button type="button" className="app-boton app-boton--primario" disabled={ocupado} onClick={() => entregar(f)}>
                              {trabajando === f.id ? "Enviando..." : "Entregar por correo"}
                            </button>
                          )}
                        </div>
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

// HU-5.5-01 · Firmas, fecha de firma y PDF firmado
function EditorCertificado({ fila, certificado, onCancelar, onGuardado }) {
  const { formalizarCertificado } = useAlmacen();
  const [datos, setDatos] = useState({
    firmantes: certificado.firmantes || FIRMAS_CERTIFICADO.join("\n"),
    firmadoEl: certificado.firmadoEl ?? "",
  });
  const [archivo, setArchivo] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const hoy = hoyISO();
  const yaTieneArchivo = Boolean(certificado.archivoFirmadoUrl);

  const guardar = async (e) => {
    e.preventDefault();
    const nuevos = validarCertificado({ ...datos, archivoFirmado: archivo[0] }, { generadoEl: certificado.generadoEl, hoy, yaTieneArchivo });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onGuardado(await formalizarCertificado(fila.id, { ...datos, archivoFirmado: archivo[0] ?? null }));
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  return (
    <section className="app-panel co-editor" aria-labelledby="ce-cert-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="ce-cert-titulo">Formalizar certificado {certificado.numero}</h2>
          <p className="co-folio">{fila.folioProyecto} · {fila.nombre} · entregar a más tardar el {fechaLarga(certificado.fechaLimite)}</p>
        </div>
      </header>
      <form onSubmit={guardar} noValidate>
        <div className="fo-campos">
          <div className="app-campo">
            <label htmlFor="cc-firmantes">Quiénes firman (uno por renglón)</label>
            <textarea id="cc-firmantes" rows={3} value={datos.firmantes} aria-invalid={Boolean(errores.firmantes)}
              onChange={(e) => setDatos({ ...datos, firmantes: e.target.value })} />
            {errores.firmantes && <small className="fo-error">{errores.firmantes}</small>}
          </div>
          <div className="app-campo">
            <label htmlFor="cc-firmado">Fecha de firma</label>
            <input id="cc-firmado" type="date" min={certificado.generadoEl} max={hoy} value={datos.firmadoEl}
              aria-invalid={Boolean(errores.firmadoEl)} onChange={(e) => setDatos({ ...datos, firmadoEl: e.target.value })} />
            {errores.firmadoEl && <small className="fo-error">{errores.firmadoEl}</small>}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="cc-archivo">Certificado firmado (PDF)</label>
            <ZonaArchivo
              id="cc-archivo"
              archivos={archivo}
              accept=".pdf"
              invalida={Boolean(errores.archivoFirmado)}
              texto={yaTieneArchivo ? `Actual: ${certificado.archivoFirmadoNombre}. Arrastra otro para reemplazarlo` : "Arrastra aquí el certificado firmado y escaneado"}
              onCambiar={setArchivo}
            />
            {errores.archivoFirmado && <small className="fo-error">{errores.archivoFirmado}</small>}
          </div>
        </div>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
          <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
            {guardando ? "Guardando..." : "Guardar formalización"}
          </button>
        </div>
      </form>
    </section>
  );
}
