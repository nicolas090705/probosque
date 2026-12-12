import { createContext, useContext, useState } from "react";
import { pedir } from "../api/cliente";
import { CLAVE_DEMO, CUENTAS_DEMO, ROLES } from "../datos/usuarios";

// Sesión del usuario: quién entró y con qué rol.
// Es el ÚNICO archivo que sabe cómo se valida un usuario. Hoy lo hace en el navegador
// (el backend no tiene autenticación); cuando exista /api/login/ se cambia ingresar()
// por una llamada a la API y el resto de la app no se entera.

const LLAVE_SESION = "probosque.sesion";
const leer = (llave, porOmision) => {
  try {
    return JSON.parse(localStorage.getItem(llave)) ?? porOmision;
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

  const abrir = (cuenta) => {
    // En la sesión solo va lo que las pantallas necesitan, nunca la contraseña
    // folio: solo las cuentas de beneficiario lo traen (la solicitud ligada a su cuenta)
    const sesion = {
      correo: cuenta.correo,
      nombre: cuenta.nombre,
      rol: cuenta.rol,
      delegacion: cuenta.delegacion,
      folio: cuenta.folio,
    };
    localStorage.setItem(LLAVE_SESION, JSON.stringify(sesion));
    setUsuario(sesion);
    return sesion;
  };

  const acciones = {
    async crearCuentaBeneficiario({ folio, correo, clave }) {
      const respuesta = await pedir("/cuentas/beneficiarios/registrar/", {
        metodo: "POST",
        datos: { folio: folio.trim().toUpperCase(), correo: correo.trim(), clave },
      });
      localStorage.setItem("probosque.token", respuesta.token);
      return abrir(respuesta.usuario);
    },

    async ingresarBeneficiario(correo, clave) {
      const respuesta = await pedir("/cuentas/beneficiarios/ingresar/", {
        metodo: "POST",
        datos: { correo: correo.trim(), clave },
      });
      localStorage.setItem("probosque.token", respuesta.token);
      return abrir(respuesta.usuario);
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
      localStorage.removeItem(LLAVE_SESION);
      localStorage.removeItem("probosque.token");
      setUsuario(null);
    },
  };

  return <Contexto.Provider value={{ usuario, ...acciones }}>{children}</Contexto.Provider>;
}

export const useSesion = () => useContext(Contexto);
