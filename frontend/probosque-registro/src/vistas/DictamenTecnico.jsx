import { useRef, useState } from "react";
import MapaPredio from "../componentes/MapaPredio";
import MedirArea from "../componentes/MedirArea";
import { fechaLarga } from "../utilidades/reglas";
import { mostrarEnCelular } from "../utilidades/pantalla";
import { GrupoExpedientes } from "./RecepcionSolicitudes";
import "./PanelSolicitudes.css";
import "./DictamenTecnico.css";

// HU-2.3-01 · Emisión del dictamen técnico (Área Técnica del Programa).
// Manejo Forestal Sustentable · RO MFS 8.1.1.3 inciso a): se revisa el polígono (superficie total y arbolada,
// superficie mínima, sobreposiciones) y se califica con la tabla de criterios (Sí / No = puntos).
// Restauración Hidrológico-Forestal · RO RHF 8.1.1.1 y 8.1.2: parte del Diagnóstico Técnico de la visita de campo
// (HU-2.2-01). Las tablas no dan puntos: "obligatoria" = con un No ya no puede ser favorable;
// "prioridad" = criterios de preferencia (8.1.2): el Comité los ve en el listado, pero el orden va por fecha de
// registro (8.1.2 n, punto 7) y un predio de dependencia pública (criterio m en "No") queda al final.
//
// Props:
//   solicitudes → pendientes de dictamen técnico     emitidos → ya tienen dictamen técnico
//     cada una: { id, folio, nombre, programa, etiquetaEstado, tono, estadoLargo, poligono, plazo,
//                 pidio: [[etiqueta, valor]], documentos: [{ id, nombre, url }], dictamenTecnico }
//   cargarEvaluacion(id) → promesa con { superficie_total, superficie_minima, sobreposiciones, tablas... }
//   onEmitir(id, { favorable, superficieArbolada, evaluacion, observaciones }) → promesa

// Puntos de una tabla con las respuestas actuales (la misma cuenta que hace Django; la de Django es la que vale)
function puntosDeTabla(tabla, respuestas) {
  if (tabla.tipo === "prioridad") {
    // RHF: porcentaje de criterios de priorización cumplidos (todos pesan igual; las RO no les dan puntos)
    const cumplidos = tabla.criterios.filter((c) => respuestas[c.numero] === true).length;
    return tabla.criterios.length ? Math.round((cumplidos * 10000) / tabla.criterios.length) / 100 : 0;
  }
  return tabla.criterios.reduce((suma, c) => suma + (respuestas[c.numero] ? c.si : c.no), 0);
}

// Criterios obligatorios contestados "No": cada uno basta para que el dictamen solo pueda ser desfavorable
export function obligatoriosIncumplidos(tablas, respuestas) {
  return tablas
    .filter((t) => t.tipo === "obligatoria")
    .flatMap((t) => t.criterios.filter((c) => respuestas[t.clave]?.[c.numero] === false).map((c) => `${c.numero}) ${c.texto}`));
}

// Respuestas iniciales: lo automático (PostGIS) y lo sugerido por el formulario; lo demás sin contestar
function respuestasIniciales(tablas) {
  const respuestas = {};
  for (const tabla of tablas) {
    respuestas[tabla.clave] = {};
    for (const c of tabla.criterios) {
      if (c.automatico) respuestas[tabla.clave][c.numero] = c.valor;
      else if (c.sugerido) respuestas[tabla.clave][c.numero] = true;
    }
  }
  return respuestas;
}

const porcentaje = (valor) => (valor === null || valor === undefined ? "—" : `${Number(valor)}%`);
const ZONA = { TEMPLADA: "Templada", CALIDA: "Cálida" };

const hectareas = (valor) =>
  valor === null || valor === undefined ? "—" : `${Number(valor).toLocaleString("es-MX", { maximumFractionDigits: 2 })} ha`;

