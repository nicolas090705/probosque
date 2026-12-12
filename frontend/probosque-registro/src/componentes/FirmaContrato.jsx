import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import "./DatosBancarios.css";

// HU-2.8-01 · La persona beneficiaria lee su contrato de adhesión y lo firma con un botón.
// Django guarda la fecha y hora y una huella SHA-256 del PDF como constancia; la Instancia Ejecutora lo ve en
// "Formalización" como firmado por la persona beneficiaria y ahí registra la fecha límite de las obligaciones.
const fechaHora = (iso) =>
  new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function FirmaContrato({ solicitudId }) {
  const { leerMiContrato, firmarMiContrato } = useAlmacen();
  const [contrato, setContrato] = useState(undefined); // undefined = cargando · null = aún no se envía
  const [firmando, setFirmando] = useState(null); // null | "TITULAR" | "SEGUNDA"

  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerMiContrato()
      .then((c) => vigente && setContrato(c))
      .catch((e) => vigente && (setContrato(null), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pestaña
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (contrato === undefined) return <p className="app-aviso" role="status">Cargando tu contrato...</p>;
  if (contrato === null) {
    return error ? (
      <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>
    ) : (
      <p className="app-aviso" role="status">
        Todavía no se te envía el contrato de adhesión. Cuando el Comité lo envíe, podrás leerlo y firmarlo aquí.
      </p>
    );
  }

  const firmar = async (como) => {
    setFirmando(como);
    setError("");
    try {
      setContrato(await firmarMiContrato(solicitudId, como));
    } catch (e) {
      setError(e.message);
    } finally {
      setFirmando(null);
    }
  };

  const pdfUrl = contrato.contratoFirmadoUrl || contrato.contratoUrl; // con las firmas que ya tiene
  const vencido = !contrato.firmadoEl && contrato.fechaLimiteFirma && hoyISO() > contrato.fechaLimiteFirma;

  return (
    <section aria-labelledby="fc-titulo">
      <h2 className="app-subtitulo" id="fc-titulo">Contrato de adhesión</h2>
      <dl className="app-datos">
        <dt>Número de contrato</dt>
        <dd>{contrato.numero || "Sin número"}</dd>
        <dt>Folio de proyecto</dt>
        <dd>{contrato.folioProyecto}</dd>
        <dt>Enviado el</dt>
        <dd>{fechaLarga(contrato.enviadoEl.slice(0, 10))}</dd>
        {contrato.firmadoComiteEl && (
          <>
            <dt>Firma del Comité</dt>
            <dd>Firmado electrónicamente el {fechaHora(contrato.firmadoComiteEl)}.</dd>
          </>
        )}
        {contrato.fechaLimiteFirma && (
          <>
            <dt>Plazo para firmar</dt>
            <dd>{fechaLarga(contrato.fechaLimiteFirma)} (10 días hábiles después de la aprobación del Comité)</dd>
          </>
        )}
      </dl>

      {pdfUrl ? (
        <>
          <object data={pdfUrl} type="application/pdf" className="fc-pdf" aria-label="Contrato de adhesión">
            <p>Tu navegador no muestra el PDF aquí.</p>
          </object>
          <p>
            <a href={pdfUrl} target="_blank" rel="noreferrer">
              {contrato.contratoFirmadoUrl ? "Abrir el contrato firmado en otra pestaña (PDF)" : "Abrir el contrato en otra pestaña (PDF)"}
            </a>
          </p>
        </>
      ) : (
        <p className="db-nota">Tu contrato te llegó por correo electrónico como archivo PDF. Léelo antes de firmar.</p>
      )}

      {vencido && (
        <p className="app-aviso app-aviso--alerta" role="alert">
          Ya pasó el plazo para firmar. Puedes firmar, pero la Instancia Ejecutora pedirá la causa justificada del
          retraso; sin ella procede la baja del programa (RO 8.1.9.2 e).
        </p>
      )}
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

      <BloqueFirma
        id="fc-titular"
        titulo="Persona beneficiaria"
        firmadoEl={contrato.firmadoEl}
        huella={contrato.huella}
        textoBoton="Firmar contrato"
        textoFirmado="Firmaste tu contrato"
        firmando={firmando}
        como="TITULAR"
        onFirmar={firmar}
      />
      {/* RO, requisitos: si designó segunda persona beneficiaria, también firma (desde esta misma cuenta) */}
      {contrato.segundaPersona && (
        <BloqueFirma
          id="fc-segunda"
          titulo={`Segunda persona beneficiaria · ${contrato.segundaPersona}`}
          firmadoEl={contrato.firmadoSegundaEl}
          huella={contrato.huellaSegunda}
          textoBoton="Firmar como segunda persona beneficiaria"
          textoFirmado="La segunda persona beneficiaria firmó"
          firmando={firmando}
          como="SEGUNDA"
          onFirmar={firmar}
        />
      )}
    </section>
  );
}

// Una firma: su casilla de "Leí y acepto" y su botón; ya firmada, la fecha y la constancia (huella)
function BloqueFirma({ id, titulo, firmadoEl, huella, textoBoton, textoFirmado, firmando, como, onFirmar }) {
  const [acepto, setAcepto] = useState(false);
  return (
    <div className="fc-firma" role="group" aria-labelledby={id}>
      <h3 className="fc-quien" id={id}>{titulo}</h3>
      {firmadoEl ? (
        <p className="app-aviso" role="status">
          {textoFirmado} el {fechaHora(firmadoEl)}. La Instancia Ejecutora ya lo ve como firmado.
          <br />
          <small>Constancia de firma (huella SHA-256): <code>{huella}</code></small>
        </p>
      ) : (
        <>
          <label className="fc-acepto">
            <input type="checkbox" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
            Leí el contrato de adhesión y acepto sus términos y las obligaciones de las Reglas de Operación.
          </label>
          <button
            type="button"
            className="app-boton app-boton--primario"
            disabled={!acepto || firmando !== null}
            onClick={() => onFirmar(como)}
          >
            {firmando === como ? "Firmando..." : textoBoton}
          </button>
        </>
      )}
    </div>
  );
}
