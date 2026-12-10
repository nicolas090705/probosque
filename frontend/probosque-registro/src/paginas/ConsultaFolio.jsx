import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAlmacen } from "../estado/Almacen";
import { DetalleSolicitud } from "./Estatus";
import "./ConsultaFolio.css";

// "Mi estatus" sin cuenta: la persona solicitante abre su solicitud con el folio de su acuse y el correo con
// que se registró. Así puede subsanar los faltantes que pidió la delegación (RO: 5 días hábiles) aunque
// todavía no sea beneficiaria (las cuentas solo existen para beneficiarios).
//
// La última consulta se guarda en sessionStorage (se borra al cerrar la pestaña) para que "Volver" desde
// el acuse no obligue a escribir todo otra vez.
const LLAVE = "probosque.consulta";

function leerConsulta() {
  try {
    return JSON.parse(sessionStorage.getItem(LLAVE));
  } catch {
    return null;
  }
}

export default function ConsultaFolio() {
  const { consultarSolicitud, reenviarDocumentacion } = useAlmacen();
  const [parametros] = useSearchParams();
  const [guardada] = useState(leerConsulta); // se lee una sola vez, al abrir la pantalla
  const folioDeLaDireccion = (parametros.get("folio") ?? "").toUpperCase();

  const [folio, setFolio] = useState(folioDeLaDireccion || guardada?.folio || "");
  const [correo, setCorreo] = useState(guardada?.correo ?? "");
  const [solicitud, setSolicitud] = useState(null);
  const [correoConsultado, setCorreoConsultado] = useState(""); // con el que se abrió la solicitud
  const [error, setError] = useState("");
  const [buscando, setBuscando] = useState(false);

  const buscar = async (f, c) => {
    setBuscando(true);
    setError("");
    try {
      const encontrada = await consultarSolicitud(f, c);
      sessionStorage.setItem(LLAVE, JSON.stringify({ folio: encontrada.folio, correo: c.trim() }));
      setCorreoConsultado(c.trim());
      setSolicitud(encontrada);
    } catch (e) {
      sessionStorage.removeItem(LLAVE);
      setSolicitud(null);
      setError(e.message);
    } finally {
      setBuscando(false);
    }
  };

  // Al volver del acuse se reabre la consulta de esta pestaña (si la dirección no pide otro folio)
  useEffect(() => {
    if (guardada && (!folioDeLaDireccion || folioDeLaDireccion === guardada.folio)) {
      buscar(guardada.folio, guardada.correo);
    }
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cerrar = () => {
    sessionStorage.removeItem(LLAVE); // en una computadora compartida no queda abierta
    setSolicitud(null);
    setCorreo("");
  };

  // El reenvío lleva el mismo correo con que se abrió la solicitud; Django lo vuelve a revisar
  const reenviar = async (id, archivos) => {
    setSolicitud(await reenviarDocumentacion(id, archivos, correoConsultado, solicitud));
  };

  return (
    <div className="app-pagina app-pagina--angosta">
      <h1 className="app-titulo">Consultar mi solicitud</h1>

      {!solicitud && (
        <>
          <p className="app-entrada">
            Escribe el folio de tu acuse y el correo con que te registraste. Verás en qué paso va tu trámite y, si
            la delegación te pidió corregir documentos, podrás subirlos aquí. No necesitas crear una cuenta.
          </p>

          <form
            className="app-panel consulta-formulario"
            onSubmit={(e) => {
              e.preventDefault();
              buscar(folio, correo);
            }}
          >
            <div className="app-campo">
              <label htmlFor="consulta-folio">Folio de la solicitud</label>
              <input
                id="consulta-folio"
                value={folio}
                onChange={(e) => setFolio(e.target.value.toUpperCase())}
                placeholder="MFS-2026-0014"
                required
                autoComplete="off"
              />
            </div>
            <div className="app-campo">
              <label htmlFor="consulta-correo">Correo electrónico</label>
              <input
                id="consulta-correo"
                type="email"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <button type="submit" className="app-boton app-boton--primario" disabled={buscando}>
              {buscando ? "Buscando..." : "Consultar"}
            </button>
          </form>

          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

          <p className="consulta-cuenta">
            ¿El Comité ya aprobó tu solicitud y creaste tu cuenta? <Link className="app-enlace" to="/ingresar">Inicia sesión</Link>
          </p>
        </>
      )}

      {solicitud && (
        <>
          <p className="consulta-barra">
            <span>Consultando con el correo {correoConsultado}</span>
            <button type="button" className="app-enlace" onClick={cerrar}>Consultar otro folio</button>
          </p>
          <DetalleSolicitud solicitud={solicitud} onReenviar={reenviar} />
        </>
      )}
    </div>
  );
}
