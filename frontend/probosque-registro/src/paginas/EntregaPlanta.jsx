import { useEffect, useState } from "react";
import { nombreConcepto, nombrePrograma } from "../datos/catalogos";
import DocumentoOficial from "../componentes/DocumentoOficial";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { valePlantaDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { densidad, plantaDisponible } from "../utilidades/plantaciones";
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
// compromiso y la entrega dentro del plazo de recolección. Un vale vencido sin entrega se sustituye por uno nuevo.
export default function EntregaPlanta() {
  const { solicitudes, convocatorias, cargando, leerValesPlanta } = useAlmacen();
  const [vales, setVales] = useState(null); // null = cargando
  const [abierta, setAbierta] = useState(null); // { id, modo: "emitir" | "vale" }
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerValesPlanta()
      .then((v) => vigente && setVales(v))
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
  const cuenta = (estado) => filas.filter((f) => f.vale?.estado === estado).length;

  const guardarVale = (vale, texto) => {
    setVales((antes) => [vale, ...antes.filter((v) => v.id !== vale.id)]);
    setAbierta({ id: vale.solicitud, modo: "vale" });
    setAviso(texto);
  };

  const abrir = (id, modo) => {
    setAviso("");
    setAbierta({ id, modo });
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
          onCancelar={() => setAbierta(null)}
          onEmitido={(vale) => guardarVale(vale, `${vale.numero}: vale emitido. Recoger a más tardar el ${fechaLarga(vale.fechaLimite)}.`)}
        />
      )}
      {filaAbierta && abierta.modo === "vale" && filaAbierta.vale && (
        <ConsultaVale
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
                  const puedeEmitir = !f.vale || f.vale.estado === "VENCIDO";
                  return (
                    <tr key={f.id} className={f.id === abierta?.id ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                      <td>{f.concepto}</td>
                      <td>
                        {f.vale ? (
                          <>
                            <span className={`app-etiqueta ${TONO_VALE[f.vale.estado] ?? ""}`}>{ETIQUETA_VALE[f.vale.estado]}</span>
                            <small>
                              {f.vale.numero} ·{" "}
                              {f.vale.estado === "ENTREGADO" ? `entregada el ${fechaLarga(f.vale.entregadoEl)}` : `vence el ${fechaLarga(f.vale.fechaLimite)}`}
                            </small>
                          </>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Sin vale</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <div className="fo-acciones fo-acciones--junto">
                          {f.vale && (
                            <button type="button" className="app-boton" onClick={() => abrir(f.id, "vale")}
                              aria-label={`Consultar el vale ${f.vale.numero}`}>
                              {f.vale.estado === "VIGENTE" ? "Registrar entrega" : "Ver vale"}
                            </button>
                          )}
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
    </div>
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
function EmitirVale({ fila, onCancelar, onEmitido }) {
  const { emitirVale } = useAlmacen();
  const [datos, setDatos] = useState({ vivero: "", especies: "", cantidad: "" });
  const [carta, setCarta] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Plantaciones: tope de planta según la tabla "Apoyos por hectárea" (RO PS 7.2); null en Restauración
  const planta = plantaDisponible(fila.solicitud, fila.vales);

  const emitir = async (e) => {
    e.preventDefault();
    const nuevos = validarVale(datos);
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
          {planta.amparadas.toLocaleString("es-MX")} y quedan <strong>{planta.disponibles.toLocaleString("es-MX")}</strong>.
        </p>
      )}
      <form onSubmit={emitir} noValidate>
        <div className="fo-campos">
          <div className="app-campo">
            <label htmlFor="ep-vivero">Vivero de PROBOSQUE</label>
            <input {...campo("vivero")} />
            {errores.vivero && <small className="fo-error">{errores.vivero}</small>}
          </div>
          <div className="app-campo">
            <label htmlFor="ep-cantidad">Cantidad de plantas</label>
            <input type="number" min="1" step="1" max={planta?.disponibles} {...campo("cantidad")} />
            {errores.cantidad && <small className="fo-error">{errores.cantidad}</small>}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="ep-especies">Especies</label>
            <input {...campo("especies")} />
            {errores.especies && <small className="fo-error">{errores.especies}</small>}
          </div>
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
function ConsultaVale({ fila, onCerrar, onEntregado }) {
  const { convocatorias, entregarPlanta } = useAlmacen();
  const vale = fila.vale;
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
          El vale venció el {fechaLarga(vale.fechaLimite)} sin entrega. Emite un vale nuevo.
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
