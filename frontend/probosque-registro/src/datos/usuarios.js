import { DELEGACIONES } from "./catalogos";

// Roles del sistema y qué pantallas ve cada uno.
// La barra de navegación y las rutas protegidas salen de aquí: para dar o quitar
// una pantalla a un rol solo se cambia esta tabla.

export const ROLES = {
  SOLICITANTE: "solicitante",
  DIRECCION: "direccion",
  DELEGACION: "delegacion",
  TECNICO: "tecnico",
  JURIDICO: "juridico",
  COMITE: "comite", // Instancia Ejecutora / Comité: listados, contratos, ministraciones y cierre
  // Coordinador del Comité: lo mismo que el Comité y además aprueba o reabre el listado definitivo.
  // En las RO RHF (9.4.1) es la Presidencia del Comité.
  COORDINADOR: "coordinador",
  VIVERO: "vivero", // HU-3.3-01 responsable de entrega de planta
  SERVICIOS: "servicios", // HU-4.1-02: Área Responsable del Programa que genera la solicitud de pago (RO RHF 10.1 l y o)
  FINANZAS: "finanzas", // HU-4.1-03 Dirección de Administración, Finanzas y de Gestión Documental
};

export const NOMBRE_ROL = {
  [ROLES.SOLICITANTE]: "Persona solicitante",
  [ROLES.DIRECCION]: "Dirección General",
  [ROLES.DELEGACION]: "Delegación Regional Forestal",
  [ROLES.TECNICO]: "Área Técnica del Programa",
  [ROLES.JURIDICO]: "Unidad Jurídica",
  [ROLES.COMITE]: "Instancia Ejecutora / Comité",
  [ROLES.COORDINADOR]: "Coordinador del Comité de Admisión",
  [ROLES.VIVERO]: "Responsable de entrega de planta",
  [ROLES.SERVICIOS]: "Área Responsable del Programa (solicitud de pago)",
  [ROLES.FINANZAS]: "Dirección de Administración y Finanzas",
};

// Pantalla a la que llega cada rol al iniciar sesión
export const INICIO_DE_ROL = {
  [ROLES.SOLICITANTE]: "/estatus",
  [ROLES.DIRECCION]: "/publicar",
  [ROLES.DELEGACION]: "/recepcion",
  [ROLES.TECNICO]: "/dictamen-tecnico",
  [ROLES.JURIDICO]: "/dictamenes",
  [ROLES.COMITE]: "/listados",
  [ROLES.COORDINADOR]: "/listados",
  [ROLES.VIVERO]: "/planta",
  [ROLES.SERVICIOS]: "/solicitudes-cheque",
  [ROLES.FINANZAS]: "/pagos",
};

// Quién abre el expediente: todos los roles que agregan un dictamen, documento o evidencia al expediente,
// más el Comité y su Coordinador (lo autorizan) y Dirección General (supervisión). Queda fuera la persona
// beneficiaria: ve lo suyo en "Mis solicitudes".
// Qué carpetas abre cada rol dentro del expediente: utilidades/carpetas.js.
export const ROLES_EXPEDIENTE = [
  ROLES.DELEGACION, ROLES.TECNICO, ROLES.JURIDICO, ROLES.COMITE, ROLES.COORDINADOR,
  ROLES.DIRECCION, ROLES.VIVERO, ROLES.SERVICIOS, ROLES.FINANZAS,
];
export const puedeVerExpediente = (usuario) => Boolean(usuario && ROLES_EXPEDIENTE.includes(usuario.rol));

