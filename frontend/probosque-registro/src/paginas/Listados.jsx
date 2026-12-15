import { useEffect, useRef, useState } from "react";
import FirmasActa from "../componentes/FirmasActa";
import SesionComite from "../componentes/SesionComite";
import { ESTADOS, nombrePrograma, siglasPrograma } from "../datos/catalogos";
import { ROLES } from "../datos/usuarios";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import {
  asignarPresupuesto,
  ETIQUETA_RESULTADO,
  folioProyecto,
  factiblesTardias,
  ordenPrioridad,
  puntajeDe,
  RESULTADO,
} from "../utilidades/listados";
import { actaSesionComiteDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { puedeSerSoloPlanta } from "../utilidades/plantaciones";
import { apoyoDe, fechaLarga, pesos } from "../utilidades/reglas";
import "./Listados.css";

// De dónde sale el orden del listado según las RO del programa (numeral 8.1.2). Lo decide Django
// (aprobacion/priorizacion.py) y llega en solicitud.prioridad.regla.
const ORDEN = {
  DICTAMEN_TECNICO: "Ordenado por el puntaje del dictamen técnico (RO 8.1.2; en Manejo Forestal, 8.1.1.3), del más alto al más bajo.",
  CRITERIOS: "Ordenado por el puntaje de los criterios de priorización de las RO (8.1.2), del más alto al más bajo.",
  FECHA: "Las RO de este programa asignan los apoyos conforme a la fecha en que se registró cada solicitud.",
};

const TONO = {
  [RESULTADO.ESPERA]: "app-etiqueta--alerta",
  [RESULTADO.SIN_MONTO]: "app-etiqueta--cerrada",
};

// Resultado de los correos de alta (folio para crear la cuenta) que manda Django al aprobar
const avisoCorreos = ({ sinCorreo }) =>
  sinCorreo.length === 0
    ? "Se les envió un correo con su folio para crear su cuenta en el sistema."
    : `No se pudo enviar el correo de alta a: ${sinCorreo.join(", ")}. Avísales por otro medio para que creen su cuenta.`;

// Django guarda pesos con 2 decimales: se redondea al centavo antes de enviar
const aCentavos = (monto) => Math.round((Number(monto) || 0) * 100) / 100;

const nombreDe = (s) =>
  [s.nombres, s.apellidos, s.segundoApellido].filter(Boolean).join(" ") || s.razonSocial || s.folio;

// HU-2.5-01 · Consolidación y aprobación de listados (Instancia Ejecutora y Comité de Admisión).
// 1) Listado preliminar: las solicitudes con dictamen jurídico favorable, en el orden en que llegaron.
// 2) Suficiencia presupuestal: se captura el techo y cada solicitud aprobada le resta su monto;
//    la que ya no alcanza queda en lista de espera.
// 3) Listado definitivo: al aprobarlo, cada solicitud aprobada recibe su folio de proyecto.
//    Solo el Coordinador del Comité lo aprueba o lo reabre; el resto del Comité prepara el borrador.
export default function Listados() {
  const { usuario } = useSesion();
  const esCoordinador = usuario?.rol === ROLES.COORDINADOR;
  const { solicitudes, convocatorias, cargando, leerListado, guardarListado, aprobarListado, reabrirListado } =
    useAlmacen();
  const [aviso, setAviso] = useState(null); // { texto, error }
  const [guardando, setGuardando] = useState(false);
  const [priorizando, setPriorizando] = useState(null); // id de la solicitud cuyos criterios se están evaluando
  const [enSesion, setEnSesion] = useState(false); // formulario de la sesión del Comité (RO 9.4.2) abierto
  const [convocatoriaId, setConvocatoriaId] = useState(null);
  // Copia local del listado para escribir sin esperar a la API; la base de datos es la que manda
  const [listado, setListado] = useState({ techo: "", montos: {} });
  const temporizador = useRef(null);
  const guardado = convocatoriaId === null ? null : leerListado(convocatoriaId);

  const elegir = (id) => {
    clearTimeout(temporizador.current);
    setConvocatoriaId(id);
    setEnSesion(false);
  };

  // Al cambiar de convocatoria, o al aprobar o reabrir, se toma lo que tiene la base
  useEffect(() => {
    if (guardado) setListado(guardado);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convocatoriaId, guardado?.aprobadoEl, guardado?.sesion]); // sesion: cambia al registrar las firmas del acta

  // Al cargar se abre la primera convocatoria que ya tiene solicitudes dictaminadas
  useEffect(() => {
    if (convocatoriaId !== null || convocatorias.length === 0) return;
    const conDictamen = convocatorias.find((c) =>
      solicitudes.some(
        (s) => s.convocatoriaId === c.id && [ESTADOS.JURIDICO_FAVORABLE, ESTADOS.BENEFICIARIO].includes(s.estado)
      )
    );
    elegir((conDictamen ?? convocatorias[0]).id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convocatorias, solicitudes]);

  // Techo y montos: se ven al instante y se guardan en la base medio segundo después de dejar de escribir
  // (como un debounce en Express/React: una sola petición en lugar de una por tecla)
  const cambiar = (parcial) => {
    const nuevo = { ...listado, ...parcial };
    setListado(nuevo);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => {
      guardarListado(convocatoriaId, { techo: nuevo.techo, montos: nuevo.montos }).catch((error) =>
        setAviso({ texto: `No se guardó el borrador: ${error.message}`, error: true })
      );
    }, 500);
  };
  useEffect(() => () => clearTimeout(temporizador.current), []);

  const convocatoria = convocatorias.find((c) => c.id === convocatoriaId);
  const delPrograma = solicitudes.filter((s) => s.convocatoriaId === convocatoriaId);
  const rechazadas = delPrograma.filter((s) => s.estado === ESTADOS.NO_FACTIBLE);
  const enTramite = delPrograma.filter(
    (s) => ![ESTADOS.NO_FACTIBLE, ESTADOS.JURIDICO_FAVORABLE, ESTADOS.BENEFICIARIO].includes(s.estado)
  ).length;

  // Listado preliminar: en Plantaciones el monto sale del concepto y la superficie, y en Manejo
  // Forestal Sustentable lo calcula Django con la tabla de las RO (num. 7.2). En esos dos no se puede
  // cambiar; en los demás programas todavía lo captura la Instancia Ejecutora.
  const preliminar = ordenPrioridad(delPrograma.filter((s) => s.estado === ESTADOS.JURIDICO_FAVORABLE)).map((s) => {
    const apoyo = apoyoDe(s);
    // Plantaciones, concepto II: el Comité puede apoyarla solo con planta si no hay recurso (monto "0" en el borrador)
    const opcionSoloPlanta = puedeSerSoloPlanta(s);
    const soloPlanta = opcionSoloPlanta && String(listado.montos[s.id] ?? "") === "0";
    return {
      id: s.id,
      folio: s.folio,
      nombre: nombreDe(s),
      municipio: s.Municipio_predio,
      registradaEl: s.registradaEl,
      prioridad: puntajeDe(s),
      // Restauración: criterios de preferencia (RO RHF 8.1.2) que contestó el Área Técnica en el dictamen técnico.
      // No mueven el orden (8.1.2 n, punto 7: sin presupuesto para todas, se asigna por fecha de registro);
      // el Comité los consulta y un predio de una dependencia pública queda al final (8.1.2 m).
      preferencias: s.programa === "restauracion" ? s.desglosePuntaje : [],
      montoCalculado: Boolean(apoyo),
      opcionSoloPlanta,
      soloPlanta,
      monto: soloPlanta ? 0 : apoyo ? apoyo.total : listado.montos[s.id] ?? "",
    };
  });

  const aprobado = Boolean(listado.aprobadoEl);
  const calculo = asignarPresupuesto(preliminar, listado.techo);
  // Ya aprobado se muestra lo que se aprobó ese día, aunque después cambien los datos
  const filas = aprobado ? listado.filas : calculo.filas;
  const comprometido = aprobado ? listado.comprometido : calculo.comprometido;
  const disponible = aprobado ? listado.disponible : calculo.disponible;
  const cuenta = (resultado) => filas.filter((f) => f.resultado === resultado).length;
  // Aprobado el listado, las que se vuelvan factibles después no están en la foto: se muestran aparte
  const tardias = aprobado ? factiblesTardias(preliminar, listado.filas) : [];
  const faltanMontos = cuenta(RESULTADO.SIN_MONTO) > 0;
  const sinTecho = listado.techo === "" || Number(listado.techo) < 0;
  const regla = delPrograma[0]?.prioridad.regla ?? "FECHA";
  const conPreferencias = convocatoria?.programa === "restauracion"; // columna de criterios de preferencia (RHF)
  // Sin puntaje no se sabe el orden: en los programas con criterios hay que evaluarlos todos antes de aprobar
  const sinPrioridad = !aprobado && regla === "CRITERIOS" ? preliminar.filter((p) => p.prioridad === null).length : 0;
  const filaPriorizando = preliminar.find((p) => p.id === priorizando);

  // Ejecuta una llamada a la API y muestra el resultado o el error
  // exito puede ser un texto o una función que recibe lo que regresó la acción
  const guardarEnBase = async (accion, exito) => {
    setGuardando(true);
    setAviso(null);
    try {
      const resultado = await accion();
      setAviso({ texto: typeof exito === "function" ? exito(resultado) : exito });
      return true;
    } catch (error) {
      setAviso({ texto: `No se guardó: ${error.message}`, error: true });
      return false;
    } finally {
      setGuardando(false);
    }
  };

  // Las aprobadas de un listado ya con folios → cuerpo de POST /api/listados/aprobar/
  const aprobadasDe = (filasListado) =>
    filasListado
      .filter((f) => f.resultado === RESULTADO.APROBADA)
      .map((f) => ({ solicitud: f.id, folio_proyecto: f.folioProyecto, monto: aCentavos(f.monto) }));

  // El Comité aprueba el listado en una sesión con quórum (RO 9.4.2): SesionComite la captura y llama aquí.
  // Si Django rechaza la sesión o el listado, el error se queda en el formulario para corregirlo.
  const aprobar = async (sesion) => {
    let consecutivo = 0;
    const ejercicio = convocatoria.fechaApertura.slice(0, 4);
    // Folios provisionales para armar la petición: Django asigna los definitivos (siguen al más alto del
    // programa y año, aunque sea de otra convocatoria) y regresa la foto del listado ya con ellos
    const filasDefinitivas = calculo.filas.map((f) => ({
      ...f,
      folioProyecto:
        f.resultado === RESULTADO.APROBADA
          ? folioProyecto(siglasPrograma(convocatoria.programa), ejercicio, ++consecutivo)
          : "",
    }));
    // Django guarda la foto del listado y pasa las aprobadas a BENEFICIARIO; si falla, sigue como preliminar
    clearTimeout(temporizador.current);
    const aprobadas = aprobadasDe(filasDefinitivas);
    const r = await aprobarListado(convocatoriaId, {
      techo: aCentavos(listado.techo),
      comprometido: calculo.comprometido,
      disponible: calculo.disponible,
      filas: filasDefinitivas,
      aprobadas,
      sesion,
    });
    setEnSesion(false);
    setAviso({
      texto:
        (aprobadas.length === 0
          ? "Listado aprobado sin solicitudes aprobadas: el techo no alcanzó para ninguna."
          : `Listado aprobado: ${aprobadas.length} solicitud(es) ya son beneficiarias del programa. ${avisoCorreos(r)}`) +
        " Ya puedes descargar el acta de la sesión del Comité.",
    });
  };

  // Acta de la sesión del Comité en PDF (la firma electrónicamente la Secretaría Técnica)
  const descargarActa = async () => {
    try {
      await descargarPdf(
        actaSesionComiteDe({
          convocatoria,
          listado,
          rechazadas: rechazadas.map((s) => ({ folio: s.folio, nombre: nombreDe(s) })),
        })
      );
    } catch (e) {
      setAviso({ texto: `No se pudo generar el acta: ${e.message}`, error: true });
    }
  };

  const reabrir = async () => {
    if (!window.confirm("¿Reabrir el listado? Las solicitudes aprobadas dejan de ser beneficiarias y se descartan sus folios de proyecto.")) return;
    await guardarEnBase(() => reabrirListado(convocatoriaId), "Listado reabierto.");
  };

  if (cargando && convocatorias.length === 0) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando solicitudes...</p>;
  }

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Consolidación y aprobación de listados</h1>
      <p className="app-entrada">
        El listado preliminar reúne las solicitudes con dictamen favorable en el orden que fijan las Reglas de
        Operación del programa (se explica arriba de la tabla).
        Captura el techo presupuestal: cada solicitud aprobada le resta su monto y las que ya no alcanzan
        quedan en lista de espera.
      </p>

      {convocatorias.length === 0 ? (
        <p className="app-vacio">Todavía no hay convocatorias publicadas.</p>
      ) : (
        <>
          <div className="li-controles">
            <div className="app-campo">
              <label htmlFor="li-convocatoria">Convocatoria</label>
              <select id="li-convocatoria" value={convocatoriaId ?? ""} onChange={(e) => elegir(Number(e.target.value))}>
                {convocatorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {/* El número y el cierre distinguen dos convocatorias del mismo programa */}
                    {nombrePrograma(c.programa)} {c.fechaApertura.slice(0, 4)} · n.º {c.id} · cierra {c.fechaClausura}
                    {leerListado(c.id).aprobadoEl ? " · aprobado" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="app-campo">
              <label htmlFor="li-techo">Techo presupuestal (MXN)</label>
              <input
                id="li-techo"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                placeholder="Ej. 1500000"
                value={listado.techo}
                disabled={aprobado}
                onChange={(e) => cambiar({ techo: e.target.value })}
              />
            </div>
          </div>

          <dl className="li-resumen" aria-live="polite">
            <div><dt>Techo presupuestal</dt><dd>{pesos(Number(listado.techo) || 0)}</dd></div>
            <div><dt>Comprometido</dt><dd>{pesos(comprometido)}</dd></div>
            <div className="li-resumen--disponible"><dt>Disponible</dt><dd>{pesos(disponible)}</dd></div>
            <div><dt>Aprobadas</dt><dd>{cuenta(RESULTADO.APROBADA)}</dd></div>
            <div><dt>En espera</dt><dd>{cuenta(RESULTADO.ESPERA)}</dd></div>
            <div><dt>Rechazadas</dt><dd>{rechazadas.length}</dd></div>
          </dl>

          {aviso && (
            <p className={`app-aviso ${aviso.error ? "app-aviso--alerta" : ""}`} role="status">{aviso.texto}</p>
          )}

          {aprobado && (
            <p className="app-aviso" role="status">
              Listado definitivo aprobado el {fechaLarga(listado.aprobadoEl)}. Las solicitudes aprobadas ya tienen
              folio de proyecto y son personas beneficiarias.
              {tardias.length > 0 && ` Hay ${tardias.length} factible(s) que llegaron después: están abajo, en lista de espera.`}{" "}
              {listado.sesion && (
                <>
                  Lo aprobó el Comité en la {listado.sesion.numero} ({fechaLarga(listado.sesion.fecha)}).{" "}
                  <button type="button" className="app-enlace" onClick={descargarActa}>Descargar acta de la sesión (PDF)</button>{" "}
                </>
              )}
              {esCoordinador && (
                <button type="button" className="app-enlace" disabled={guardando} onClick={reabrir}>Reabrir listado</button>
              )}
            </p>
          )}
          {aprobado && listado.sesion && (
            <FirmasActa convocatoriaId={convocatoriaId} sesion={listado.sesion} puedeFirmar={esCoordinador} />
          )}


          {filaPriorizando && !aprobado && (
            <EditorPrioridad
              fila={filaPriorizando}
              onCancelar={() => setPriorizando(null)}
              onGuardado={(puntaje) => {
                setPriorizando(null);
                setAviso({ texto: `${filaPriorizando.folio}: prioridad evaluada con ${puntaje} puntos. El listado se reordenó.` });
              }}
            />
          )}

          <h2 className="app-subtitulo">{aprobado ? "Listado definitivo" : "Listado preliminar"}</h2>
          {filas.length > 0 && (
            <p className="li-orden">
              {ORDEN[regla]}{regla !== "FECHA" && " Si empatan, va primero la que se registró antes."}
              {sinPrioridad > 0 && ` Faltan ${sinPrioridad} solicitud(es) por evaluar: van al final hasta tener puntaje.`}
            </p>
          )}
          {filas.length === 0 ? (
            <p className="app-vacio">
              Esta convocatoria todavía no tiene solicitudes con dictamen jurídico favorable.
            </p>
          ) : (
            <div className="li-tabla-caja">
              <table className="li-tabla">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Folio</th>
                    <th scope="col">Solicitante</th>
                    {conPreferencias && <th scope="col">Criterios de preferencia</th>}
                    <th scope="col">Recibida</th>
                    {regla !== "FECHA" && <th scope="col" className="li-numero">Prioridad</th>}
                    <th scope="col" className="li-numero">Monto del apoyo</th>
                    <th scope="col">Resultado</th>
                    <th scope="col" className="li-numero">Presupuesto restante</th>
                    {aprobado && <th scope="col">Folio de proyecto</th>}
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f, i) => (
                    <tr key={f.id}>
                      <td>{i + 1}</td>
                      <td className="li-folio">{f.folio}</td>
                      <td>
                        {f.nombre}
                        {f.municipio && <small>{f.municipio}</small>}
                      </td>
                      {conPreferencias && (
                        <td>
                          {f.preferencias?.length ? (
                            <details className="li-desglose">
                              <summary>
                                <strong>{f.preferencias.filter((c) => c.cumple).length}</strong> de {f.preferencias.length} cumplidos
                              </summary>
                              <ol>
                                {f.preferencias.map((c) => (
                                  <li key={c.criterio} className={c.cumple ? "li-cumple" : undefined}>
                                    <span>{c.criterio}</span> {c.texto} <b>{c.cumple ? "Sí" : "No"}</b>
                                  </li>
                                ))}
                              </ol>
                            </details>
                          ) : (
                            <small>Sin dictamen técnico</small>
                          )}
                        </td>
                      )}
                      <td>{fechaLarga(f.registradaEl)}</td>
                      {regla !== "FECHA" && (
                        <td className="li-numero">
                          {regla === "CRITERIOS" && !aprobado ? (
                            <button
                              type="button"
                              className={`app-enlace ${f.prioridad === null ? "li-sin-prioridad" : ""}`}
                              aria-label={`Evaluar los criterios de priorización de ${f.folio}`}
                              onClick={() => setPriorizando(f.id)}
                            >
                              {f.prioridad === null ? "Evaluar" : `${f.prioridad} pts`}
                            </button>
                          ) : f.prioridad === null || f.prioridad === undefined ? (
                            "—"
                          ) : (
                            `${f.prioridad} pts`
                          )}
                        </td>
                      )}
                      <td className="li-numero">
                        {aprobado || f.montoCalculado ? (
                          <>
                            {Number(f.monto) > 0 ? pesos(Number(f.monto)) : "Solo planta"}
                            {f.montoCalculado && convocatoria?.programa !== "guardabosques" && (
                              <small className="li-concuerda">Concuerda con las RO y el dictamen</small>
                            )}
                            {!aprobado && f.opcionSoloPlanta && (
                              <label className="li-solo-planta">
                                <input
                                  type="checkbox"
                                  checked={f.soloPlanta}
                                  onChange={(e) => cambiar({ montos: { ...listado.montos, [f.id]: e.target.checked ? "0" : "" } })}
                                />
                                Sin recurso: solo planta (RO 7.2 II)
                              </label>
                            )}
                          </>
                        ) : (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            aria-label={`Monto del apoyo de ${f.folio}`}
                            placeholder="Monto"
                            value={f.monto}
                            onChange={(e) => cambiar({ montos: { ...listado.montos, [f.id]: e.target.value } })}
                          />
                        )}
                      </td>
                      <td>
                        <span className={`app-etiqueta ${TONO[f.resultado] ?? ""}`}>{ETIQUETA_RESULTADO[f.resultado]}</span>
                      </td>
                      <td className="li-numero">{f.resultado === RESULTADO.SIN_MONTO ? "—" : pesos(f.restante)}</td>
                      {aprobado && <td className="li-folio">{f.folioProyecto || "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!aprobado && filas.length > 0 && (
            <div className="li-acciones">
              <p>
                {sinTecho
                  ? "Captura el techo presupuestal para asignar el listado."
                  : sinPrioridad > 0
                    ? "Evalúa los criterios de priorización de todas las solicitudes para poder aprobar."
                    : faltanMontos
                    ? "Captura el monto del apoyo de todas las solicitudes para poder aprobar."
                    : esCoordinador
                      ? "Revisa la asignación. El listado se aprueba en sesión del Comité: registra la sesión y su asistencia (RO 9.4.2). Al aprobar se generan los folios de proyecto."
                      : "El borrador está listo. El Coordinador del Comité es quien aprueba el listado definitivo."}
              </p>
              {esCoordinador && !enSesion && (
                <button
                  type="button"
                  className="app-boton app-boton--primario"
                  disabled={sinTecho || faltanMontos || sinPrioridad > 0 || guardando}
                  onClick={() => setEnSesion(true)}
                >
                  Registrar la sesión del Comité y aprobar
                </button>
              )}
            </div>
          )}

          {esCoordinador && enSesion && !aprobado && (
            <SesionComite programa={convocatoria.programa} onCancelar={() => setEnSesion(false)} onAprobar={aprobar} />
          )}

          {tardias.length > 0 && (
            <section className="li-tardias" aria-labelledby="li-tardias-titulo">
              <h2 className="app-subtitulo" id="li-tardias-titulo">
                Factibles después de aprobar el listado (lista de espera)
              </h2>
              <p className="li-nota">
                {tardias.length === 1 ? "Esta solicitud obtuvo" : "Estas solicitudes obtuvieron"} sus dictámenes
                favorables después del {fechaLarga(listado.aprobadoEl)}, por eso no están en el listado definitivo.
                Para incluirlas, reabre el listado y vuelve a aprobarlo, o úsalas para sustituir a una persona dada de
                baja en "Sanciones y sustituciones" (RO 10.2 b).
              </p>
              <ul className="li-rechazadas">
                {tardias.map((t) => (
                  <li key={t.id}>
                    <span className="li-folio">{t.folio}</span> {t.nombre}
                    {regla !== "FECHA" && t.prioridad !== null && <> · {t.prioridad} puntos</>}
                    {t.monto !== "" && <> · {pesos(t.monto)}</>}
                    <span className="app-etiqueta app-etiqueta--proxima">Lista de espera</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <h2 className="app-subtitulo">Rechazadas (no factibles)</h2>
          {rechazadas.length === 0 ? (
            <p className="li-nota">Ninguna solicitud de esta convocatoria tiene dictamen desfavorable.</p>
          ) : (
            <ul className="li-rechazadas">
              {rechazadas.map((s) => (
                <li key={s.id}>
                  <span className="li-folio">{s.folio}</span> {nombreDe(s)}
                  <span className="app-etiqueta app-etiqueta--negativa">Rechazada</span>
                </li>
              ))}
            </ul>
          )}

          {enTramite > 0 && (
            <p className="li-nota">
              {enTramite === 1 ? "1 solicitud sigue" : `${enTramite} solicitudes siguen`} en cotejo o dictamen y
              todavía no {enTramite === 1 ? "entra" : "entran"} al listado.
            </p>
          )}
          <p className="li-nota">
            Los predios de dependencias públicas van al final: si no alcanza el presupuesto quedan en lista de espera
            (RO 8.1.2 m de Restauración y 8.1.1.1 de Manejo Forestal). El monto lo fijan las Reglas de Operación cuando
            el programa tiene monto fijo o cálculo (Plantaciones, Manejo Forestal, Restauración y Guardabosques): el
            Comité no puede aprobar otro.
          </p>
        </>
      )}
    </div>
  );
}

// HU-2.5-01 · Criterios de priorización de una solicitud (RO 8.1.2). Los criterios y sus puntos los manda Django;
// los que el formulario ya permite suponer (grupos prioritarios) llegan marcados como sugerencia.
function EditorPrioridad({ fila, onCancelar, onGuardado }) {
  const { criteriosDePrioridad, evaluarPrioridad } = useAlmacen();
  const [detalle, setDetalle] = useState(null);
  const [respuestas, setRespuestas] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    setDetalle(null);
    criteriosDePrioridad(fila.id)
      .then((d) => {
        if (!vigente) return;
        setDetalle(d);
        setRespuestas({ ...d.sugeridas, ...d.respuestas }); // lo ya guardado manda sobre la sugerencia
      })
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // Al cambiar de solicitud
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id]);

  const criterios = detalle?.criterios ?? [];
  const puntos = criterios.reduce(
    (suma, c) => suma + (c.opciones.find((o) => o.valor === respuestas[c.clave])?.puntos ?? 0),
    0
  );
  const faltan = criterios.filter((c) => !respuestas[c.clave]).length;

  const guardar = async (e) => {
    e.preventDefault();
    if (faltan) {
      setError(`Contesta todos los criterios (faltan ${faltan}).`);
      return;
    }
    setGuardando(true);
    setError("");
    try {
      const r = await evaluarPrioridad(fila.id, respuestas);
      onGuardado(r.puntaje);
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  return (
    <section className="app-panel li-prioridad" aria-labelledby="li-prioridad-titulo">
      <h2 id="li-prioridad-titulo" className="app-subtitulo">Criterios de priorización · {fila.folio}</h2>
      <p className="li-orden">{fila.nombre}. {detalle?.explicacion}</p>
      {detalle === null && !error && <p role="status">Cargando criterios...</p>}
      {detalle && (
        <form onSubmit={guardar} noValidate>
          {criterios.map((c) => (
            <fieldset key={c.clave} className="li-criterio">
              <legend>{c.texto}</legend>
              <div className="li-opciones">
                {c.opciones.map((o) => (
                  <label key={o.valor}>
                    <input
                      type="radio"
                      name={`criterio-${c.clave}`}
                      checked={respuestas[c.clave] === o.valor}
                      onChange={() => setRespuestas({ ...respuestas, [c.clave]: o.valor })}
                    />{" "}
                    {o.etiqueta} <small>({o.puntos} pts)</small>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <p className="li-puntaje" aria-live="polite">
            Puntaje: <strong>{puntos}</strong> de {detalle.maximo}
            {faltan > 0 && ` · faltan ${faltan} criterio(s)`}
          </p>
          {Object.keys(detalle.sugeridas).length > 0 && Object.keys(detalle.respuestas).length === 0 && (
            <p className="li-orden">Algunos criterios vienen marcados con lo que la persona declaró en su solicitud; revísalos.</p>
          )}
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="li-acciones">
            <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
              {guardando ? "Guardando..." : "Guardar prioridad"}
            </button>
          </div>
        </form>
      )}
      {error && detalle === null && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
    </section>
  );
}