// Expediente como sistema de carpetas (RO RHF 2026, numerales 9.4 y 10.1).
// Cada carpeta junta lo que se genera en una etapa del trámite y dice qué roles la abren. La regla para decidir
// quién ve qué: un rol abre la carpeta si la RO le pide generarla, revisarla o usarla para su siguiente paso.
// Los roles que ven TODAS las carpetas tienen además la carpeta "Expediente completo" (de inicio a fin).
// Es como la tabla de permisos que consulta un middleware en Express: cambiar quién ve qué es cambiar esta tabla.
import { ROLES } from "../datos/usuarios";

const R = ROLES;
// Supervisión: la Secretaría Técnica del Comité (Instancia Ejecutora que consolida el expediente comprobatorio,
// HU-5.1-01 y RO 9.4), su Coordinador (la Presidencia del Comité, RO 9.4.1, que aprueba el listado definitivo)
// y la Dirección General (Instancia Responsable, RO 9.1).
const SUPERVISION = [R.COMITE, R.COORDINADOR, R.DIRECCION];

export const CARPETAS = [
  {
    clave: "solicitud", titulo: "01 · Solicitud y documentos",
    contiene: "Solicitud Única, documentos que entregó el solicitante, polígono del registro y acuse",
    genera: "Persona solicitante y ventanilla de la Delegación",
    fundamento: "RO 10.1 c (la Delegación integra el expediente) y b (Jurídica valida la documentación legal)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, ...SUPERVISION],
  },
  {
    clave: "cotejo", titulo: "02 · Cotejo en ventanilla",
    contiene: "Aceptación del expediente o documentos faltantes y su subsanación",
    genera: "Ventanilla de la Delegación Regional",
    fundamento: "RO 10.1 c, d y e; 8.1.1.2 (subsanación en 5 días hábiles)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, ...SUPERVISION],
  },
  {
    clave: "campo", titulo: "03 · Visita de campo",
    contiene: "Diagnóstico Técnico (PDF), poligonal levantada en campo y fotografías",
    genera: "Delegación Regional (visita de campo, HU-2.2-01)",
    fundamento: "RO 10.1 c y f (levantamiento en campo de la poligonal y datos técnicos)",
    roles: [R.DELEGACION, R.TECNICO, ...SUPERVISION],
  },
  {
    clave: "tecnico", titulo: "04 · Dictamen técnico",
    contiene: "Dictamen técnico con sus listas y el puntaje de priorización",
    genera: "Área Técnica (Área Responsable del Programa)",
    fundamento: "RO 10.1 f y 8.1.2 (priorización)",
    roles: [R.TECNICO, ...SUPERVISION],
  },
  {
    clave: "juridico", titulo: "05 · Dictamen jurídico",
    contiene: "Dictamen jurídico con la lista de requisitos legales",
    genera: "Unidad Jurídica",
    fundamento: "RO 10.1 b y f (los dos dictámenes forman el listado preliminar de factibles)",
    roles: [R.JURIDICO, R.TECNICO, ...SUPERVISION],
  },
  {
    clave: "comite", titulo: "06 · Comité y listado",
    contiene: "Aprobación del Comité, folio de proyecto y monto aprobado",
    genera: "Comité de Admisión y Seguimiento",
    fundamento: "RO 9.4.3 b y 10.1 g, h e i (resultados, publicación y vale de planta)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, R.VIVERO, R.SERVICIOS, R.FINANZAS, ...SUPERVISION],
  },
  {
    clave: "contrato", titulo: "07 · Contrato de adhesión",
    contiene: "Contrato elaborado y validado, envío al beneficiario, firma y formalización",
    genera: "Unidad Jurídica, Comité y persona beneficiaria",
    fundamento: "RO 10.1 j y k (elaboración y firma), m (pago con contrato firmado) y n (verificación de lo contratado)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, R.SERVICIOS, R.FINANZAS, ...SUPERVISION],
  },
  {
    clave: "bancarios", titulo: "08 · Datos bancarios",
    contiene: "CLABE (solo la terminación) y estado de cuenta",
    genera: "Persona beneficiaria",
    fundamento: "RO 10.1 a y m (pagos por transferencia). Son datos personales: solo quien paga",
    roles: [R.SERVICIOS, R.FINANZAS, ...SUPERVISION],
  },
  {
    clave: "planta", titulo: "09 · Planta",
    contiene: "Vales de planta (PDF) y carta compromiso",
    genera: "Vivero de PROBOSQUE",
    fundamento: "RO 10.1 i y s (vale, carta compromiso y plantas por hectárea)",
    roles: [R.DELEGACION, R.TECNICO, R.VIVERO, ...SUPERVISION],
  },
  {
    clave: "seguimiento", titulo: "10 · Seguimiento",
    contiene: "Reportes e informe final del beneficiario e inspecciones",
    genera: "Persona beneficiaria y Área Técnica",
    fundamento: "RO 10.1 n, t y u (verificación y aviso de término) y b (listado de incumplidos)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, R.SERVICIOS, ...SUPERVISION],
  },
  {
    clave: "pagos", titulo: "11 · Pagos",
    contiene: "Ministraciones, soportes de la solicitud de cheque y comprobantes",
    genera: "Área Responsable del Programa (solicitud de pago), Finanzas y ventanilla (aviso)",
    fundamento: "RO 10.1 a, l, m y o (solicitud y emisión de pagos)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, R.SERVICIOS, R.FINANZAS, ...SUPERVISION],
  },
  {
    clave: "reintegros", titulo: "12 · Reintegros",
    contiene: "Requerimientos de devolución, soportes y bloqueo",
    genera: "Unidad Jurídica",
    fundamento: "RO 10.1 b y 9.4.3 d y e (devolución de recursos por incumplimiento)",
    roles: [R.JURIDICO, R.FINANZAS, ...SUPERVISION],
  },
  {
    clave: "historial", titulo: "13 · Historial",
    contiene: "Línea de tiempo de todo lo que pasó con la solicitud",
    genera: "El sistema, en cada paso",
    fundamento: "Bitácora del trámite (todos los roles con acceso al expediente)",
    roles: [R.DELEGACION, R.TECNICO, R.JURIDICO, R.VIVERO, R.SERVICIOS, R.FINANZAS, ...SUPERVISION],
  },
];

// Carpetas que abre un rol, en el orden del trámite
export const carpetasDe = (rol) => CARPETAS.filter((c) => c.roles.includes(rol));

// ¿Ve el expediente completo (todas las carpetas de inicio a fin)?
export const veExpedienteCompleto = (rol) => carpetasDe(rol).length === CARPETAS.length;
