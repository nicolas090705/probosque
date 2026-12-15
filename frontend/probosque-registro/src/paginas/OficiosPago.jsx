import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { oficioSolicitudPagoDe } from "../utilidades/documentos";
import { nombreMinistracion } from "../utilidades/finanzas";
import { pdfComoArchivo } from "../utilidades/pdf";
import { hoyISO, pesos } from "../utilidades/reglas";
import { nombreSolicitante } from "../utilidades/resultados";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Finanzas.css";

// Oficio de solicitud de pago (Delegación Regional Forestal). Todas las RO menos Guardabosques dicen que el Área
// Responsable del Programa genera la solicitud del recurso "posterior a la recepción del oficio de solicitud de pago
// de la Delegación Regional". Aquí la Delegación lo genera en PDF, firmado electrónicamente, y queda como soporte de
// la ministración: el Área Responsable lo ve en "Solicitudes de cheque" sin que nadie lo escanee ni lo mande.
export default function OficiosPago() {
  const { usuario } = useSesion();
  const { solicitudes, convocatorias, leerMinistraciones, subirSoporteMinistracion } = useAlmacen();
  const [ministraciones, setMinistraciones] = useState(null); // null = cargando
  const [generando, setGenerando] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMinistraciones()
      .then((m) => vigente && setMinistraciones(m))
      .catch((e) => vigente && (setMinistraciones([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ministraciones === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando ministraciones...</p>;

  // La que sigue por pagar de cada expediente de esta delegación (las anteriores ya pagadas), sin Guardabosques
  const filas = ministraciones
    .filter((m) => m.estado === "PROGRAMADA")
    .filter((m) => ministraciones.every((o) => o.solicitud !== m.solicitud || o.numero >= m.numero || o.estado === "PAGADA"))
    .map((m) => {
      const solicitud = solicitudes.find((s) => s.id === m.solicitud);
      const convocatoria = convocatorias.find((c) => c.id === solicitud?.convocatoriaId);
      const oficio = m.soportes.find((s) => s.tipo === "OFICIO_DELEGACION");
      return { ...m, solicitudDatos: solicitud, convocatoria, oficio, programa: convocatoria?.programa ?? "",
        nombre: solicitud ? nombreSolicitante(solicitud) : m.folio };
    })
    .filter((m) => m.solicitudDatos && m.programa !== "guardabosques")
    .filter((m) => !usuario?.delegacion || m.solicitudDatos.delegacion === usuario.delegacion)
    .sort((a, b) => Number(Boolean(a.oficio)) - Number(Boolean(b.oficio)) || a.folioProyecto.localeCompare(b.folioProyecto));
  const pendientes = filas.filter((m) => !m.oficio).length;

  const generar = async (m) => {
    setGenerando(m.id);
    setAviso("");
    setError("");
    try {
      const documento = oficioSolicitudPagoDe({
        ministracion: m, solicitud: m.solicitudDatos, convocatoria: m.convocatoria, nombre: m.nombre,
        delegacion: m.solicitudDatos.delegacion, numeroOficio: `OP-${m.folioProyecto}-M${m.numero}`, hoy: hoyISO(),
      });
      const actualizada = await subirSoporteMinistracion(m, { tipo: "OFICIO_DELEGACION", archivo: await pdfComoArchivo(documento) });
      setMinistraciones((antes) => antes.map((x) => (x.id === actualizada.id ? actualizada : x)));
      setAviso(`${m.folioProyecto}: se emitió el oficio de la ministración ${m.numero}. El Área Responsable ya lo tiene en sus soportes.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setGenerando(null);
    }
  };

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Oficios de solicitud de pago</h1>
      <p className="app-entrada">
        Emite el oficio con el que la Delegación {usuario?.delegacion} solicita al Área Responsable del Programa el pago
        de la siguiente ministración de cada persona beneficiaria. Guardabosques no lo necesita.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filas.length === 0 ? (
        <p className="app-vacio">No hay ministraciones por solicitar en los expedientes de esta delegación.</p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Ministraciones por pagar</dt><dd>{filas.length}</dd></div>
            <div><dt>Sin oficio</dt><dd>{pendientes}</dd></div>
            <div className="li-resumen--disponible"><dt>Con oficio</dt><dd>{filas.length - pendientes}</dd></div>
          </dl>
          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Ministración</th>
                  <th scope="col" className="li-numero">Monto</th>
                  <th scope="col">Oficio</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((m) => (
                  <tr key={m.id}>
                    <td className="li-folio">{m.folioProyecto}<small>{m.folio}</small></td>
                    <td>{m.nombre}<small>{nombrePrograma(m.programa)}</small></td>
                    <td>{nombreMinistracion(m)}</td>
                    <td className="li-numero fi-importe">{pesos(m.monto)}</td>
                    <td>
                      {m.oficio ? (
                        <>
                          <span className="app-etiqueta">Emitido</span>
                          <small><a href={m.oficio.url} target="_blank" rel="noreferrer">Ver oficio</a></small>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="app-boton app-boton--primario"
                          disabled={generando !== null}
                          aria-label={`Generar el oficio de solicitud de pago de ${m.nombre}`}
                          onClick={() => generar(m)}
                        >
                          {generando === m.id ? "Generando..." : "Generar oficio"}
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
