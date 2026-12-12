import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { ETIQUETA_CIERRE, TONO_CIERRE, etapaDeCierre } from "../utilidades/cierre";
import { beneficiariosDe } from "../utilidades/contratos";
import { constanciaCierreDe, informeCierreDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import { estaFormalizada } from "../utilidades/seguimiento";
import DocumentosExpediente from "../componentes/DocumentosExpediente";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Cierre.css";

// HU-5.1-01 · Cierre de expediente e informe final (Instancia Ejecutora).
// 1) Por persona beneficiaria: se revisa el expediente comprobatorio (lo que se generó en el trámite) y se
//    concluye el proyecto o se cierra por incumplimiento. Queda una constancia en PDF.
// 2) Informe estadístico de cumplimiento por programa y ejercicio fiscal (lo calcula Django).
export default function CierreExpedientes() {
  const { solicitudes, convocatorias, cargando, leerCierre, leerInformeCierre } = useAlmacen();
  const [datos, setDatos] = useState(null); // { cierres, verificaciones, certificados } · null = cargando
  const [informe, setInforme] = useState([]);
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  const recargarInforme = () => leerInformeCierre().then(setInforme).catch((e) => setError(e.message));

  useEffect(() => {
    let vigente = true;
    leerCierre()
      .then((d) => vigente && setDatos(d))
      .catch((e) => vigente && (setDatos({ cierres: {}, verificaciones: {}, certificados: {} }), setError(e.message)));
    recargarInforme();
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || datos === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes...</p>;
  }

  const filas = beneficiariosDe(convocatorias, solicitudes)
    .filter((f) => estaFormalizada(f.solicitud))
    .map((f) => ({ ...f, etapa: etapaDeCierre({ cierre: datos.cierres[f.id], verificacion: datos.verificaciones[f.id], programa: f.programa }) }));
  const cuenta = (etapa) => filas.filter((f) => f.etapa === etapa).length;
  const filaAbierta = filas.find((f) => f.id === abierta);

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Cierre de expedientes</h1>
      <p className="app-entrada">
        Consolida el expediente comprobatorio de cada persona beneficiaria y concluye el proyecto. Solo se concluye
        con la verificación técnica final firmada por la Delegación, las ministraciones pagadas y sin reintegros.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <EditorCierre
          fila={filaAbierta}
          convocatoria={convocatorias.find((c) => c.id === filaAbierta.convocatoriaId)}
          cierre={datos.cierres[filaAbierta.id]}
          onCancelar={() => setAbierta(null)}
          onCerrado={(cierre) => {
            setDatos((antes) => ({ ...antes, cierres: { ...antes.cierres, [filaAbierta.id]: cierre } }));
            setAviso(`${filaAbierta.folioProyecto}: expediente ${cierre.resultadoTexto.toLowerCase()}.`);
            recargarInforme();
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay contratos formalizados. Los expedientes aparecen aquí cuando se formaliza el contrato de adhesión.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Expedientes</dt><dd>{filas.length}</dd></div>
            <div><dt>Listos para cerrar</dt><dd>{cuenta("POR_CERRAR")}</dd></div>
            <div><dt>En seguimiento</dt><dd>{cuenta("SIN_VERIFICAR") + cuenta("NO_CUMPLE")}</dd></div>
            <div className="li-resumen--disponible"><dt>Concluidos</dt><dd>{cuenta("CONCLUIDO")}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Verificación final</th>
                  <th scope="col">Expediente</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const v = datos.verificaciones[f.id];
                  const cierre = datos.cierres[f.id];
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio} · {f.delegacion}</small></td>
                      <td>{v ? <>{v.resultadoTexto}<small>{fechaLarga(v.fecha)}</small></> : "Sin registrar"}</td>
                      <td>
                        <span className={`app-etiqueta ${TONO_CIERRE[f.etapa]}`}>{ETIQUETA_CIERRE[f.etapa]}</span>
                        {cierre && <small>{fechaLarga(cierre.cerradoEl)}</small>}
                      </td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className={`app-boton ${f.etapa === "POR_CERRAR" ? "app-boton--primario" : ""}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(f.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {cierre ? "Ver expediente" : "Revisar expediente"}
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

      <InformeEstadistico filas={informe} onError={setError} />
    </div>
  );
}

// Expediente comprobatorio de una persona y el cierre (o la constancia, si ya se cerró)
function EditorCierre({ fila, convocatoria, cierre, onCancelar, onCerrado }) {
  const { expedienteDe, cerrarExpediente } = useAlmacen();
  const [expediente, setExpediente] = useState(null);
  const [observaciones, setObservaciones] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    setExpediente(null);
    expedienteDe(fila.id)
      .then((e) => vigente && setExpediente(e))
      .catch((e) => vigente && (setExpediente([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Al cambiar de fila o al cerrar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id, cierre?.cerradoEl]);

  const completo = expediente?.length > 0 && expediente.every((p) => p.listo);

  const cerrar = async (resultado) => {
    if (resultado === "NO_CONCLUIDO" && !observaciones.trim()) {
      setError("Escribe por qué se cierra el expediente sin concluir.");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      onCerrado(await cerrarExpediente(fila.id, { resultado, observaciones: observaciones.trim() }));
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const constancia = () =>
    descargarPdf(constanciaCierreDe({ solicitud: fila.solicitud, convocatoria, fila, cierre, expediente })).catch((e) => setError(e.message));

  return (
    <section className="app-panel co-editor" aria-labelledby="ce-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="ce-titulo">Expediente comprobatorio</h2>
          <p className="co-folio">{fila.folioProyecto} · {fila.nombre} · {pesos(Number(fila.monto) || 0)}</p>
        </div>
      </header>

      {expediente === null ? (
        <p className="fo-nota" role="status">Cargando expediente...</p>
      ) : (
        <ul className="ci-expediente">
          {expediente.map((p) => (
            <li key={p.documento}>
              <span className={p.listo ? "ci-listo" : "ci-falta"} aria-hidden="true">{p.listo ? "✓" : "✗"}</span>
              <span>{p.etapa} · {p.documento}<span className="co-oculto">{p.listo ? " (listo)" : " (pendiente)"}</span></span>
              <small>{p.detalle}</small>
            </li>
          ))}
        </ul>
      )}

      <h3 className="app-subtitulo">Documentos del expediente</h3>
      <DocumentosExpediente solicitud={fila.solicitud} />

      {cierre ? (
        <>
          <p className="app-aviso" role="status">
            Expediente cerrado el {fechaLarga(cierre.cerradoEl)}: {cierre.resultadoTexto.toLowerCase()}.
            {cierre.observaciones && ` ${cierre.observaciones}`}
          </p>
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="button" className="app-boton" onClick={onCancelar}>Cerrar panel</button>
            <button type="button" className="app-boton app-boton--primario" disabled={!expediente} onClick={constancia}>
              Descargar constancia (PDF)
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="app-campo">
            <label htmlFor="ce-observaciones">Observaciones del cierre {completo ? "(opcional)" : "(obligatorias si se cierra sin concluir)"}</label>
            <textarea id="ce-observaciones" rows={3} value={observaciones} onChange={(e) => setObservaciones(e.target.value)} />
          </div>
          {!completo && expediente && (
            <p className="fo-nota ci-nota">
              Para concluir satisfactoriamente, todo el expediente debe estar listo. Si la persona incumplió, ciérralo sin concluir.
            </p>
          )}
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
            <button type="button" className="app-boton" disabled={guardando || !expediente} onClick={() => cerrar("NO_CONCLUIDO")}>
              Cerrar sin concluir
            </button>
            <button type="button" className="app-boton app-boton--primario" disabled={guardando || !completo} onClick={() => cerrar("CONCLUIDO")}>
              {guardando ? "Guardando..." : "Concluir proyecto"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// Informe estadístico de cumplimiento por programa y ejercicio fiscal
function InformeEstadistico({ filas, onError }) {
  const hoy = hoyISO();
  return (
    <section className="ci-informe" aria-labelledby="ci-informe-titulo">
      <div className="ci-encabezado">
        <h2 id="ci-informe-titulo" className="app-subtitulo">Informe estadístico de cumplimiento</h2>
        <button
          type="button"
          className="app-boton"
          disabled={filas.length === 0}
          onClick={() => descargarPdf(informeCierreDe(filas, hoy)).catch((e) => onError(e.message))}
        >
          Descargar informe (PDF)
        </button>
      </div>
      {filas.length === 0 ? (
        <p className="app-vacio">Todavía no hay solicitudes registradas.</p>
      ) : (
        <div className="li-tabla-caja">
          <table className="li-tabla">
            <thead>
              <tr>
                <th scope="col">Programa</th>
                <th scope="col">Ejercicio</th>
                <th scope="col" className="li-numero">Solicitudes</th>
                <th scope="col" className="li-numero">Beneficiarios</th>
                <th scope="col" className="li-numero">Monto pagado</th>
                <th scope="col" className="li-numero">Concluidos</th>
                <th scope="col" className="li-numero">Sin concluir</th>
                <th scope="col" className="li-numero">En proceso</th>
                <th scope="col" className="li-numero">Cumplimiento</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={`${f.programa}-${f.ejercicio}`}>
                  <td>{f.programa_nombre}</td>
                  <td>{f.ejercicio}</td>
                  <td className="li-numero">{f.solicitudes}</td>
                  <td className="li-numero">{f.beneficiarios}</td>
                  <td className="li-numero">{pesos(f.monto_pagado)}<small>de {pesos(f.monto_aprobado)}</small></td>
                  <td className="li-numero">{f.concluidos}</td>
                  <td className="li-numero">{f.no_concluidos}</td>
                  <td className="li-numero">{f.en_proceso}</td>
                  <td className="li-numero">{f.porcentaje_cumplimiento}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
