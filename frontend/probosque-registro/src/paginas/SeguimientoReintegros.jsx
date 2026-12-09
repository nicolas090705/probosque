import { useState } from "react";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";

// HU-4.2-01 · Qué pasó con cada reintegro y cómo se sale del Listado de Personas Beneficiarias Incumplidas
// (RO Plantaciones 8.1.9, últimos párrafos). Son tres pasos, siempre en este orden:
//   1. Devolución: se registra la fecha y el comprobante del depósito.
//   2. Escrito libre: la persona pide salir del listado (solo si ya no tiene adeudo).
//   3. Acuerdo del Comité: aprueba o niega la salida. Si aprueba, se quita el bloqueo.
// Cada fila dice en qué paso va y ofrece solo la acción que sigue.
const SITUACION = {
  PENDIENTE: ["Sin devolver", "app-etiqueta--alerta"],
  DEVUELTO: ["Devuelto", ""],
  EXCLUSION_SOLICITADA: ["Salida solicitada: espera al Comité", "app-etiqueta--alerta"],
  EXCLUIDA: ["Fuera del listado", ""],
};

export default function SeguimientoReintegros({ reintegros, onCambio }) {
  const [abierto, setAbierto] = useState(null); // { id, paso }
  if (reintegros.length === 0) return null;
  const incumplidas = reintegros.filter((r) => r.bloqueo);

  return (
    <section aria-labelledby="sr-titulo">
      <h2 id="sr-titulo" className="app-subtitulo">Seguimiento y Listado de Personas Beneficiarias Incumplidas</h2>
      <p className="fo-nota">
        {incumplidas.length === 0
          ? "No hay personas en el Listado de Personas Beneficiarias Incumplidas."
          : `${incumplidas.length} persona(s) en el listado: no pueden presentar nuevas solicitudes.`}{" "}
        Para salir se registra la devolución, la persona presenta un escrito libre y el Comité lo aprueba (RO 8.1.9).
        En ningún caso puede reclamar la ministración pendiente.
      </p>
      <div className="li-tabla-caja">
        <table className="li-tabla">
          <thead>
            <tr>
              <th scope="col">Folio</th>
              <th scope="col">Persona</th>
              <th scope="col" className="li-numero">Importe</th>
              <th scope="col">Situación</th>
              <th scope="col">En el listado</th>
              <th scope="col"><span className="co-oculto">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            {reintegros.map((r) => {
              const [texto, tono] = SITUACION[r.situacion] ?? [r.situacion, ""];
              const paso = siguientePaso(r);
              return (
                <tr key={r.id}>
                  <td className="li-folio">{r.folioProyecto || r.folio}<small>Requerido el {fechaLarga(r.notificadoEl)}</small></td>
                  <td>{r.nombre}<small>{r.causaTexto}</small></td>
                  <td className="li-numero">{pesos(r.importe)}</td>
                  <td>
                    <span className={`app-etiqueta ${tono}`}>{texto}</span>
                    {r.devueltoEl && (
                      <small>
                        Devuelto el {fechaLarga(r.devueltoEl)}
                        {r.comprobanteDevolucionUrl && <> · <a href={r.comprobanteDevolucionUrl} target="_blank" rel="noreferrer">comprobante</a></>}
                      </small>
                    )}
                    {r.exclusionSolicitadaEl && (
                      <small>
                        Escrito del {fechaLarga(r.exclusionSolicitadaEl)}
                        {r.escritoExclusionUrl && <> · <a href={r.escritoExclusionUrl} target="_blank" rel="noreferrer">ver</a></>}
                      </small>
                    )}
                    {r.exclusionResueltaEl && (
                      <small>
                        El Comité {r.exclusionAprobada ? "aprobó" : "no aprobó"} la salida el {fechaLarga(r.exclusionResueltaEl)}
                        {r.acuerdoExclusionUrl && <> · <a href={r.acuerdoExclusionUrl} target="_blank" rel="noreferrer">acuerdo</a></>}
                      </small>
                    )}
                  </td>
                  <td>{r.bloqueo ? <span className="app-etiqueta app-etiqueta--alerta">Sí</span> : "No"}</td>
                  <td className="li-numero">
                    {paso && (
                      <button type="button" className="app-boton" onClick={() => setAbierto({ id: r.id, paso: paso.clave })}>
                        {paso.boton}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {abierto && (
        <FormularioPaso
          key={`${abierto.id}-${abierto.paso}`}
          reintegro={reintegros.find((r) => r.id === abierto.id)}
          paso={abierto.paso}
          onCerrar={() => setAbierto(null)}
          onHecho={(nuevo, texto) => {
            setAbierto(null);
            onCambio(nuevo, texto);
          }}
        />
      )}
    </section>
  );
}

// La única acción que sigue según la situación (null = no hay nada que hacer)
export function siguientePaso(r) {
  if (r.situacion === "PENDIENTE") return { clave: "devolucion", boton: "Registrar devolución" };
  if (r.situacion === "DEVUELTO" && r.bloqueo) return { clave: "solicitar-exclusion", boton: "Registrar escrito de salida" };
  if (r.situacion === "EXCLUSION_SOLICITADA") return { clave: "resolver-exclusion", boton: "Registrar acuerdo del Comité" };
  return null;
}

const TEXTOS = {
  devolucion: { titulo: "Registrar la devolución", archivo: "Comprobante del depósito (PDF, JPG o PNG)", accept: ".pdf,.jpg,.jpeg,.png" },
  "solicitar-exclusion": { titulo: "Escrito libre para salir del listado", archivo: "Escrito libre de la persona (PDF)", accept: ".pdf" },
  "resolver-exclusion": { titulo: "Acuerdo del Comité", archivo: "Acuerdo del Comité de Admisión y Seguimiento (PDF)", accept: ".pdf" },
};

function FormularioPaso({ reintegro, paso, onCerrar, onHecho }) {
  const { seguirReintegro } = useAlmacen();
  const [fecha, setFecha] = useState(hoyISO());
  const [aprobada, setAprobada] = useState("");
  const [archivos, setArchivos] = useState([]);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const textos = TEXTOS[paso];

  const guardar = async (e) => {
    e.preventDefault();
    if (!archivos[0]) return setError("Adjunta el documento.");
    if (paso === "resolver-exclusion" && aprobada === "") return setError("Indica si el Comité aprobó la salida.");
    const campos = {
      devolucion: { devuelto_el: fecha, comprobante: archivos[0] },
      "solicitar-exclusion": { escrito: archivos[0] },
      "resolver-exclusion": { aprobada, acuerdo: archivos[0] },
    }[paso];
    setGuardando(true);
    setError("");
    try {
      const nuevo = await seguirReintegro(reintegro.id, paso, campos);
      const folio = nuevo.folioProyecto || nuevo.folio;
      onHecho(nuevo, {
        devolucion: `${folio}: devolución de ${pesos(nuevo.importe)} registrada.`,
        "solicitar-exclusion": `${folio}: escrito registrado. Falta el acuerdo del Comité.`,
        "resolver-exclusion": nuevo.bloqueo
          ? `${folio}: el Comité no aprobó la salida; el bloqueo continúa.`
          : `${folio}: salió del Listado de Personas Beneficiarias Incumplidas.`,
      }[paso]);
    } catch (e2) {
      setError(e2.message);
      setGuardando(false);
    }
  };

  return (
    <form className="app-panel co-editor" onSubmit={guardar} noValidate aria-labelledby="sr-paso">
      <h3 id="sr-paso" className="app-subtitulo">{textos.titulo} · {reintegro.folioProyecto || reintegro.folio}</h3>
      <div className="fo-campos">
        {paso === "devolucion" && (
          <div className="app-campo">
            <label htmlFor="sr-fecha">Fecha del depósito</label>
            <input id="sr-fecha" type="date" min={reintegro.notificadoEl} max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
        )}
        {paso === "resolver-exclusion" && (
          <div className="app-campo">
            <label htmlFor="sr-aprobada">¿El Comité aprobó la salida del listado?</label>
            <select id="sr-aprobada" value={aprobada} onChange={(e) => setAprobada(e.target.value)}>
              <option value="">Elige...</option>
              <option value="true">Sí: se quita el bloqueo</option>
              <option value="false">No: el bloqueo continúa</option>
            </select>
          </div>
        )}
        <div className="app-campo fo-ancho">
          <label htmlFor="sr-archivo">{textos.archivo}</label>
          <ZonaArchivo id="sr-archivo" archivos={archivos} accept={textos.accept} onCambiar={setArchivos} />
        </div>
      </div>
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      <div className="fo-acciones">
        <button type="button" className="app-boton" onClick={onCerrar} disabled={guardando}>Cancelar</button>
        <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
          {guardando ? "Guardando..." : "Guardar"}
        </button>
      </div>
    </form>
  );
}
