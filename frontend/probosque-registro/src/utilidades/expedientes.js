// Pantalla "Expedientes": qué expedientes ve cada rol y el buscador.
// Funciones puras (sin React) para probarlas con vitest, como un helper de Express que se prueba sin servidor.
import { ROLES } from "../datos/usuarios";
import { nombreSolicitante } from "./resultados";

// La Delegación Regional (ventanilla y visitas de campo) solo atiende su delegación (RO RHF 10.1 c); los demás roles ven todo.
const POR_DELEGACION = [ROLES.DELEGACION];

const sinAcentos = (texto) =>
  String(texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// filtros: { texto, programa, estado }. Regresa las solicitudes de la más reciente a la más antigua.
export function expedientesVisibles(solicitudes, usuario, { texto = "", programa = "", estado = "" } = {}) {
  const buscado = sinAcentos(texto.trim());
  return solicitudes
    .filter((s) => !POR_DELEGACION.includes(usuario?.rol) || s.delegacion === usuario.delegacion)
    .filter((s) => !programa || s.programa === programa)
    .filter((s) => !estado || s.estado === estado)
    .filter((s) => !buscado || [s.folio, s.folioProyecto, nombreSolicitante(s), s.municipio, s.correo]
      .some((campo) => sinAcentos(campo).includes(buscado)))
    .sort((a, b) => String(b.registradaEl ?? "").localeCompare(String(a.registradaEl ?? "")) || b.id - a.id);
}
