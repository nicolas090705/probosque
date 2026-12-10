import { useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { hoyISO } from "../utilidades/reglas";
import { avisoPtrfi, documentoPtrfi } from "../utilidades/restauracion";
import ZonaArchivo from "./ZonaArchivo";
import "./DatosBancarios.css"; // mismo panel

// RO RHF 8.1.1.2 (último párrafo): en Restauración Forestal Integral, si la superficie asignada es distinta a la
// solicitada, la persona beneficiaria ajusta su PTRFI y lo entrega en 10 días hábiles. Con él, la Unidad Jurídica
// elabora el contrato de adhesión (HU-2.7-01). Aparece en "Mis solicitudes" solo cuando aplica.
export default function PtrfiActualizado({ solicitud }) {
  const { entregarPtrfiActualizado } = useAlmacen();
  const [archivo, setArchivo] = useState([]);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const ptrfi = solicitud.ptrfiActualizado;
  const entregado = documentoPtrfi(solicitud);

  const enviar = async (e) => {
    e.preventDefault();
    setAviso("");
    if (!archivo[0]) return setError("Adjunta tu PTRFI actualizado (PDF).");
    if (!archivo[0].name.toLowerCase().endsWith(".pdf")) return setError("El PTRFI actualizado debe ser un PDF.");
    setEnviando(true);
    setError("");
    try {
      await entregarPtrfiActualizado(solicitud.id, archivo[0]);
      setArchivo([]);
      setAviso("Recibimos tu PTRFI actualizado. La Unidad Jurídica elaborará tu contrato con la superficie asignada.");
    } catch (e2) {
      setError(e2.message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <section className="app-panel db" aria-labelledby="ptrfi-titulo">
      <h2 id="ptrfi-titulo" className="app-subtitulo">PTRFI actualizado</h2>
      <p className={`app-aviso ${ptrfi.entregado ? "" : "app-aviso--alerta"}`}>{avisoPtrfi(ptrfi, hoyISO())}</p>
      {entregado && (
        <p className="db-nota">
          Entregaste <a href={entregado.url} target="_blank" rel="noreferrer">{entregado.nombre}</a>. Si necesitas
          corregirlo, súbelo otra vez: cuenta el último.
        </p>
      )}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}
      <form onSubmit={enviar} noValidate>
        <ZonaArchivo id="ptrfi-archivo" archivos={archivo} accept=".pdf" invalida={Boolean(error)}
          texto="Arrastra aquí tu PTRFI ajustado a la superficie asignada (PDF)" onCambiar={setArchivo} />
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <button type="submit" className="app-boton app-boton--primario" disabled={enviando}>
          {enviando ? "Enviando..." : "Entregar PTRFI actualizado"}
        </button>
      </form>
    </section>
  );
}
