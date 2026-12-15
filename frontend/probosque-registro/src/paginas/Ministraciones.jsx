import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { ETIQUETA_MINISTRACION, TONO_MINISTRACION, nombreMinistracion, porSolicitud } from "../utilidades/finanzas";
import { fechaLarga, pesos } from "../utilidades/reglas";
import "./Listados.css"; // misma tabla y resumen que los listados del Comité
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";
import "../componentes/ReportesCumplimiento.css"; // lista .rc-lista

// HU-4.1-01 · Gestión de ministraciones (Secretaría Técnica del Comité).
// Lista los expedientes con contrato formalizado y asigna a cada uno el esquema de ministraciones que permiten
// las Reglas de Operación de su programa (Django calcula los montos). Mientras ninguna ministración tenga
// soportes ni esté en trámite, el esquema se puede cambiar.
export default function Ministraciones() {
  const { solicitudes, convocatorias, cargando, leerFormalizaciones, leerMinistraciones } = useAlmacen();
  const [formalizaciones, setFormalizaciones] = useState(null); // null = cargando
  const [ministraciones, setMinistraciones] = useState([]);
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    Promise.all([leerFormalizaciones(), leerMinistraciones()])
      .then(([f, m]) => vigente && (setFormalizaciones(f), setMinistraciones(m)))
      .catch((e) => vigente && (setFormalizaciones({}), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || formalizaciones === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes...</p>;
  }

  const grupos = porSolicitud(ministraciones);
  const filas = beneficiariosDe(convocatorias, solicitudes)
    .filter((f) => formalizaciones[f.id])
    .map((f) => ({ ...f, ministraciones: grupos[f.id] ?? [] }));
  const filaAbierta = filas.find((f) => f.id === abierta);
  const sinEsquema = filas.filter((f) => f.ministraciones.length === 0).length;

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Ministraciones</h1>
      <p className="app-entrada">
        Consulta los expedientes con contrato formalizado y asigna el esquema de ministraciones de cada persona
        beneficiaria, según las Reglas de Operación de su programa.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <AsignarEsquema
          fila={filaAbierta}
          onCerrar={() => setAbierta(null)}
          onAsignado={(nuevas) => {
            setMinistraciones((antes) => [...antes.filter((m) => m.solicitud !== filaAbierta.id), ...nuevas]);
            setAviso(`${filaAbierta.folioProyecto}: quedó aprobado el esquema "${nuevas[0].esquema}".`);
            setAbierta(null);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay contratos formalizados. Las ministraciones se asignan después de la firma del contrato de
          adhesión.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Expedientes</dt><dd>{filas.length}</dd></div>
            <div><dt>Sin esquema</dt><dd>{sinEsquema}</dd></div>
            <div className="li-resumen--disponible">
              <dt>Ministraciones pagadas</dt><dd>{ministraciones.filter((m) => m.estado === "PAGADA").length}</dd>
            </div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col" className="li-numero">Monto aprobado</th>
                  <th scope="col">Esquema</th>
                  <th scope="col">Avance</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const pagadas = f.ministraciones.filter((m) => m.estado === "PAGADA").length;
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio}</small></td>
                      <td className="li-numero fi-importe">{pesos(Number(f.monto))}</td>
                      <td>
                        {f.ministraciones.length ? (
                          f.ministraciones[0].esquema
                        ) : (
                          <span className="app-etiqueta app-etiqueta--alerta">Sin asignar</span>
                        )}
                      </td>
                      <td>{f.ministraciones.length ? `${pagadas} de ${f.ministraciones.length} pagadas` : "—"}</td>
                      <td className="li-numero">
                        <button
                          type="button"
                          className="app-boton"
                          aria-label={`${f.ministraciones.length ? "Ver" : "Revisar"} las ministraciones de ${f.folioProyecto}`}
                          onClick={() => {
                            setAviso("");
                            setAbierta(f.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {f.ministraciones.length ? "Ver" : "Revisar esquema"}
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

// Panel de un expediente: sus ministraciones actuales y los esquemas que permiten las RO
function AsignarEsquema({ fila, onCerrar, onAsignado }) {
  const { esquemasDe, asignarEsquema } = useAlmacen();
  const [esquemas, setEsquemas] = useState(null); // null = cargando
  const [elegido, setElegido] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    setEsquemas(null);
    setElegido("");
    esquemasDe(fila.id)
      .then((lista) => vigente && (setEsquemas(lista), lista.length === 1 && setElegido(lista[0].clave)))
      .catch((e) => vigente && (setEsquemas([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la fila
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id]);

  // Igual que Django: con soportes o en trámite ya no se cambia el esquema
  const avanzado = fila.ministraciones.some((m) => m.estado !== "PROGRAMADA" || m.soportes.length > 0);

  // Si las RO solo permiten un esquema no hay nada que elegir: el Comité lo aprueba
  const unico = esquemas?.length === 1;

  const asignar = async () => {
    if (!elegido) {
      setError("Elige un esquema.");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      onAsignado(await asignarEsquema(fila.id, elegido));
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className="app-panel co-editor" aria-labelledby="mi-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="mi-titulo">Ministraciones</h2>
          <p className="co-folio">
            {fila.folioProyecto} · {fila.nombre} · {nombrePrograma(fila.programa)} · {pesos(Number(fila.monto))}
          </p>
        </div>
        <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
      </header>

      {fila.ministraciones.length > 0 && (
        <div>
          <h3 className="app-subtitulo">Esquema asignado: {fila.ministraciones[0].esquema}</h3>
          <ul className="rc-lista">
            {fila.ministraciones.map((m) => (
              <li key={m.id}>
                <div>
                  <strong>{nombreMinistracion(m)}</strong>
                  <small>{m.pagadaEl ? `Pagada el ${fechaLarga(m.pagadaEl)}` : `Asignada el ${fechaLarga(m.asignadaEl)}`}</small>
                </div>
                <div>
                  <span className="fi-importe">{pesos(m.monto)}</span>{" "}
                  <span className={`app-etiqueta ${TONO_MINISTRACION[m.estado] ?? ""}`}>{ETIQUETA_MINISTRACION[m.estado]}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {avanzado ? (
        <p className="app-aviso" role="status">
          Ya hay ministraciones con soportes o en trámite de pago: el esquema ya no se cambia.
        </p>
      ) : unico && fila.ministraciones.length > 0 ? null : esquemas === null ? (
        <p className="app-aviso" role="status">Cargando esquemas...</p>
      ) : (
        <>
          <fieldset className="fi-esquemas">
            <legend>{unico ? "Esquema que marcan las Reglas de Operación" : fila.ministraciones.length ? "Cambiar el esquema" : "Esquemas que permiten las Reglas de Operación"}</legend>
            {esquemas.map((e) => (
              <label key={e.clave} className="fi-opcion">
                {!unico && (
                  <input type="radio" name="mi-esquema" value={e.clave} checked={elegido === e.clave} onChange={() => setElegido(e.clave)} />
                )}
                <span>
                  {e.nombre}
                  <small>{e.montos.map((monto, i) => `${i + 1}.ª ${pesos(monto)}`).join(" · ")}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fo-acciones">
            <button type="button" className="app-boton app-boton--primario" disabled={guardando} onClick={asignar}>
              {guardando ? "Guardando..." : unico ? "Aprobar esquema" : "Asignar esquema"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