// Secciones de la barra. "roles" vacío = la ve todo el mundo, con o sin sesión.
export const SECCIONES = [
  { a: "/", texto: "Convocatorias", roles: [] },
  { a: "/estatus", texto: "Consultar mi solicitud", roles: [], soloSinSesion: true }, // folio + correo
  { a: "/estatus", texto: "Mis solicitudes", roles: [ROLES.SOLICITANTE] },
  { a: "/publicar", texto: "Publicar", roles: [ROLES.DIRECCION] },
  { a: "/recepcion", texto: "Recepción", roles: [ROLES.DELEGACION] },
  { a: "/diagnostico", texto: "Visitas de campo", roles: [ROLES.DELEGACION] }, // HU-2.2-01 y RO RHF 10.1 c y f
  { a: "/dictamen-tecnico", texto: "Dictamen técnico", roles: [ROLES.TECNICO] }, // HU-2.3-01 (MFS y RHF)
  { a: "/seguimiento", texto: "Seguimiento", roles: [ROLES.TECNICO] }, // HU-3.2-01 bitácora e inspecciones
  { a: "/dictamenes", texto: "Dictámenes", roles: [ROLES.JURIDICO] },
  { a: "/lista-oficial", texto: "Lista oficial", roles: [], soloSinSesion: true }, // HU-2.6-01 pública
  { a: "/listados", texto: "Listados", roles: [ROLES.COMITE, ROLES.COORDINADOR] },
  { a: "/resultados", texto: "Resultados", roles: [ROLES.COMITE, ROLES.COORDINADOR, ROLES.JURIDICO] }, // HU-2.5-01 consulta
  { a: "/contratos", texto: "Contratos", roles: [ROLES.JURIDICO] }, // HU-2.7-01
  { a: "/adhesion", texto: "Contratos de adhesión", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-2.7-01 envío al beneficiario
  { a: "/formalizacion", texto: "Formalización", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-2.8-01 firma y fechas
  { a: "/beneficiarios", texto: "Beneficiarios", roles: [ROLES.COMITE, ROLES.COORDINADOR, ROLES.DIRECCION] }, // HU-2.5-01 padrón
  { a: "/planta", texto: "Entrega de planta", roles: [ROLES.VIVERO] }, // HU-3.3-01 vale de salida
  // Módulo 4 · Finanzas
  { a: "/ministraciones", texto: "Ministraciones", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-4.1-01 esquema de pago
  { a: "/solicitudes-cheque", texto: "Solicitudes de cheque", roles: [ROLES.SERVICIOS] }, // HU-4.1-02 soportes
  { a: "/pagos", texto: "Pagos", roles: [ROLES.FINANZAS] }, // HU-4.1-03 cheque o depósito
  { a: "/nomina", texto: "Nómina", roles: [ROLES.FINANZAS] }, // HU-4.1-03: Finanzas consulta las ministraciones
  { a: "/oficios-pago", texto: "Oficios de pago", roles: [ROLES.DELEGACION] }, // oficio de solicitud de pago (RO 10.1)
  { a: "/pagos-disponibles", texto: "Pagos disponibles", roles: [ROLES.DELEGACION] }, // HU-4.1-04 aviso
  { a: "/reintegros", texto: "Reintegros", roles: [ROLES.JURIDICO] }, // HU-4.2-01
  { a: "/sanciones", texto: "Sanciones y sustituciones", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // N9 y N21 · RO 8.1.9 y 10.2
  // Módulo 5 · Cierre
  { a: "/verificacion-final", texto: "Verificación final", roles: [ROLES.DELEGACION] }, // HU-5.2-01
  { a: "/cierre", texto: "Cierre", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-5.1-01 expediente e informe
  { a: "/padron", texto: "Padrón Único", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-5.3-01
  { a: "/certificados", texto: "Certificados", roles: [ROLES.COMITE, ROLES.COORDINADOR] }, // HU-5.4-01 y HU-5.5-01
  { a: "/expedientes", texto: "Expedientes", roles: ROLES_EXPEDIENTE }, // consulta del expediente completo
];

export const seccionesDe = (usuario) =>
  SECCIONES.filter((s) =>
    s.soloSinSesion ? !usuario : s.roles.length === 0 || (usuario && s.roles.includes(usuario.rol))
  );

// ---------- Cuentas de demostración ----------
// El backend todavía no tiene autenticación (decisión del equipo: DRF sin login).
// Mientras tanto el personal de PROBOSQUE entra con estas cuentas fijas; cuando exista
// /api/login/ solo cambia src/estado/Sesion.jsx.

export const CLAVE_DEMO = "probosque2026";

const aCorreo = (texto) => texto.toLowerCase().replace(/\s+/g, ".");

export const CUENTAS_DEMO = [
  { correo: "direccion@probosque.test", nombre: "Dirección General", rol: ROLES.DIRECCION },
  // Una cuenta por delegación: cada una solo ve los expedientes de sus municipios
  ...DELEGACIONES.map((delegacion) => ({
    correo: `delegacion.${aCorreo(delegacion)}@probosque.test`,
    nombre: `Ventanilla ${delegacion}`,
    rol: ROLES.DELEGACION,
    delegacion,
  })),
  { correo: "tecnico@probosque.test", nombre: "Área Técnica del Programa", rol: ROLES.TECNICO },
  { correo: "juridico@probosque.test", nombre: "Unidad Jurídica", rol: ROLES.JURIDICO },
  { correo: "comite@probosque.test", nombre: "Comité de Admisión", rol: ROLES.COMITE },
  { correo: "coordinador@probosque.test", nombre: "Coordinador del Comité de Admisión", rol: ROLES.COORDINADOR },
  { correo: "vivero@probosque.test", nombre: "Viveros de PROBOSQUE", rol: ROLES.VIVERO },
  { correo: "servicios@probosque.test", nombre: "Área Responsable del Programa (solicitud de pago)", rol: ROLES.SERVICIOS },
  { correo: "finanzas@probosque.test", nombre: "Dirección de Administración y Finanzas", rol: ROLES.FINANZAS },
];

// "Delegación Regional Forestal · Toluca"
export const descripcionDeUsuario = (usuario) =>
  usuario.delegacion ? `${NOMBRE_ROL[usuario.rol]} · ${usuario.delegacion}` : NOMBRE_ROL[usuario.rol];
