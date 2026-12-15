import { useEffect, useState } from "react";
import { nombreConcepto, nombrePrograma } from "../datos/catalogos";
import DocumentoOficial from "../componentes/DocumentoOficial";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { valePlantaDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { PROGRAMA_PS, densidad, plantaDisponible } from "../utilidades/plantaciones";
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import {
  ETIQUETA_VALE, PLAZO_RECOLECCION, TONO_VALE, conceptoDePlanta, estaFormalizada, validarEntrega, validarVale,
} from "../utilidades/seguimiento";
import "./Listados.css"; // misma tabla y resumen que los listados del Comité
import "./Contratos.css";
import "./Formalizacion.css";

// HU-3.3-01 · Vale y entrega de planta (responsable de entrega de planta).
// Lista a las personas beneficiarias de los programas que donan planta (Plantaciones y Restauración).
// Se emite el vale de salida con el concepto aprobado, se consulta (y descarga en PDF), y se registran la carta
// compromiso y la entrega dentro del plazo de recolección. En Restauración un vale vencido se sustituye por uno nuevo;
// en Plantaciones la planta sale del inventario del vivero, puede haber un vale por especie y la de un vale vencido
// se pierde (RO PS 8.1.7).
export default function EntregaPlanta() {
  const { solicitudes, convocatorias, cargando, leerValesPlanta, leerExistencias } = useAlmacen();
  const [existencias, setExistencias] = useState([]); // Plantaciones: inventario del vivero
  const [vales, setVales] = useState(null); // null = cargando
  const [abierta, setAbierta] = useState(null); // { id, modo: "emitir" | "vale", valeId }
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    Promise.all([leerValesPlanta(), leerExistencias()])
      .then(([v, x]) => vigente && (setVales(v), setExistencias(x)))
      .catch((e) => vigente && (setVales([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || vales === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando vales de planta...</p>;
  }

  const filas = beneficiariosDe(convocatorias, solicitudes)
    .filter((f) => PLAZO_RECOLECCION[f.programa])
    .map((f) => {
      const suyos = vales.filter((v) => v.solicitud === f.id); // Django los da del más reciente al más antiguo
      return { ...f, vales: suyos, vale: suyos[0], concepto: conceptoDePlanta(f.solicitud, nombreConcepto) };
    });
  const filaAbierta = filas.find((f) => f.id === abierta?.id);
  const valeAbierto = filaAbierta?.vales.find((v) => v.id === abierta.valeId);
  const cuenta = (estado) => filas.filter((f) => f.vale?.estado === estado).length;

  const guardarVale = (vale, texto) => {
    setVales((antes) => [vale, ...antes.filter((v) => v.id !== vale.id)]);
    setAbierta({ id: vale.solicitud, modo: "vale", valeId: vale.id });
    setAviso(texto);
    leerExistencias().then(setExistencias).catch((e) => setError(e.message)); // el vale apartó planta
  };

  const abrir = (id, modo, valeId) => {
    setAviso("");
    setAbierta({ id, modo, valeId });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Entrega de planta</h1>
      <p className="app-entrada">
        Emite el vale de salida de planta de cada persona beneficiaria según su concepto aprobado y registra la carta
        compromiso y la entrega. Plantaciones tiene {PLAZO_RECOLECCION.plantaciones} para recoger la planta y
        Restauración {PLAZO_RECOLECCION.restauracion}.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && abierta.modo === "emitir" && (
        <EmitirVale
          fila={filaAbierta}
          existencias={existencias}
          onCancelar={() => setAbierta(null)}
          onEmitido={(vale) => guardarVale(vale, `${vale.numero}: vale emitido. Recoger a más tardar el ${fechaLarga(vale.fechaLimite)}.`)}
        />
      )}
      {valeAbierto && abierta.modo === "vale" && (
        <ConsultaVale
          key={valeAbierto.id}
          vale={valeAbierto}
          fila={filaAbierta}
          onCerrar={() => setAbierta(null)}
          onEntregado={(vale) => guardarVale(vale, `${vale.numero}: planta entregada el ${fechaLarga(vale.entregadoEl)}.`)}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay personas beneficiarias de Plantaciones Sustentables o Restauración Hidrológico-Forestal.
          Aparecen aquí cuando el Comité aprueba el listado definitivo.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Beneficiarios con planta</dt><dd>{filas.length}</dd></div>
            <div><dt>Vales por recoger</dt><dd>{cuenta("VIGENTE")}</dd></div>
            <div className="li-resumen--disponible"><dt>Planta entregada</dt><dd>{cuenta("ENTREGADO")}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Concepto aprobado</th>
                  <th scope="col">Vale de salida</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const esPs = f.programa === PROGRAMA_PS;
                  // Plantaciones: mientras le quede planta por asignar, aunque tenga otro vale vigente (otra especie)
                  const planta = plantaDisponible(f.solicitud, f.vales);
                  const puedeEmitir = esPs ? !planta || planta.disponibles > 0 : !f.vale || f.vale.estado === "VENCIDO";
                  const visibles = esPs ? f.vales : f.vales.slice(0, 1);
                  return (
                    <tr key={f.id} className={f.id === abierta?.id ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                      <td>{f.concepto}</td>
                      <td>
                        {visibles.length ? (
                          visibles.map((v) => (
                            <div key={v.id}>
                              <span className={`app-etiqueta ${TONO_VALE[v.estado] ?? ""}`}>{ETIQUETA_VALE[v.estado]}</span>
                              <small>
                                {v.numero}{esPs && ` · ${v.cantidad.toLocaleString("es-MX")} de ${v.especies}`} ·{" "}
                                {v.estado === "ENTREGADO" ? `entregada el ${fechaLarga(v.entregadoEl)}`
                                  : `${v.estado === "VENCIDO" ? "venció" : "vence"} el ${fechaLarga(v.fechaLimite)}`}
                              </small>
                            </div>
                          ))
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Sin vale</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <div className="fo-acciones fo-acciones--junto">
                          {visibles.map((v) => (
                            <button key={v.id} type="button" className="app-boton" onClick={() => abrir(f.id, "vale", v.id)}
                              aria-label={`Consultar el vale ${v.numero}`}>
                              {v.estado === "VIGENTE" ? "Registrar entrega" : "Ver vale"}{visibles.length > 1 && ` ${v.numero.split("-").pop()}`}
                            </button>
                          ))}
                          {puedeEmitir && (
                            <button type="button" className="app-boton app-boton--primario" onClick={() => abrir(f.id, "emitir")}
                              aria-label={`Emitir vale de planta para ${f.folioProyecto}`}>
                              {f.vale ? "Emitir vale nuevo" : "Emitir vale"}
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

      <Inventario existencias={existencias} onCambio={setExistencias} />
    </div>
  );
}

// Plantaciones · Inventario del vivero por especie (necesidad 37; RO PS 7.2, criterio general 8). Los vales vigentes
// apartan planta y los entregados la descuentan.
function Inventario({ existencias, onCambio }) {
  const { moverExistencia, leerExistencias } = useAlmacen();
  const [datos, setDatos] = useState({ vivero: "", especie: "", cantidad: "" });
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const guardar = async (e) => {
    e.preventDefault();
    const cantidad = Number(datos.cantidad);
    if (!datos.vivero.trim() || !datos.especie.trim() || !Number.isInteger(cantidad) || cantidad === 0) {
      setError("Escribe el vivero, la especie y cuántas piezas entran (número entero; con signo menos si es merma).");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      await moverExistencia({ ...datos, cantidad });
      onCambio(await leerExistencias());
      setDatos({ ...datos, especie: "", cantidad: "" });
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };
  const campo = (nombre) => ({
    id: `in-${nombre}`, value: datos[nombre], onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
  });

  return (
    <section aria-labelledby="in-titulo">
      <h2 className="app-subtitulo" id="in-titulo">Inventario del vivero · Plantaciones Sustentables</h2>
      {existencias.length === 0 ? (
        <p className="app-vacio">Todavía no hay planta registrada. Sin inventario no se pueden emitir vales de Plantaciones.</p>
      ) : (
        <div className="li-tabla-caja">
          <table className="li-tabla">
            <thead>
              <tr>
                <th scope="col">Vivero</th>
                <th scope="col">Especie</th>
                <th scope="col" className="li-numero">Existencia</th>
                <th scope="col" className="li-numero">En vales o entregada</th>
                <th scope="col" className="li-numero">Disponible</th>
              </tr>
            </thead>
            <tbody>
              {existencias.map((x) => (
                <tr key={x.id}>
                  <td>{x.vivero}</td>
                  <td>{x.especie}</td>
                  <td className="li-numero">{x.cantidad.toLocaleString("es-MX")}</td>
                  <td className="li-numero">{(x.cantidad - x.disponible).toLocaleString("es-MX")}</td>
                  <td className="li-numero">{x.disponible.toLocaleString("es-MX")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form onSubmit={guardar} noValidate className="app-panel">
        <h3 className="app-subtitulo">Registrar entrada o merma</h3>
        <div className="fo-campos">
          <div className="app-campo"><label htmlFor="in-vivero">Vivero</label><input {...campo("vivero")} /></div>
          <div className="app-campo"><label htmlFor="in-especie">Especie</label><input {...campo("especie")} /></div>
          <div className="app-campo">
            <label htmlFor="in-cantidad">Piezas (con signo menos si es merma)</label>
            <input type="number" step="1" {...campo("cantidad")} />
          </div>
        </div>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <div className="fo-acciones">
          <button type="submit" className="app-boton" disabled={guardando}>{guardando ? "Guardando..." : "Guardar en el inventario"}</button>
        </div>
      </form>
    </section>
  );
}

const Encabezado = ({ titulo, fila, children }) => (
  <header className="co-encabezado">
    <div>
      <h2 id="ep-titulo">{titulo}</h2>
      <p className="co-folio">{fila.folioProyecto} · {fila.nombre} · {fila.concepto}</p>
    </div>
    {children}
  </header>
);

// Formulario para emitir el vale. La carta compromiso puede llegar aquí o al registrar la entrega.
function EmitirVale({ fila, existencias, onCancelar, onEmitido }) {
  const { emitirVale } = useAlmacen();
  const [datos, setDatos] = useState({ vivero: "", especies: "", existencia: "", cantidad: "" });
  const esPs = fila.programa === PROGRAMA_PS; // la planta se elige del inventario del vivero
  const elegida = existencias.find((x) => String(x.id) === datos.existencia);
  const [carta, setCarta] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Plantaciones: tope de planta según la tabla "Apoyos por hectárea" (RO PS 7.2); null en Restauración
  const planta = plantaDisponible(fila.solicitud, fila.vales);

  const emitir = async (e) => {
    e.preventDefault();
    const nuevos = validarVale(datos, esPs);
    if (elegida && !nuevos.cantidad && Number(datos.cantidad) > elegida.disponible) {
      nuevos.cantidad = `El vivero solo tiene ${elegida.disponible.toLocaleString("es-MX")} piezas disponibles de ${elegida.especie}.`;
    }
    if (planta && !nuevos.cantidad && Number(datos.cantidad) > planta.disponibles) {
      nuevos.cantidad = `Este vale puede amparar hasta ${planta.disponibles.toLocaleString("es-MX")} plantas (RO 7.2).`;
    }
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onEmitido(await emitirVale(fila.id, { ...datos, cartaCompromiso: carta[0] ?? null }));
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  const campo = (nombre) => ({
    id: `ep-${nombre}`,
    value: datos[nombre],
    onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
    "aria-invalid": Boolean(errores[nombre]),
  });

  return (
    <section className="app-panel co-editor" aria-labelledby="ep-titulo">
      <Encabezado titulo="Emitir vale de salida de planta" fila={fila} />
      <p className="fo-nota">
        La persona beneficiaria tendrá {PLAZO_RECOLECCION[fila.programa]} para recoger la planta a partir de hoy.
      </p>
      {planta && (
        <p className="fo-nota">
          Planta que corresponde según las Reglas de Operación (7.2):{" "}
          {planta.detalle.map((d) => `${d.tipo} ${d.hectareas} ha (${densidad(d.por_ha)})`).join("; ")}. Máximo{" "}
          <strong>{planta.maximo.toLocaleString("es-MX")}</strong> plantas; otros vales ya amparan{" "}
          {planta.amparadas.toLocaleString("es-MX")} (contando los vencidos, que se pierden a los 30 días) y quedan <strong>{planta.disponibles.toLocaleString("es-MX")}</strong>.
        </p>
      )}
      <form onSubmit={emitir} noValidate>
        <div className="fo-campos">
          {esPs ? (
            <div className="app-campo">
              <label htmlFor="ep-existencia">Planta del inventario</label>
              <select {...campo("existencia")}>
                <option value="">Elige...</option>
                {existencias.filter((x) => x.disponible > 0).map((x) => (
                  <option key={x.id} value={x.id}>{x.especie} · {x.vivero} ({x.disponible.toLocaleString("es-MX")} disponibles)</option>
                ))}
              </select>
              {errores.existencia && <small className="fo-error">{errores.existencia}</small>}
            </div>
          ) : (
            <div className="app-campo">
              <label htmlFor="ep-vivero">Vivero de PROBOSQUE</label>
              <input {...campo("vivero")} />
              {errores.vivero && <small className="fo-error">{errores.vivero}</small>}
            </div>
          )}
          <div className="app-campo">
            <label htmlFor="ep-cantidad">Cantidad de plantas</label>
            <input type="number" min="1" step="1" max={planta?.disponibles} {...campo("cantidad")} />
            {errores.cantidad && <small className="fo-error">{errores.cantidad}</small>}
          </div>
          {!esPs && (
            <div className="app-campo fo-ancho">
              <label htmlFor="ep-especies">Especies</label>
              <input {...campo("especies")} />
              {errores.especies && <small className="fo-error">{errores.especies}</small>}
            </div>
          )}
          <div className="app-campo fo-ancho">
            <label htmlFor="ep-carta">Carta compromiso (PDF, opcional ahora)</label>
            <ZonaArchivo id="ep-carta" archivos={carta} accept=".pdf" onCambiar={setCarta} />
          </div>
        </div>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
          <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
            {guardando ? "Emitiendo..." : "Emitir vale"}
          </button>
        </div>
      </form>
    </section>
  );
}

// Consulta del vale (hoja oficial + PDF) y, si está vigente, el registro de la entrega
function ConsultaVale({ fila, vale, onCerrar, onEntregado }) {
  const { convocatorias, entregarPlanta } = useAlmacen();
  const [entregadoEl, setEntregadoEl] = useState("");
  const [carta, setCarta] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const hoy = hoyISO();
  const formalizada = estaFormalizada(fila.solicitud);

  const documento = valePlantaDe({
    solicitud: fila.solicitud,
    convocatoria: convocatorias.find((c) => c.id === fila.convocatoriaId),
    vale,
    concepto: fila.concepto,
    plazo: PLAZO_RECOLECCION[fila.programa],
  });

  const entregar = async (e) => {
    e.preventDefault();
    const datos = { entregadoEl, cartaCompromiso: carta[0] };
    const nuevos = validarEntrega(datos, vale, { hoy, formalizada });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      onEntregado(await entregarPlanta(vale, { entregadoEl, cartaCompromiso: carta[0] ?? null }));
      setEntregadoEl("");
      setCarta([]);
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className="app-panel co-editor" aria-labelledby="ep-titulo">
      <Encabezado titulo={`Vale ${vale.numero}`} fila={fila}>
        <div className="fo-acciones fo-acciones--junto">
          <button type="button" className="app-boton" onClick={() => descargarPdf(documento).catch((e) => setError(e.message))}>
            Descargar PDF
          </button>
          <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
        </div>
      </Encabezado>

      {vale.estado === "VENCIDO" && (
        <p className="app-aviso app-aviso--alerta" role="status">
          El vale venció el {fechaLarga(vale.fechaLimite)} sin entrega.{" "}
          {fila.programa === PROGRAMA_PS ? "La persona pierde esa planta y regresa al inventario del vivero (RO 8.1.7)." : "Emite un vale nuevo."}
        </p>
      )}

      {vale.estado === "VIGENTE" && (
        <form onSubmit={entregar} noValidate>
          <h3 className="app-subtitulo">Registrar entrega</h3>
          <div className="fo-campos">
            <div className="app-campo">
              <label htmlFor="ep-entregado">Fecha de entrega en el vivero</label>
              <input
                id="ep-entregado"
                type="date"
                min={vale.emitidoEl}
                max={[hoy, vale.fechaLimite].sort()[0]}
                value={entregadoEl}
                onChange={(e) => setEntregadoEl(e.target.value)}
                aria-invalid={Boolean(errores.entregadoEl)}
              />
              {errores.entregadoEl && <small className="fo-error">{errores.entregadoEl}</small>}
            </div>
            <div className="app-campo">
              <label htmlFor="ep-carta-entrega">
                Carta compromiso (PDF){formalizada || vale.cartaCompromisoUrl ? ", opcional" : ""}
              </label>
              <ZonaArchivo
                id="ep-carta-entrega"
                archivos={carta}
                accept=".pdf"
                invalida={Boolean(errores.cartaCompromiso)}
                texto={vale.cartaCompromisoUrl ? `Actual: ${vale.cartaCompromisoNombre}` : undefined}
                onCambiar={setCarta}
              />
              {errores.cartaCompromiso && <small className="fo-error">{errores.cartaCompromiso}</small>}
            </div>
          </div>
          {!formalizada && (
            <p className="fo-nota">El contrato de adhesión aún no se formaliza: la entrega requiere la carta compromiso.</p>
          )}
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
              {guardando ? "Guardando..." : "Registrar entrega"}
            </button>
          </div>
        </form>
      )}

      {vale.estado !== "VIGENTE" && error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      <DocumentoOficial documento={documento} />
    </section>
  );
}
