import { useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga } from "../utilidades/reglas";

// RO 9.4.2 · El acta de la sesión la firman las personas que asistieron. La Secretaría Técnica la levanta y la firma al
// aprobar el listado; aquí el Coordinador registra la firma de las demás y cada una sale con su fecha en el PDF.
export default function FirmasActa({ convocatoriaId, sesion, puedeFirmar }) {
  const { firmarActa } = useAlmacen();
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const faltan = sesion.asistentes.filter((a) => !a.firmada_el);

  const firmar = async (claves) => {
    setGuardando(true);
    setError("");
    try {
      await firmarActa(convocatoriaId, claves);
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <details className="app-panel li-firmas">
      <summary>
        Firmas del acta: <strong>{sesion.asistentes.length - faltan.length}</strong> de {sesion.asistentes.length}
      </summary>
      <ul>
        {sesion.asistentes.map((a) => (
          <li key={a.clave}>
            <span>
              {a.nombre}{a.suplente ? " (suplente)" : ""}
              <small>{a.cargo}</small>
            </span>
            {a.firmada_el ? (
              <span className="app-etiqueta">Firmó el {fechaLarga(a.firmada_el.slice(0, 10))}</span>
            ) : puedeFirmar ? (
              <button type="button" className="app-boton" disabled={guardando}
                aria-label={`Registrar la firma de ${a.nombre}`} onClick={() => firmar([a.clave])}>
                Registrar firma
              </button>
            ) : (
              <span className="app-etiqueta app-etiqueta--alerta">Falta su firma</span>
            )}
          </li>
        ))}
      </ul>
      {puedeFirmar && faltan.length > 1 && (
        <button type="button" className="app-enlace" disabled={guardando} onClick={() => firmar(faltan.map((a) => a.clave))}>
          Registrar la firma de todas las personas que faltan ({faltan.length})
        </button>
      )}
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
    </details>
  );
}
