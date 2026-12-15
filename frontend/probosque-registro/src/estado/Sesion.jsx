import { createContext, useContext, useState } from "react";
import { pedir } from "../api/cliente";
import { CLAVE_DEMO, CUENTAS_DEMO, ROLES } from "../datos/usuarios";

// Sesión del usuario: quién entró y con qué rol.
// Se guarda en sessionStorage para que cada pestaña mantenga su propia sesión
// sin cerrar ni sobreescribir las sesiones abiertas en otras pestañas.

const LLAVE_SESION = "probosque.sesion";
const LLAVE_TOKEN = "probosque.token";

const leer = (llave, porOmision) => {
  try {
    return JSON.parse(sessionStorage.getItem(llave)) ?? porOmision;
  } catch {
    return porOmision;
  }
};

const mismoCorreo = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const Contexto = createContext(null);

export function ProveedorSesion({ children }) {
  const [usuario, setUsuario] = useState(() => {
    const guardada = leer(LLAVE_SESION, null);
    // El rol "capitan" ahora se llama "coordinador": una sesión vieja sigue funcionando sin volver a entrar
    if (guardada?.rol === "capitan") {
      return { ...guardada, rol: ROLES.COORDINADOR, nombre: "Coordinador del Comité de Admisión", correo: "coordinador@probosque.test" };
    }
    return guardada;
  });

  const abrir = (cuenta, token = null) => {
    // En la sesión solo va lo que las pantallas necesitan, nunca la contraseña
    // folio: solo las cuentas de beneficiario lo traen (la solicitud ligada a su cuenta)
    const sesion = {
      correo: cuenta.correo,
      nombre: cuenta.nombre,
      rol: cuenta.rol,
      delegacion: cuenta.delegacion,
      folio: cuenta.folio,
    };
    sessionStorage.setItem(LLAVE_SESION, JSON.stringify(sesion));
    if (token) {
      sessionStorage.setItem(LLAVE_TOKEN, token);
    } else {
      sessionStorage.removeItem(LLAVE_TOKEN);
    }
    setUsuario(sesion);
    return sesion;
  };

  const acciones = {
    async crearCuentaBeneficiario({ folio, correo, clave }) {
      const respuesta = await pedir("/cuentas/beneficiarios/registrar/", {
        metodo: "POST",
        datos: { folio: folio.trim().toUpperCase(), correo: correo.trim(), clave },
      });
      return abrir(respuesta.usuario, respuesta.token);
    },

    async ingresarBeneficiario(correo, clave) {
      const respuesta = await pedir("/cuentas/beneficiarios/ingresar/", {
        metodo: "POST",
        datos: { correo: correo.trim(), clave },
      });
      return abrir(respuesta.usuario, respuesta.token);
    },

    // Devuelve el usuario o lanza un Error con el mensaje para la pantalla
    async ingresar(correo, clave) {
      const demo = CUENTAS_DEMO.find((c) => mismoCorreo(c.correo, correo));
      if (demo) {
        if (clave !== CLAVE_DEMO) throw new Error("Contraseña incorrecta.");
        return abrir(demo);
      }
      return acciones.ingresarBeneficiario(correo, clave);
    },

    salir() {
      sessionStorage.removeItem(LLAVE_SESION);
      sessionStorage.removeItem(LLAVE_TOKEN);
      setUsuario(null);
    },
  };

  return <Contexto.Provider value={{ usuario, ...acciones }}>{children}</Contexto.Provider>;
}

export const useSesion = () => useContext(Contexto);