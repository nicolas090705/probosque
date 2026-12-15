import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { CLAVE_DEMO, CUENTAS_DEMO, INICIO_DE_ROL, NOMBRE_ROL } from "../datos/usuarios";
import { useSesion } from "../estado/Sesion";
import "./Ingreso.css";

// Inicio de sesión para beneficiarios y personal de PROBOSQUE.
export default function Ingreso() {
  const { usuario, ingresar } = useSesion();
  const navegar = useNavigate();
  const [parametros] = useSearchParams();
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);

  const volver = parametros.get("volver");
  const rutaSegura =
    volver && volver.startsWith("/") && !volver.startsWith("//") && volver !== "/ingresar" ? volver : null;
  const destino = (u) => rutaSegura ?? INICIO_DE_ROL[u.rol];

  // Con sesión abierta no tiene sentido ver el formulario
  if (usuario) return <Navigate to={destino(usuario)} replace />;

  const intentar = async (accion) => {
    setEnviando(true);
    setError("");
    try {
      navegar(destino(await accion()), { replace: true });
    } catch (e) {
      setError(e.message);
      setEnviando(false);
    }
  };

  const enviar = (e) => {
    e.preventDefault();
    intentar(() => ingresar(correo, clave));
  };

  return (
    <div className="app-pagina ingreso">
      <section className="app-panel ingreso-formulario">
        <h1 className="app-titulo">Iniciar sesión</h1>
        <p className="app-entrada">
          Beneficiarios con cuenta pueden consultar su solicitud. El personal puede acceder a su bandeja de trabajo.
        </p>

        <form onSubmit={enviar}>
          <div className="app-campo">
            <label htmlFor="ingreso-correo">Correo electrónico</label>
            <input
              id="ingreso-correo"
              type="email"
              value={correo}
              onChange={(e) => setCorreo(e.target.value)}
              required
              autoComplete="username"
            />
          </div>
          <div className="app-campo">
            <label htmlFor="ingreso-clave">Contraseña</label>
            <input
              id="ingreso-clave"
              type="password"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>

          {error && <p className="ingreso-error" role="alert">{error}</p>}

          <button type="submit" className="app-boton app-boton--primario" disabled={enviando}>
            {enviando ? "Entrando..." : "Entrar"}
          </button>
        </form>
        <p className="ingreso-cambio">
          ¿El Comité aprobó tu solicitud? <Link className="app-enlace" to="/registrar-beneficiario">Crea tu cuenta de beneficiario</Link>
        </p>
        <p className="ingreso-cambio">
          ¿Aún no te aprueban o te pidieron corregir documentos?{" "}
          <Link className="app-enlace" to="/estatus">Consulta tu solicitud con tu folio</Link>
        </p>
      </section>

      <aside className="ingreso-demo" aria-labelledby="ingreso-demo-titulo">
        <h2 id="ingreso-demo-titulo">Cuentas de demostración</h2>
        <p>
          Personal de PROBOSQUE. Todas usan la contraseña <code>{CLAVE_DEMO}</code>. Cada cuenta abre solo las
          pantallas de su rol.
        </p>
        <ul>
          {CUENTAS_DEMO.map((cuenta) => (
            <li key={cuenta.correo}>
              <div>
                <strong>{cuenta.delegacion ? `Delegación ${cuenta.delegacion}` : NOMBRE_ROL[cuenta.rol]}</strong>
                <span>{cuenta.correo}</span>
              </div>
              <button
                type="button"
                className="app-boton ingreso-demo-boton"
                disabled={enviando}
                onClick={() => intentar(() => ingresar(cuenta.correo, CLAVE_DEMO))}
              >
                Entrar
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}