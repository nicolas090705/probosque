import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { fechaLarga } from "../utilidades/reglas";
import "../vistas/PanelSolicitudes.css"; // .ps-pdf, la misma vista previa que Recepción
import "./DocumentosExpediente.css";

// HU-5.1-01 · Todos los documentos asociados a una persona beneficiaria, agrupados por etapa del trámite:
// solicitud, contrato, datos bancarios, seguimiento, finanzas, sanciones y cierre.
// Cada uno se abre en otra pestaña; los PDF e imágenes también se ven aquí mismo con "Ver aquí".
//   solicitud: { id, programa, folio }
export default function DocumentosExpediente({ solicitud }) {
  const { documentosDeExpediente } = useAlmacen();
  const [documentos, setDocumentos] = useState(null); // null = cargando
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(null); // url del documento en vista previa

  useEffect(() => {
    let vigente = true;
    setDocumentos(null);
    documentosDeExpediente(solicitud)
      .then((d) => vigente && setDocumentos(d))
      .catch((e) => vigente && (setDocumentos([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo cuando cambia la persona
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solicitud.id]);

  if (documentos === null) return <p className="fo-nota" role="status">Cargando documentos...</p>;
  if (error) return <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>;
  if (documentos.length === 0) return <p className="fo-nota">Esta persona todavía no tiene documentos.</p>;

  // Agrupar por etapa conservando el orden en que vienen de Django (el del trámite)
  const etapas = [...new Set(documentos.map((d) => d.etapa))];

  return (
    <div className="de-documentos">
      <p className="fo-nota">{documentos.length} documento(s) en el expediente.</p>
      {etapas.map((etapa) => {
        const deEtapa = documentos.filter((d) => d.etapa === etapa);
        return (
          <section key={etapa} className="de-etapa" aria-label={etapa}>
            <h4 className="de-etapa-titulo">{etapa} <span>{deEtapa.length}</span></h4>
            <ul className="de-lista">
              {deEtapa.map((d) => {
                const visible = ["pdf", "jpg", "jpeg", "png"].includes(d.extension);
                return (
                  <li key={d.url}>
                    <div className="de-fila">
                      <div>
                        <strong>{d.documento}</strong>
                        <small>
                          <a href={d.url} target="_blank" rel="noreferrer">{d.nombre}</a>
                          {d.fecha && ` · ${fechaLarga(d.fecha)}`}
                        </small>
                      </div>
                      {visible && (
                        <button
                          type="button"
                          className="app-boton"
                          aria-expanded={abierto === d.url}
                          onClick={() => setAbierto((actual) => (actual === d.url ? null : d.url))}
                        >
                          {abierto === d.url ? "Ocultar" : "Ver aquí"}
                        </button>
                      )}
                    </div>
                    {abierto === d.url &&
                      (d.extension === "pdf" ? (
                        <object data={d.url} type="application/pdf" className="ps-pdf" aria-label={d.documento}>
                          <p>Tu navegador no muestra el PDF aquí: ábrelo con el enlace.</p>
                        </object>
                      ) : (
                        <img src={d.url} alt={d.documento} className="de-imagen" />
                      ))}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
