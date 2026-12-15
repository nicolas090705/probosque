import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { nombreSolicitante } from "../utilidades/resultados";
import { nombreMinistracion } from "../utilidades/finanzas";
import { fechaLarga, pesos } from "../utilidades/reglas";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";

// HU-4.1-04 · Notificación de pago disponible (Ventanilla de la Delegación Regional Forestal).
// Lista los pagos que Finanzas ya registró para los expedientes de su delegación y avisa por correo a la persona
// beneficiaria: si fue cheque, que pase a recogerlo; si fue depósito, a qué cuenta llegó.
export default function PagosDisponibles() {
  const { usuario } = useSesion();
  const { solicitudes, convocatorias, leerMinistraciones, notificarPago } = useAlmacen();
  const [pagos, setPagos] = useState(null); // null = cargando
  const [enviando, setEnviando] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMinistraciones("?estado=PAGADA")
      .then((m) => vigente && setPagos(m))
      .catch((e) => vigente && (setPagos([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (pagos === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando pagos...</p>;

  // Solo los expedientes de esta delegación; primero los que faltan por avisar
  const filas = pagos
    .map((m) => {
      const solicitud = solicitudes.find((s) => s.id === m.solicitud);
      const convocatoria = convocatorias.find((c) => c.id === solicitud?.convocatoriaId);
      return { ...m, solicitudDatos: solicitud, nombre: solicitud ? nombreSolicitante(solicitud) : m.folio, programa: convocatoria?.programa ?? "" };
    })
    .filter((m) => !usuario?.delegacion || m.solicitudDatos?.delegacion === usuario.delegacion)
    .sort((a, b) => Number(Boolean(a.notificadaEl)) - Number(Boolean(b.notificadaEl)) || String(a.pagadaEl).localeCompare(String(b.pagadaEl)));
  const pendientes = filas.filter((m) => !m.notificadaEl).length;

  const notificar = async (m) => {
    setEnviando(m.id);
    setAviso("");
    setError("");
    try {
      const notificada = await notificarPago(m);
      setPagos((antes) => antes.map((p) => (p.id === notificada.id ? notificada : p)));
      setAviso(`Se avisó por correo a ${m.nombre} que su pago (${pesos(m.importe)}) está disponible.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setEnviando(null);
    }
  };

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Pagos disponibles</h1>
      <p className="app-entrada">
        Consulta los pagos registrados por Finanzas para los expedientes de la Delegación {usuario?.delegacion} y avisa a
        cada persona beneficiaria que su apoyo está disponible.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filas.length === 0 ? (
        <p className="app-vacio">Todavía no hay pagos registrados para los expedientes de esta delegación.</p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Pagos</dt><dd>{filas.length}</dd></div>
            <div><dt>Por avisar</dt><dd>{pendientes}</dd></div>
            <div className="li-resumen--disponible"><dt>Avisados</dt><dd>{filas.length - pendientes}</dd></div>
          </dl>

          {pendientes > 1 && (
            <div className="fo-acciones">
              {/* Lo más simple: un botón avisa a todos los que faltan, uno por uno */}
              <button type="button" className="app-boton app-boton--primario" disabled={enviando !== null}
                onClick={async () => { for (const m of filas.filter((f) => !f.notificadaEl)) await notificar(m); }}>
                Avisar a todos ({pendientes})
              </button>
            </div>
          )}
          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Ministración</th>
                  <th scope="col" className="li-numero">Importe</th>
                  <th scope="col">Pago</th>
                  <th scope="col">Aviso</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((m) => (
                  <tr key={m.id}>
                    <td className="li-folio">{m.folioProyecto}<small>{m.folio}</small></td>
                    <td>{m.nombre}<small>{nombrePrograma(m.programa)}</small></td>
                    <td>{nombreMinistracion(m)}</td>
                    <td className="li-numero fi-importe">{pesos(m.importe)}</td>
                    <td>
                      {m.formaPagoTexto}
                      <small>{fechaLarga(m.pagadaEl)} · {m.formaPago === "CHEQUE" ? "Cheque" : "Rastreo"} {m.referencia}</small>
                      {m.comprobanteUrl && (
                        <small><a href={m.comprobanteUrl} target="_blank" rel="noreferrer">Comprobante de la transferencia</a></small>
                      )}
                      <small>
                        {m.recibida ? `La persona lo recibió el ${fechaLarga(m.recibidaEl)}`
                            : m.recibida === false ? `No lo ha recibido: ${m.notaRecepcion}` : "Falta que la persona confirme si lo recibió"}
                      </small>
                    </td>
                    <td>
                      {m.notificadaEl ? (
                        <>
                          <span className="app-etiqueta">Avisado</span>
                          <small>{fechaLarga(m.notificadaEl)}</small>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="app-boton app-boton--primario"
                          disabled={enviando !== null}
                          aria-label={`Avisar a ${m.nombre} que su pago está disponible`}
                          onClick={() => notificar(m)}
                        >
                          {enviando === m.id ? "Enviando..." : "Notificar"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
