import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe, documentoContrato } from "../utilidades/contratos";
import { fechaHora, obligacionesDe } from "../utilidades/documentos";
import { descargarPdf, pdfComoArchivo } from "../utilidades/pdf";
import { hoyISO } from "../utilidades/reglas";
import "./FirmaContrato.css";

// HU-2.8-01 · La persona beneficiaria firma su contrato de adhesión desde "Mis solicitudes".
// Firma electrónica simple: lee el contrato, marca "Acepto" y presiona "Firmar". Django guarda el PDF que
// firmó y calcula una huella SHA-256 (el "código hash") que identifica la firma.
// Estados: PENDIENTE (el Comité no lo envía) → EN_FIRMA → FIRMADO → FORMALIZADO (la Instancia Ejecutora
// asigna la fecha límite de las obligaciones).
const ESTADOS_FIRMA = {
  PENDIENTE: ["Pendiente de envío", "app-etiqueta--cerrada"],
  EN_FIRMA: ["En firma", "app-etiqueta--alerta"],
  FIRMADO: ["Firmado", ""],
  FORMALIZADO: ["Formalizado", ""],
};

export default function FirmaContrato({ solicitud }) {
  const { solicitudes, convocatorias, contratos, leerFirmaContrato, firmarContrato } = useAlmacen();
  const [datos, setDatos] = useState(null); // { estado, firma }
  const [acepto, setAcepto] = useState(false);
  const [firmando, setFirmando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerFirmaContrato()
      .then((d) => vigente && setDatos(d))
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fila = beneficiariosDe(convocatorias, solicitudes).find((f) => f.id === solicitud.id);
  if (!datos || !fila) return error ? <p className="app-aviso app-aviso--alerta">{error}</p> : null;

  const documento = (firma = null) => documentoContrato(fila, { convocatorias, contratos, hoy: hoyISO(), firma });
  const [texto, tono] = ESTADOS_FIRMA[datos.estado];

  const firmar = async () => {
    setFirmando(true);
    setError("");
    try {
      // Se firma exactamente el mismo contrato que llegó por correo
      setDatos(await firmarContrato(solicitud.id, await pdfComoArchivo(documento())));
    } catch (e) {
      setError(e.message);
    } finally {
      setFirmando(false);
    }
  };

  return (
    <section className={`app-panel fc ${datos.estado === "EN_FIRMA" ? "fc--pendiente" : ""}`} aria-labelledby="fc-titulo">
      <header className="fc-encabezado">
        <h2 id="fc-titulo" className="app-subtitulo">Contrato de adhesión</h2>
        <span className={`app-etiqueta ${tono}`}>{texto}</span>
      </header>

      {datos.estado === "PENDIENTE" && (
        <p className="fc-nota">El Comité todavía no te envía el contrato. Cuando lo haga, aquí podrás leerlo y firmarlo.</p>
      )}

      {datos.estado === "EN_FIRMA" && (
        <>
          <p className="fc-nota">
            Lee tu contrato. Al firmarlo te comprometes a cumplir estas obligaciones de tu programa:
          </p>
          <ol className="fc-obligaciones">
            {obligacionesDe(fila.programa).map((o) => <li key={o}>{o}</li>)}
          </ol>
          <button type="button" className="app-boton" onClick={() => descargarPdf(documento())}>
            Leer el contrato completo (PDF)
          </button>
          <label className="fc-acepto">
            <input type="checkbox" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
            <span>He leído el contrato de adhesión y acepto sus términos y obligaciones.</span>
          </label>
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="fc-acciones">
            <button type="button" className="app-boton app-boton--primario" disabled={!acepto || firmando} onClick={firmar}>
              {firmando ? "Firmando..." : "Firmar contrato"}
            </button>
          </div>
        </>
      )}

      {datos.firma && (
        <>
          <dl className="app-datos">
            <dt>Firmado</dt>
            <dd>{fechaHora(datos.firma.firmadoEn)}</dd>
            <dt>Huella de la firma</dt>
            <dd className="fc-huella">{datos.firma.huella}</dd>
          </dl>
          <div className="fc-acciones">
            <a className="app-boton" href={datos.firma.contratoUrl} target="_blank" rel="noreferrer">PDF que firmaste</a>
            <button type="button" className="app-boton" onClick={() => descargarPdf(documento(datos.firma))}>
              Contrato con constancia de firma
            </button>
          </div>
          {datos.estado === "FIRMADO" && (
            <p className="fc-nota">La Instancia Ejecutora registrará la formalización y la fecha límite de tus obligaciones.</p>
          )}
        </>
      )}
    </section>
  );
}
