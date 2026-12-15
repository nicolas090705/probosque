import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga, pesos } from "../utilidades/reglas";
import "./ReportesCumplimiento.css"; // lista .rc-lista y enlaces .rc-archivos
import "../paginas/Finanzas.css";

// Pestaña "Pagos" de Mis solicitudes (persona beneficiaria). Los pagos que registró la Dirección de Administración,
// Finanzas y de Gestión Documental (HU-4.1-03), cada uno con su comprobante y los documentos de la solicitud de
// cheque (HU-4.1-02). Abajo, las ministraciones que todavía no se pagan.
export default function MisPagos() {
  const { leerMisPagos } = useAlmacen();
  const [ministraciones, setMinistraciones] = useState(null); // null = cargando
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMisPagos()
      .then((m) => vigente && setMinistraciones(m))
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pestaña
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) return <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>;
  if (ministraciones === null) return <p className="app-aviso" role="status">Cargando tus pagos...</p>;
  if (ministraciones.length === 0) {
    return <p className="rc-vacio">El Comité todavía no programa las ministraciones de tu apoyo.</p>;
  }

  const pagadas = ministraciones.filter((m) => m.estado === "PAGADA");
  const porPagar = ministraciones.filter((m) => m.estado !== "PAGADA");
  const recibido = pagadas.reduce((suma, m) => suma + m.importe, 0);
  const total = ministraciones.reduce((suma, m) => suma + m.monto, 0);

  return (
    <section className="app-panel" aria-labelledby="mp-titulo">
      <h2 id="mp-titulo" className="app-subtitulo">Pagos de tu apoyo</h2>
      <p>
        Has recibido <strong className="fi-importe">{pesos(recibido)}</strong> de {pesos(total)} ·{" "}
        {pagadas.length} de {ministraciones.length} ministraciones pagadas.
      </p>

      {pagadas.length === 0 ? (
        <p className="rc-vacio">Todavía no se realiza ningún pago.</p>
      ) : (
        <ul className="rc-lista">
          {pagadas.map((m) => (
            <li key={m.id}>
              <div>
                <strong>Ministración {m.numero} de {m.deTotal} · {pesos(m.importe)}</strong>
                <small>Pagada el {fechaLarga(m.pagadaEl)} · {m.formaPagoTexto}</small>
                <p>
                  {m.formaPago === "CHEQUE" ? "Número de cheque" : "Clave de rastreo"}: {m.referencia}
                  {m.notificadaEl && ` · Disponible desde el ${fechaLarga(m.notificadaEl)}`}
                </p>
              </div>
              <div className="rc-archivos">
                {m.comprobanteUrl && (
                  <a href={m.comprobanteUrl} target="_blank" rel="noreferrer">Comprobante de pago</a>
                )}
                {m.soportes.map((s) => (
                  <a key={s.id} href={s.url} target="_blank" rel="noreferrer">{s.tipoTexto}</a>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      {porPagar.length > 0 && (
        <>
          <h3 className="app-subtitulo">Por pagar</h3>
          <ul className="rc-lista">
            {porPagar.map((m) => (
              <li key={m.id}>
                <div>
                  <strong>Ministración {m.numero} de {m.deTotal} · {pesos(m.monto)}</strong>
                  <small>
                    {m.estado === "EN_TRAMITE"
                      ? `En trámite en Finanzas desde el ${fechaLarga(m.turnadaEl)}`
                      : "Programada"}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