export default function DictamenTecnico({ solicitudes = [], emitidos = [], cargarEvaluacion, onEmitir, medirArea }) {
  const [seleccionadaId, setSeleccionadaId] = useState(null);
  const [evaluacion, setEvaluacion] = useState(null); // respuesta de /dictamenes/evaluacion-tecnica/
  const [error, setError] = useState("");
  const [respuestas, setRespuestas] = useState({}); // { ETF: { 1: true, 2: false } }
  const [arbolada, setArbolada] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [areaTrazada, setAreaTrazada] = useState(null); // lo dibujado en el mapa; se guarda con el dictamen
  const detalleRef = useRef(null);

  const seleccionada = [...solicitudes, ...emitidos].find((s) => s.id === seleccionadaId);
  const pendiente = solicitudes.some((s) => s.id === seleccionadaId);

  const elegir = async (id) => {
    setSeleccionadaId(id);
    setEvaluacion(null);
    setError("");
    setArbolada("");
    setObservaciones("");
    setAreaTrazada(null);
    mostrarEnCelular(detalleRef);
    if (!solicitudes.some((s) => s.id === id)) return; // ya dictaminada: solo se consulta
    try {
      const datos = await cargarEvaluacion(id);
      setEvaluacion(datos);
      setRespuestas(respuestasIniciales(datos.tablas));
    } catch (e) {
      setError(e.message);
    }
  };

  const contestar = (clave, numero, valor) =>
    setRespuestas((actual) => ({ ...actual, [clave]: { ...actual[clave], [numero]: valor } }));

  // ----- Lo que falta para poder emitir -----
  const tablas = evaluacion?.tablas ?? [];
  const sinContestar = tablas.reduce(
    (total, t) => total + t.criterios.filter((c) => typeof respuestas[t.clave]?.[c.numero] !== "boolean").length,
    0
  );
  const puntosPorTabla = tablas.map((t) => puntosDeTabla(t, respuestas[t.clave] ?? {}));
  const conPuntos = tablas.map((t, i) => [t, puntosPorTabla[i]]).filter(([t]) => t.tipo !== "obligatoria");
  const puntaje = conPuntos.length ? conPuntos.reduce((a, [, p]) => a + p, 0) / conPuntos.length : null;
  // Restauración y Plantaciones: el dictamen parte del Diagnóstico Técnico de la visita de campo
  const esPs = evaluacion?.programa === "plantaciones"; // su puntaje sí ordena el listado
  const esRhf = ["restauracion", "plantaciones"].includes(evaluacion?.programa);
  const incumplidos = obligatoriosIncumplidos(tablas, respuestas);

  const numeroArbolada = arbolada === "" ? null : Number(arbolada);
  const faltaArbolada = evaluacion?.pide_superficie_arbolada && numeroArbolada === null;
  const arboladaMayor = numeroArbolada !== null && evaluacion?.superficie_total != null && numeroArbolada > evaluacion.superficie_total;
  const debajoDelMinimo =
    numeroArbolada !== null && evaluacion?.superficie_minima != null && numeroArbolada <= Number(evaluacion.superficie_minima);

  const completo = evaluacion && sinContestar === 0 && !faltaArbolada && !arboladaMayor;
  const puedeFavorable = completo && !debajoDelMinimo && incumplidos.length === 0;
  const puedeDesfavorable = evaluacion && observaciones.trim() && !arboladaMayor;

  const emitir = async (favorable) => {
    setEnviando(true);
    setError("");
    try {
      await onEmitir(seleccionada.id, { favorable, superficieArbolada: arbolada, evaluacion: respuestas, observaciones, areaTrazada });
      setEvaluacion(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setEnviando(false);
    }
  };

  const grupo = { seleccionadaId, onElegir: elegir };

  return (
    <div className="ps-pagina">
      <header className="ps-encabezado">
        <h1 className="ps-titulo">Dictamen técnico</h1>
        <p className="ps-entrada">
          Revisa el polígono de cada solicitud, califícala con los criterios de las Reglas de Operación (Manejo
          Forestal Sustentable num. 8.1.1.3; Restauración Hidrológico-Forestal y Plantaciones Sustentables num. 8.1.1.1
          y 8.1.2, a partir del Diagnóstico Técnico de la visita de campo) y emite la opinión técnica sobre su procedencia.
        </p>
      </header>

      <div className="ps-listas">
        <GrupoExpedientes
          {...grupo}
          id="dt-pendientes-titulo"
          titulo="Pendientes"
          vacio="No hay solicitudes pendientes de dictamen técnico."
          accion="Evaluar predio"
          expedientes={solicitudes}
        />
        <GrupoExpedientes
          {...grupo}
          id="dt-emitidos-titulo"
          titulo="Dictámenes técnicos emitidos"
          vacio="Aún no se ha emitido ningún dictamen técnico."
          accion="Ver resultado"
          expedientes={emitidos}
        />
      </div>

      <section className="ps-detalle" ref={detalleRef}>
        <div className="ps-detalle-cuerpo">
          {!seleccionada ? (
            <p className="ps-vacio">Elige una solicitud para evaluar su predio.</p>
          ) : (
            <>
              <header className="ps-expediente">
                <div>
                  <p className="ps-expediente-folio">Expediente {seleccionada.folio}</p>
                  <h2 className="ps-detalle-titulo">{seleccionada.nombre}</h2>
                  <p className="ps-expediente-programa">{seleccionada.programa}</p>
                </div>
                <span className={`app-etiqueta ${seleccionada.tono ?? ""}`}>{seleccionada.estadoLargo}</span>
              </header>

              {pendiente && seleccionada.plazo && <p className="ps-plazo">{seleccionada.plazo}</p>}

              <h3 className="ps-subtitulo">Lo que solicita</h3>
              <dl className="ps-datos">
                {seleccionada.pidio.map(([etiqueta, valor]) => (
                  <div key={etiqueta} className="dt-dato">
                    <dt>{etiqueta}</dt>
                    <dd>{valor}</dd>
                  </div>
                ))}
              </dl>

              <h3 className="ps-subtitulo">Polígono del predio</h3>
              {/* Mientras se dictamina, el mapa deja dibujar un área y medir sus hectáreas */}
              {pendiente && evaluacion && medirArea ? (
                <MedirArea
                  poligono={seleccionada.poligono}
                  medir={(area) => medirArea(seleccionada.id, area)}
                  onUsar={esRhf ? undefined : (ha) => setArbolada(String(Number(ha)))} // superficie arbolada: solo MFS
                  onArea={setAreaTrazada}
                />
              ) : (
                <MapaPredio
                  poligono={seleccionada.poligono}
                  alto={320}
                  areaTrazada={seleccionada.areaTrazada}
                  areaTrazadaHa={seleccionada.areaTrazadaHa}
                />
              )}
              {pendiente && evaluacion && medirArea && (
                <p className="dt-ayuda">
                  {areaTrazada
                    ? "El área dibujada se guardará con el dictamen y la persona solicitante la verá sobre su predio."
                    : "Si dibujas un área, se guardará con el dictamen y la persona solicitante la verá sobre su predio."}
                </p>
              )}

              {/* Ya dictaminada: solo el resultado */}
              {!pendiente && seleccionada.dictamenTecnico && (
                <div className="dt-resultado">
                  <p>
                    Dictamen técnico{" "}
                    <strong>{seleccionada.dictamenTecnico.resultado === "FAVORABLE" ? "favorable" : "desfavorable"}</strong>{" "}
                    emitido el {seleccionada.dictamenTecnico.fechaTexto}.
                  </p>
                  {seleccionada.dictamenTecnico.puntaje !== null && (
                    <p className="dt-puntaje-grande">
                      {seleccionada.dictamenTecnico.puntaje}{" "}
                      <span>{seleccionada.esRhf ? "% de los criterios de preferencia (RO 8.1.2)" : "de 100 puntos"}</span>
                    </p>
                  )}
                  {seleccionada.enlaces}
                  {seleccionada.faltaJuridico && (
                    <p className="ps-plazo">Falta el dictamen jurídico para que la solicitud sea factible.</p>
                  )}
                </div>
              )}

              {pendiente && !evaluacion && !error && <p className="ps-vacio">Calculando la superficie y las sobreposiciones…</p>}

              {/* RHF sin visita de campo: no hay con qué dictaminar. Se dice quién sigue (no es un callejón sin salida). */}
              {pendiente && evaluacion?.falta && <p className="ps-plazo" role="status">{evaluacion.falta}</p>}

              {pendiente && esRhf && evaluacion.diagnostico && (
                <>
                  <h3 className="ps-subtitulo">Diagnóstico Técnico de la visita de campo</h3>
                  <dl className="ps-datos">
                    <div className="dt-dato"><dt>Visita</dt><dd>{fechaLarga(evaluacion.diagnostico.fecha_visita)} · {evaluacion.diagnostico.tecnico}</dd></div>
                    <div className="dt-dato"><dt>Zona climática</dt><dd>{ZONA[evaluacion.diagnostico.zona_climatica]}</dd></div>
                    <div className="dt-dato"><dt>Tipo de vegetación</dt><dd>{evaluacion.diagnostico.tipo_vegetacion}</dd></div>
                    <div className="dt-dato"><dt>Cobertura arbórea</dt><dd>{porcentaje(evaluacion.diagnostico.cobertura_arborea)}</dd></div>
                    {evaluacion.diagnostico.sobrevivencia !== null && (
                      <div className="dt-dato"><dt>Sobrevivencia (Preservación)</dt><dd>{porcentaje(evaluacion.diagnostico.sobrevivencia)}</dd></div>
                    )}
                    {evaluacion.diagnostico.superficies.map((x) => (
                      <div key={x.concepto} className="dt-dato"><dt>{x.nombre} (verificada)</dt><dd>{hectareas(x.hectareas)}</dd></div>
                    ))}
                    {evaluacion.apoyo && (
                      <div className="dt-dato">
                        <dt>Apoyo con la superficie verificada</dt>
                        <dd>${Number(evaluacion.apoyo.total).toLocaleString("es-MX", { minimumFractionDigits: 2 })}</dd>
                      </div>
                    )}
                    {evaluacion.planta && (
                      <div className="dt-dato">
                        <dt>Planta que corresponde (RO 7.2)</dt>
                        <dd>{evaluacion.planta.minimo.toLocaleString("es-MX")} a {evaluacion.planta.maximo.toLocaleString("es-MX")} piezas</dd>
                      </div>
                    )}
                    {evaluacion.diagnostico.desviaciones && (
                      <div className="dt-dato"><dt>Desviaciones anotadas en campo</dt><dd>{evaluacion.diagnostico.desviaciones}</dd></div>
                    )}
                    <div className="dt-dato">
                      <dt>Dictamen técnico de la visita de campo</dt>
                      <dd className={evaluacion.diagnostico.resultado === "FACTIBLE" ? "" : "dt-alerta"}>
                        {evaluacion.diagnostico.resultado === "FACTIBLE" ? "Factible" : "No factible"}
                      </dd>
                    </div>
                  </dl>
                  {evaluacion.diagnostico.motivos?.length > 0 && (
                    <ul className="dt-motivos">
                      {evaluacion.diagnostico.motivos.map((m) => <li key={m}>{m}</li>)}
                    </ul>
                  )}
                  {seleccionada.enlaces}
                </>
              )}

              {pendiente && evaluacion && !evaluacion.falta && (
                <>
                  <h3 className="ps-subtitulo">Análisis del polígono</h3>
                  <dl className="ps-datos">
                    <div className="dt-dato">
                      <dt>Superficie del polígono (calculada)</dt>
                      <dd>{hectareas(evaluacion.superficie_total)}</dd>
                    </div>
                    <div className="dt-dato">
                      <dt>Superficie que declaró</dt>
                      <dd>{hectareas(evaluacion.superficie_declarada)}</dd>
                    </div>
                    <div className="dt-dato">
                      <dt>Sobreposición con otros predios</dt>
                      <dd className={evaluacion.sobreposiciones.length && !evaluacion.sobreposiciones_informativas ? "dt-alerta" : ""}>
                        {evaluacion.superficie_total === null
                          ? "Sin polígono: no se puede revisar"
                          : evaluacion.sobreposiciones.length
                            ? `Se encima con ${evaluacion.sobreposiciones.join(", ")}` +
                              (evaluacion.sobreposiciones_informativas ? " (revisar: en un mantenimiento es la plantación anterior)" : "")
                            : "Ninguna"}
                      </dd>
                    </div>
                  </dl>

                  {!esRhf && <div className="dt-campo">
                    <label htmlFor="dt-arbolada">
                      Superficie arbolada (ha){evaluacion.pide_superficie_arbolada ? "" : " · opcional"}
                    </label>
                    <input
                      id="dt-arbolada"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={arbolada}
                      onChange={(e) => setArbolada(e.target.value)}
                      aria-describedby="dt-arbolada-ayuda"
                    />
                    <p id="dt-arbolada-ayuda" className="dt-ayuda">
                      Mídela en el SIG con la cobertura forestal, o dibújala en el mapa de arriba.
                      {evaluacion.superficie_minima != null &&
                        ` El Programa de Manejo Forestal pide más de ${evaluacion.superficie_minima} ha (RO 7.2).`}
                    </p>
                    {arboladaMayor && <p className="dt-error">No puede ser mayor que la superficie del polígono.</p>}
                    {debajoDelMinimo && (
                      <p className="dt-error">Por debajo del mínimo: el dictamen solo puede ser desfavorable.</p>
                    )}
                  </div>}

                  {tablas.map((tabla, i) => (
                    <fieldset key={tabla.clave} className="dt-tabla">
                      <legend>
                        {tabla.titulo}
                        {tabla.tipo !== "obligatoria" && (
                          <span className="dt-subtotal">{puntosPorTabla[i]}{tabla.tipo === "prioridad" ? "%" : " / 100"}</span>
                        )}
                      </legend>
                      <ol className="dt-criterios">
                        {tabla.criterios.map((c) => {
                          const valor = respuestas[tabla.clave]?.[c.numero];
                          const nombre = `dt-${tabla.clave}-${c.numero}`;
                          return (
                            <li key={c.numero} className={`dt-criterio ${typeof valor !== "boolean" ? "dt-criterio--pendiente" : ""}`}>
                              <span className="dt-numero">{c.numero}</span>
                              <span className="dt-texto">
                                {c.texto}
                                {c.automatico && <span className="dt-marca">{c.origen ?? "Calculado con el polígono"}</span>}
                                {c.sugerido && !c.automatico && <span className="dt-marca">Lo marcó en el formulario</span>}
                                {!c.automatico && c.origen && <span className="dt-marca dt-marca--gris">{c.origen}</span>}
                              </span>
                              <span className="dt-opciones" role="radiogroup" aria-label={`Criterio ${c.numero}`}>
                                {[true, false].map((opcion) => (
                                  <label key={String(opcion)} className="dt-opcion">
                                    <input
                                      type="radio"
                                      name={nombre}
                                      checked={valor === opcion}
                                      disabled={c.automatico}
                                      onChange={() => contestar(tabla.clave, c.numero, opcion)}
                                    />
                                    {opcion ? "Sí" : "No"} {!tabla.tipo && <small>{opcion ? c.si : c.no} pts</small>}
                                  </label>
                                ))}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    </fieldset>
                  ))}

                  <p className="dt-total" aria-live="polite">
                    {esRhf && !esPs ? "Criterios de preferencia" : "Puntaje"}: <strong>{puntaje === null ? "—" : puntaje.toFixed(2)}</strong>
                    {esPs
                      ? " de 100: ordena el listado del Comité (RO PS 8.1.2)"
                      : esRhf
                        ? "% cumplidos (el Comité los consulta; el listado va por fecha de registro, RO 8.1.2 n)"
                        : " de 100"}
                    {!esRhf && tablas.length > 1 && " (promedio de las tablas)"}
                    {sinContestar > 0 && <span> · faltan {sinContestar} criterio(s) por contestar</span>}
                  </p>
                  {incumplidos.length > 0 && (
                    <div className="dt-error" role="status">
                      No cumple criterios obligatorios; el dictamen solo puede ser desfavorable (RO 8.1.1.1):
                      <ul className="dt-motivos">{incumplidos.map((m) => <li key={m}>{m}</li>)}</ul>
                    </div>
                  )}
                </>
              )}
              {error && <p className="dt-error" role="alert">{error}</p>}
            </>
          )}
        </div>

        {pendiente && evaluacion && !evaluacion.falta && (
          <>
            <div className="dt-observaciones">
              <label htmlFor="dt-observaciones">Opinión técnica (obligatoria si es desfavorable)</label>
              <textarea
                id="dt-observaciones"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                placeholder="Ej. Superficie arbolada suficiente para el PMF; sin sobreposición; fuera de ANP."
              />
            </div>
            <div className="ps-acciones">
              <button
                type="button"
                className="ps-boton ps-boton--secundario"
                disabled={!puedeDesfavorable || enviando}
                onClick={() => emitir(false)}
              >
                Emitir desfavorable
              </button>
              <button
                type="button"
                className="ps-boton ps-boton--primario"
                disabled={!puedeFavorable || enviando}
                onClick={() => emitir(true)}
              >
                Emitir favorable
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
