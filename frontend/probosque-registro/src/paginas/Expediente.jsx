import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ETIQUETA_ESTADO, nombreConcepto } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { carpetasDe, veExpedienteCompleto } from "../utilidades/carpetas";
import { fechaHora, valePlantaDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { fechaLarga, pesos } from "../utilidades/reglas";
import { nombreSolicitante } from "../utilidades/resultados";
import { ETIQUETA_VALE, PLAZO_RECOLECCION, conceptoDePlanta } from "../utilidades/seguimiento";
import MapaPredio from "../componentes/MapaPredio";
import { DetalleSolicitud } from "./Estatus";
import "./Listados.css";
import "./Pestanas.css";

// Expediente como sistema de carpetas. Junta TODO lo que el sistema generó para una solicitud (documentos,
// dictámenes, contrato y firma, datos bancarios, vales, reportes, inspecciones, pagos, reintegros, historial)
// y lo reparte en carpetas por etapa del trámite. Cada rol solo ve las carpetas que la RO le asigna
// (utilidades/carpetas.js). Los roles de supervisión (Comité, Dirección General y Órgano Interno de Control)
// ven además la carpeta raíz "Expediente completo" con la vista de inicio a fin.
// Cada vez que se abre, o con el botón "Actualizar", vuelve a pedir todo a Django: muestra lo que se haya
// agregado en el momento del trámite. Analogía con Express: GET /expediente/:folio con varios fetch en paralelo.
const TODO = "todo"; // clave de la vista "de inicio a fin"

// Notas del historial que cambian el estado sin un evento (cotejo en ventanilla y resultado del Comité)
const cambiosDeEstado = (historial, estados) => historial.filter((h) => !h.evento && estados.includes(h.estado));

const Archivo = ({ url, nombre, children }) =>
  url ? <a href={url} target="_blank" rel="noreferrer">{children ?? nombre ?? "Ver archivo"}</a> : <span>—</span>;

export default function Expediente() {
  const { folio } = useParams();
  const almacen = useAlmacen();
  const solicitud = almacen.solicitudes.find((s) => s.folio === folio);
  const { usuario } = useSesion();
  const visibles = carpetasDe(usuario?.rol);
  const completo = veExpedienteCompleto(usuario?.rol);
  // El profesor (y la supervisión) abren directo la vista de inicio a fin; los demás, su primera carpeta
  const [abierta, setAbierta] = useState(completo ? TODO : visibles[0]?.clave);
  const [evidencias, setEvidencias] = useState(null);
  const [version, setVersion] = useState(0); // al cambiar, se vuelven a pedir las evidencias
  const [actualizadoEn, setActualizadoEn] = useState(null);
  const [actualizando, setActualizando] = useState(false);

  // Trae otra vez las solicitudes (estado, historial, dictámenes) y luego las evidencias
  const actualizar = async () => {
    setActualizando(true);
    try {
      await almacen.recargar();
    } finally {
      setActualizando(false);
      setVersion((v) => v + 1);
    }
  };
  // Al abrir el expediente siempre se piden los datos más recientes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { actualizar(); }, [folio]);

  useEffect(() => {
    if (!solicitud) return undefined;
    let vigente = true;
    const id = solicitud.id;
    // allSettled: si una parte falla (por ejemplo, un programa sin diagnóstico) lo demás se muestra igual
    Promise.allSettled([
      almacen.leerFormalizaciones(),
      almacen.leerMinistraciones(`?solicitud=${id}`),
      almacen.bitacoraDe(id),
      almacen.leerReintegros(),
      almacen.diagnosticoDe(id),
      almacen.soportesDeFormalizacion(id), // datos bancarios (HU-2.9-01)
      almacen.leerValesPlanta(), // vales de planta (HU-3.3-01)
      almacen.firmaContratoDe(id), // firma en línea del contrato (HU-2.8-01)
    ]).then((r) => {
      if (!vigente) return;
      const valor = (i, otro) => (r[i].status === "fulfilled" ? r[i].value : otro);
      setEvidencias({
        formalizacion: valor(0, {})[id] ?? null,
        ministraciones: valor(1, []),
        bitacora: valor(2, { reportes: [], inspecciones: [] }),
        reintegros: valor(3, []).filter((x) => x.solicitud === id),
        diagnostico: valor(4, {})?.diagnostico ?? null,
        cuenta: valor(5, null),
        vales: valor(6, []).filter((v) => v.solicitud === id),
        firma: valor(7, null),
      });
      setActualizadoEn(new Date());
    });
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solicitud?.id, version]);

  if (almacen.cargando) return <p className="app-aviso app-aviso--suelto" role="status">Cargando...</p>;
  if (!solicitud) return <p className="app-aviso app-aviso--alerta app-aviso--suelto">No existe la solicitud {folio}.</p>;

  const e = evidencias;
  const pagadas = e?.ministraciones.filter((m) => m.estado === "PAGADA") ?? [];
  const contrato = almacen.contratos[solicitud.id];
  const convocatoria = almacen.convocatorias.find((c) => c.id === solicitud.convocatoriaId);
  const envio = solicitud.historial.filter((h) => h.evento === "CONTRATO_ENVIADO").at(-1);

  const historial = solicitud.historial;
  const cotejo = cambiosDeEstado(historial, ["RECIBIDA", "SUBSANACION", "EN_DICTAMEN"]);
  const resultadoComite = cambiosDeEstado(historial, ["BENEFICIARIO", "NO_FACTIBLE"]);
  const dictamen = (tipo) => solicitud.dictamenes.find((d) => d.tipo === tipo);
  const conPlanta = Boolean(PLAZO_RECOLECCION[solicitud.programa]);

  // Cuántas cosas tiene cada carpeta (el número junto al nombre); 0 = todavía vacía
  const cuenta = {
    solicitud: solicitud.documentos.length + 1, // + el acuse
    cotejo: cotejo.length,
    campo: e?.diagnostico ? 1 : 0,
    tecnico: dictamen("TECNICO") ? 1 : 0,
    juridico: dictamen("JURIDICO") ? 1 : 0,
    comite: resultadoComite.length + (solicitud.montoAprobado != null ? 1 : 0),
    contrato: (contrato ? 1 : 0) + (envio ? 1 : 0) + (e?.formalizacion ? 1 : 0),
    bancarios: e?.cuenta ? 1 : 0,
    planta: e?.vales.length ?? 0,
    seguimiento: (e?.bitacora.reportes.length ?? 0) + (e?.bitacora.inspecciones.length ?? 0),
    pagos: e?.ministraciones.length ?? 0,
    reintegros: e?.reintegros.length ?? 0,
    historial: historial.length,
  };

  const Cargando = () => <p className="app-aviso" role="status">Cargando evidencias...</p>;

  const BloqueDictamen = ({ d }) => (
    <article className="exp-bloque">
      <h3 className="app-subtitulo">
        Dictamen {d.tipo === "TECNICO" ? "técnico" : "jurídico"} · {d.resultado === "FAVORABLE" ? "Favorable" : "Desfavorable"}
      </h3>
      <p>Emitido el {fechaLarga(d.fecha)}{d.puntaje != null && ` · Puntaje ${d.puntaje}`}</p>
      {d.observaciones && <p>Observaciones: {d.observaciones}</p>}
      {d.desglose?.length > 0 && (
        <table className="li-tabla">
          <thead><tr><th scope="col">Criterio</th><th scope="col">¿Cumple?</th><th scope="col" className="li-numero">Puntos</th></tr></thead>
          <tbody>
            {d.desglose.map((c) => (
              <tr key={c.criterio}><td>{c.criterio}. {c.texto}</td><td>{c.cumple ? "Sí" : "No"}</td><td className="li-numero">{c.puntos}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {(d.tipo === "JURIDICO" || ["restauracion", "plantaciones"].includes(solicitud.programa)) && (
        <p>
          📄 <Link to={d.tipo === "TECNICO" ? `/documento/dictamen-tecnico/${solicitud.folio}` : `/dictamen/${solicitud.folio}`}>
            Ver el dictamen en PDF
          </Link>
        </p>
      )}
    </article>
  );

  const NotasHistorial = ({ notas }) => (
    <ol className="app-historial">
      {notas.map((h, i) => (
        <li key={i}><time dateTime={h.fecha}>{fechaLarga(h.fecha)}</time><span>{h.nota}</span></li>
      ))}
    </ol>
  );

  // Contenido de cada carpeta. Si la etapa todavía no llega, se dice qué la va a llenar.
  const contenido = {
    solicitud: () => (
      <>
        <ul className="exp-lista">
          <li>📄 <Link to={`/documento/acuse/${solicitud.folio}`}>Acuse de recepción (PDF)</Link></li>
          {solicitud.documentos.map((d) => <li key={d.id}>📎 <Archivo url={d.url}>{d.nombre}</Archivo></li>)}
        </ul>
        <DetalleSolicitud solicitud={solicitud} />
      </>
    ),
    cotejo: () => cotejo.length === 0 ? <p className="app-vacio">Sin movimientos de ventanilla.</p> : <NotasHistorial notas={cotejo} />,
    campo: () => {
      if (!e) return <Cargando />;
      const g = e.diagnostico;
      if (!g) return <p className="app-vacio">Se llena cuando la Delegación Regional registre la visita al predio.</p>;
      return (
        <article className="exp-bloque">
          <h3 className="app-subtitulo">Diagnóstico técnico de campo · {g.resultado}</h3>
          <p>Visita del {fechaLarga(g.fecha_visita)} por {g.tecnico}</p>
          {g.poligono_declarado && (
            <>
              <MapaPredio poligono={g.poligono_declarado} capaCampo={g.poligono} alto={240} mostrarDelegaciones={false} />
              <p>El polígono de campo cubre el {g.coincidencia}% de lo declarado.</p>
            </>
          )}
          {g.desviaciones && <p><strong>Desviaciones:</strong> {g.desviaciones}</p>}
          {g.observaciones && <p>Observaciones: {g.observaciones}</p>}
          <p>
            📄 <Link to={`/documento/diagnostico/${solicitud.folio}`}>Ver el diagnóstico en PDF</Link>
            {g.evidencias?.length > 0 && ` · ${g.evidencias.length} foto(s) de evidencia`}
          </p>
        </article>
      );
    },
    tecnico: () => dictamen("TECNICO") ? <BloqueDictamen d={dictamen("TECNICO")} />
      : <p className="app-vacio">Se llena cuando el Área Técnica emita el dictamen técnico.</p>,
    juridico: () => dictamen("JURIDICO") ? <BloqueDictamen d={dictamen("JURIDICO")} />
      : <p className="app-vacio">Se llena cuando la Unidad Jurídica emita el dictamen jurídico.</p>,
    comite: () => (
      <>
        <dl className="app-datos">
          <dt>Folio de proyecto</dt><dd>{solicitud.folioProyecto || "Sin asignar"}</dd>
          <dt>Monto aprobado</dt><dd>{solicitud.montoAprobado != null ? pesos(solicitud.montoAprobado) : "Sin aprobar"}</dd>
        </dl>
        {resultadoComite.length > 0 ? <NotasHistorial notas={resultadoComite} />
          : <p className="app-vacio">Se llena cuando el Comité apruebe el listado.</p>}
      </>
    ),
    contrato: () => !e ? <Cargando /> : (
      <dl className="app-datos">
        <dt>Contrato elaborado (Unidad Jurídica)</dt>
        <dd>
          {contrato
            ? <>{contrato.superficie} ha · elaborado el {fechaLarga(contrato.generadoEl)}
                {contrato.validadoEl ? ` · validado el ${fechaLarga(contrato.validadoEl)}` : " · sin validar"}</>
            : "Sin elaborar"}
        </dd>
        <dt>Contrato de adhesión enviado (Comité)</dt>
        <dd>{envio ? `${fechaLarga(envio.fecha)} · ${envio.nota}` : "Sin enviar"}</dd>
        {e.firma?.firmadoEl && (
          <>
            <dt>Firma en línea de la persona beneficiaria</dt>
            <dd>
              Firmado el {fechaHora(e.firma.firmadoEl)} ·{" "}
              📄 <Archivo url={e.firma.contratoFirmadoUrl || e.firma.contratoUrl}>contrato firmado (PDF)</Archivo>
              <small className="exp-huella">Huella SHA-256: {e.firma.huella}</small>
              {e.firma.firmadoSegundaEl && <small>Segunda persona beneficiaria: {fechaHora(e.firma.firmadoSegundaEl)}</small>}
            </dd>
          </>
        )}
        <dt>{e.firma?.firmadoEl ? "Formalización" : "Firma y formalización (en papel, RO 10.1 k)"}</dt>
        <dd>
          {e.formalizacion ? (
            <>Firmado el {fechaLarga(e.formalizacion.firmadoEl)}; obligaciones hasta el {fechaLarga(e.formalizacion.fechaLimite)} ·{" "}
              📄 <Archivo url={e.formalizacion.contratoFirmadoUrl}>contrato firmado (PDF)</Archivo></>
          ) : "Sin formalizar"}
        </dd>
      </dl>
    ),
    bancarios: () => !e ? <Cargando /> : e.cuenta ? (
      <dl className="app-datos">
        <dt>Banco</dt><dd>{e.cuenta.banco}</dd>
        <dt>CLABE</dt><dd>Terminación {e.cuenta.clabe.slice(-4)}</dd>
        <dt>Titular</dt><dd>{e.cuenta.titular}</dd>
        <dt>Estado de cuenta</dt><dd>📎 <Archivo url={e.cuenta.estadoCuentaUrl}>Ver archivo</Archivo></dd>
      </dl>
    ) : <p className="app-vacio">Se llena cuando la persona beneficiaria capture sus datos bancarios.</p>,
    planta: () => {
      if (!conPlanta) return <p className="app-vacio">Este programa no entrega planta.</p>;
      if (!e) return <Cargando />;
      if (e.vales.length === 0) return <p className="app-vacio">Se llena cuando el vivero emita el vale de planta.</p>;
      return (
        <ul className="exp-lista">
          {e.vales.map((v) => (
            <li key={v.id}>
              {v.numero} · {v.cantidad.toLocaleString("es-MX")} plantas · emitido el {fechaLarga(v.emitidoEl)} ·{" "}
              {ETIQUETA_VALE[v.estado] ?? v.estado}{v.entregadoEl && ` el ${fechaLarga(v.entregadoEl)}`} ·{" "}
              <button type="button" className="app-boton" onClick={() => descargarPdf(valePlantaDe({
                solicitud, convocatoria, vale: v, concepto: conceptoDePlanta(solicitud, nombreConcepto),
                plazo: PLAZO_RECOLECCION[solicitud.programa],
              }))}>Vale (PDF)</button>
              {v.cartaCompromisoUrl && <> · 📎 <Archivo url={v.cartaCompromisoUrl}>carta compromiso</Archivo></>}
            </li>
          ))}
        </ul>
      );
    },
    seguimiento: () => !e ? <Cargando /> : (
      <>
        <h3 className="app-subtitulo">Reportes del beneficiario</h3>
        {e.bitacora.reportes.length === 0 ? <p className="app-vacio">Se llena cuando el beneficiario envíe sus reportes.</p> : (
          <ul className="exp-lista">
            {e.bitacora.reportes.map((r) => (
              <li key={r.id}>
                {r.tipoTexto} {r.periodo} · enviado el {fechaLarga(r.enviadoEl)} · 📄 <Archivo url={r.archivoUrl}>reporte (PDF)</Archivo>
                {r.soportes.length > 0 && ` · ${r.soportes.length} soporte(s)`}
              </li>
            ))}
          </ul>
        )}
        <h3 className="app-subtitulo">Inspecciones</h3>
        {e.bitacora.inspecciones.length === 0 ? <p className="app-vacio">Sin inspecciones.</p> : (
          <ul className="exp-lista">
            {e.bitacora.inspecciones.map((i) => (
              <li key={i.id}>
                {i.obligacionTexto} ({i.modalidadTexto}) del {fechaLarga(i.fecha)} · {i.resultado === "CUMPLE" ? "Cumple" : "No cumple"}
                {i.observaciones && ` · ${i.observaciones}`} · 📄 <Archivo url={i.formatoUrl}>formato</Archivo>
              </li>
            ))}
          </ul>
        )}
      </>
    ),
    pagos: () => {
      if (!e) return <Cargando />;
      if (e.ministraciones.length === 0) return <p className="app-vacio">Se llena cuando el Comité asigne las ministraciones.</p>;
      return (
        <>
          <table className="li-tabla">
            <thead>
              <tr>
                <th scope="col">Ministración</th><th scope="col" className="li-numero">Monto</th><th scope="col">Estado</th>
                <th scope="col">Soportes</th><th scope="col">Comprobante</th>
              </tr>
            </thead>
            <tbody>
              {e.ministraciones.map((m) => (
                <tr key={m.id}>
                  <td>{m.numero} de {m.deTotal}</td>
                  <td className="li-numero">{pesos(m.monto)}</td>
                  <td>{m.estado === "PAGADA" ? `Pagada el ${fechaLarga(m.pagadaEl)}` : m.estado === "EN_TRAMITE" ? "En trámite" : "Programada"}
                    {m.notificadaEl && <small>Avisada el {fechaLarga(m.notificadaEl)}</small>}</td>
                  <td>{m.soportes.map((s) => <div key={s.id}><Archivo url={s.url}>{s.tipoTexto}</Archivo></div>)}</td>
                  <td><Archivo url={m.comprobanteUrl}>{m.referencia || "Comprobante"}</Archivo></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fo-nota">Pagado: {pesos(pagadas.reduce((t, m) => t + m.monto, 0))} de {pesos(e.ministraciones.reduce((t, m) => t + m.monto, 0))}.</p>
        </>
      );
    },
    reintegros: () => !e ? <Cargando /> : e.reintegros.length === 0 ? <p className="app-vacio">Sin reintegros.</p> : (
      e.reintegros.map((r) => (
        <article key={r.id} className="exp-bloque">
          <h3 className="app-subtitulo">Reintegro · {pesos(r.importe)}</h3>
          <p>{r.causaTexto}: {r.motivo} · Notificado el {fechaLarga(r.notificadoEl)}{r.bloqueo && " · Con bloqueo"}</p>
          <p>{r.soportes.map((s) => <span key={s.url}>📎 <Archivo url={s.url} nombre={s.nombre} /> </span>)}</p>
        </article>
      ))
    ),
    historial: () => <NotasHistorial notas={historial} />,
  };

  // Se llama como función (no como <Componente/>) para que el mapa no se vuelva a montar en cada render
  const carpeta = (c) => (
    <section key={c.clave} className="app-panel exp-carpeta" aria-labelledby={`carpeta-${c.clave}`}>
      <h2 className="app-subtitulo" id={`carpeta-${c.clave}`}>📂 {c.titulo}</h2>
      <p className="fo-nota">{c.contiene}. Genera: {c.genera}. Fundamento: {c.fundamento}.</p>
      {contenido[c.clave]()}
    </section>
  );

  const BotonCarpeta = ({ clave, texto, n, raiz }) => (
    <li>
      <button type="button" aria-current={abierta === clave ? "true" : undefined}
        className={`exp-arbol-boton ${abierta === clave ? "exp-arbol-boton--activa" : ""} ${raiz ? "exp-arbol-raiz" : ""}`}
        onClick={() => setAbierta(clave)}>
        <span aria-hidden="true">{abierta === clave ? "📂" : "📁"}</span> {texto}
        {n != null && <small className={`pestana-cuenta ${n === 0 ? "exp-vacia" : ""}`}>{n}</small>}
      </button>
    </li>
  );

  const seleccion = visibles.find((c) => c.clave === abierta);

  return (
    <div className="app-pagina">
      <p><Link to="/expedientes">← Todos los expedientes</Link></p>
      <h1 className="app-titulo">Expediente {solicitud.folioProyecto || solicitud.folio}</h1>
      <p className="app-entrada">
        {solicitud.folio} · {nombreSolicitante(solicitud)} · <strong>{ETIQUETA_ESTADO[solicitud.estado] ?? solicitud.estado}</strong>
        {solicitud.montoAprobado != null && ` · Monto aprobado ${pesos(solicitud.montoAprobado)}`}
      </p>
      <p className="fo-nota" aria-live="polite">
        {actualizando ? "Actualizando…" : actualizadoEn && `Datos al ${actualizadoEn.toLocaleString("es-MX")} `}
        <button type="button" className="app-boton" onClick={actualizar} disabled={actualizando}>Actualizar</button>
      </p>

      <div className="exp-carpetas">
        <nav className="exp-arbol" aria-label="Carpetas del expediente">
          {completo ? (
            <ul>
              <BotonCarpeta clave={TODO} texto="Expediente completo (de inicio a fin)" raiz />
              <li>
                <ul className="exp-arbol-hijos">
                  {visibles.map((c) => <BotonCarpeta key={c.clave} clave={c.clave} texto={c.titulo} n={cuenta[c.clave]} />)}
                </ul>
              </li>
            </ul>
          ) : (
            <ul>
              {visibles.map((c) => <BotonCarpeta key={c.clave} clave={c.clave} texto={c.titulo} n={cuenta[c.clave]} />)}
            </ul>
          )}
          {!completo && (
            <p className="fo-nota">Ves {visibles.length} de 13 carpetas: las que la RO asigna a tu área.</p>
          )}
        </nav>

        <div className="exp-contenido">
          {abierta === TODO && completo
            ? visibles.map(carpeta)
            : seleccion
              ? carpeta(seleccion)
              : <p className="app-vacio">Tu rol no tiene carpetas en este expediente.</p>}
        </div>
      </div>
    </div>
  );
}
