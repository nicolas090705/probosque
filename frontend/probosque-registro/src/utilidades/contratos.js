import { fundamentoDePrograma } from "../datos/clausulasContrato";
import { ESTADOS, nombrePrograma } from "../datos/catalogos";
import { contratoDe } from "./documentos";
import { nombreSolicitante, RESULTADO_FINAL, superficieSolicitada } from "./resultados";

// HU-2.7-01 · Estructuración y validación de contratos (Unidad Jurídica).
// Aquí solo están las reglas; la pantalla es paginas/Contratos.jsx y el texto del contrato
// (la plantilla) está en utilidades/documentos.js → contratoDe().

export const ESTADO_CONTRATO = {
  POR_GENERAR: "POR_GENERAR", // solicitud aprobada, todavía sin contrato
  GENERADO: "GENERADO", // contrato generado con la plantilla, falta validarlo
  VALIDADO: "VALIDADO", // validado por la Unidad Jurídica: listo para formalización (HU-2.8-01)
};

export const ETIQUETA_CONTRATO = {
  [ESTADO_CONTRATO.POR_GENERAR]: "Por generar",
  [ESTADO_CONTRATO.GENERADO]: "Generado, por validar",
  [ESTADO_CONTRATO.VALIDADO]: "Validado",
};

export const TONO_CONTRATO = {
  [ESTADO_CONTRATO.POR_GENERAR]: "app-etiqueta--cerrada",
  [ESTADO_CONTRATO.GENERADO]: "app-etiqueta--alerta",
};

export function estadoContrato(contrato) {
  if (contrato?.validadoEl) return ESTADO_CONTRATO.VALIDADO;
  if (contrato?.generadoEl) return ESTADO_CONTRATO.GENERADO;
  return ESTADO_CONTRATO.POR_GENERAR;
}

// Número de contrato: sale del folio de proyecto que asignó el Comité. PS-2026-P001 → CA-PS-2026-P001
export const numeroContrato = (folioProyecto) => `CA-${folioProyecto}`;

// Texto inicial del fundamento legal. La Unidad Jurídica lo completa con los numerales que apliquen.
export const fundamentoPorOmision = (programa, ejercicio) =>
  (["restauracion", "plantaciones"].includes(programa) ? fundamentoDePrograma(programa, ejercicio) : null) ??
  `Reglas de Operación del programa ${nombrePrograma(programa)} para el ejercicio fiscal ${ejercicio} y su ` +
  "Convocatoria vigente, en lo relativo a la formalización del apoyo mediante contrato de adhesión.";

// Revisa los datos que captura la Unidad Jurídica. Devuelve { campo: mensaje }; vacío = todo bien.
//   superficieMaxima: la superficie solicitada (ha). No se puede aprobar más de lo que se pidió.
export function validarContrato({ superficie, fundamento }, superficieMaxima = null) {
  const errores = {};
  const ha = Number(superficie);
  if (superficie === "" || superficie === null || superficie === undefined || Number.isNaN(ha) || ha <= 0) {
    errores.superficie = "Captura la superficie aprobada en hectáreas (mayor que cero).";
  } else if (superficieMaxima && ha > superficieMaxima) {
    errores.superficie = `La superficie aprobada no puede ser mayor que la solicitada (${superficieMaxima} ha).`;
  }
  if (!String(fundamento ?? "").trim()) {
    errores.fundamento = "Escribe el fundamento legal aplicable.";
  }
  return errores;
}

// ---------- Vista del Comité: contratos de adhesión por enviar ----------

// Fecha de la primera vez que la solicitud pasó por ese estado (sale del historial de Django)
const fechaDeEstado = (solicitud, estado) => (solicitud.historial ?? []).find((h) => h.estado === estado)?.fecha ?? "";

// Último envío del contrato por correo ({ fecha, nota }) o null. Django lo anota con evento CONTRATO_ENVIADO.
export const envioDeContrato = (solicitud) =>
  [...(solicitud.historial ?? [])].reverse().find((h) => h.evento === "CONTRATO_ENVIADO") ?? null;

// HU-2.8-01 · La persona beneficiaria firmó en línea su contrato (botón en "Mis solicitudes"), o null
export const firmaDeContrato = (solicitud) =>
  (solicitud.historial ?? []).find((h) => h.evento === "CONTRATO_FIRMADO_BENEFICIARIO") ?? null;

// HU-2.5-01 · Personas beneficiarias: solicitudes en estado BENEFICIARIO en la base de datos.
// Django solo deja llegar ahí con ventanilla aceptada → dictamen jurídico favorable → listado definitivo,
// así que no hace falta revisar las tres condiciones otra vez: el estado ya las garantiza.
// Cada fila trae lo mismo que una fila de resultadosDe() más { solicitud, fechas, envio, delegacion }.
export function beneficiariosDe(convocatorias, solicitudes) {
  return solicitudes
    .filter((s) => s.estado === ESTADOS.BENEFICIARIO)
    .map((s) => {
      const convocatoria = convocatorias.find((c) => c.id === s.convocatoriaId);
      return {
        id: s.id,
        folio: s.folio,
        nombre: nombreSolicitante(s),
        municipio: s.Municipio_predio ?? "",
        delegacion: s.delegacion ?? "",
        convocatoriaId: s.convocatoriaId,
        programa: convocatoria?.programa ?? "",
        ejercicio: String(convocatoria?.fechaApertura ?? "").slice(0, 4),
        resultado: RESULTADO_FINAL.APROBADA,
        monto: s.montoAprobado ?? 0,
        folioProyecto: s.folioProyecto,
        fecha: s.fechaAprobacionComite,
        fechaLimiteFirma: s.fechaLimiteFirma ?? null,
        solicitud: s,
        fechas: {
          ventanilla: fechaDeEstado(s, ESTADOS.EN_DICTAMEN),
          dictamen: fechaDeEstado(s, ESTADOS.JURIDICO_FAVORABLE),
          listado: s.fechaAprobacionComite,
        },
        envio: envioDeContrato(s),
        firmaBeneficiario: firmaDeContrato(s),
      };
    })
    .sort((a, b) => a.folioProyecto.localeCompare(b.folioProyecto));
}

// Agrupa las filas de beneficiarios por convocatoria: la más reciente primero (por fecha de apertura; si abren
// el mismo día, por programa) y dentro de cada una el orden que ya traen (folio de proyecto).
// → [{ convocatoria, filas }]. Una fila sin convocatoria conocida va en un grupo con convocatoria null, al final.
export function porConvocatoria(filas, convocatorias) {
  const grupos = new Map();
  for (const f of filas) {
    if (!grupos.has(f.convocatoriaId)) {
      grupos.set(f.convocatoriaId, { convocatoria: convocatorias.find((c) => c.id === f.convocatoriaId) ?? null, filas: [] });
    }
    grupos.get(f.convocatoriaId).filas.push(f);
  }
  const apertura = (g) => String(g.convocatoria?.fechaApertura ?? "");
  return [...grupos.values()].sort(
    (a, b) =>
      apertura(b).localeCompare(apertura(a)) ||
      String(a.convocatoria?.programa ?? "").localeCompare(String(b.convocatoria?.programa ?? ""))
  );
}

// Datos del contrato que genera el Comité. Si la Unidad Jurídica ya lo trabajó en su pantalla
// (superficie aprobada y fundamento), se respetan; si no, se usan la superficie solicitada y el fundamento base.
export const contratoParaEnviar = (resultado, solicitud, guardado, hoy) => ({
  numero: numeroContrato(resultado.folioProyecto),
  superficie: guardado?.superficie ?? superficieSolicitada(solicitud) ?? "",
  fundamento: guardado?.fundamento ?? fundamentoPorOmision(resultado.programa, resultado.ejercicio),
  generadoEl: hoy,
});

// El contrato de una fila de beneficiariosDe(), tal como se envía, se firma y se descarga.
// Un solo lugar para armarlo: así el PDF que llega por correo y el que se firma dicen lo mismo.
// firmaComite: fecha y hora (ISO) en que el Comité lo firma al generarlo; null = renglón de firma vacío
export const documentoContrato = (fila, { convocatorias, contratos, hoy, firmaComite = null }) =>
  contratoDe({
    solicitud: fila.solicitud,
    convocatoria: convocatorias.find((c) => c.id === fila.convocatoriaId),
    resultado: fila,
    contrato: contratoParaEnviar(fila, fila.solicitud, contratos[fila.id], fila.envio?.fecha ?? hoy), // fecha del envío: el mismo PDF que llegó
    conValidacion: false,
    firmaComite,
  });

// ---------- HU-2.8-01 · Formalización del contrato (Instancia Ejecutora) ----------

// Revisa lo que captura la Instancia Ejecutora; son las mismas reglas que Formalizacion.clean() en Django.
//   envio: fecha (AAAA-MM-DD) en que se mandó el contrato · hoy: fecha de hoy · yaTieneArchivo: corrección
// Devuelve { campo: mensaje }; vacío = todo bien. Las fechas ISO se comparan como texto sin problema.
// limiteFirma: 10 días hábiles después de la aprobación; si se firmó después, se pide la causa (RO 8.1.9.2 e)
// tope: último día permitido para la fecha límite (Plantaciones: último día hábil de septiembre, RO PS 7.2)
export function validarFormalizacion(
  { firmadoEl, fechaLimite, contratoFirmado, causaFirmaTardia = "" },
  { envio, hoy, yaTieneArchivo = false, limiteFirma = null, tope = "" }
) {
  const errores = {};
  if (!firmadoEl) errores.firmadoEl = "Captura la fecha en que se firmó el contrato.";
  else if (firmadoEl > hoy) errores.firmadoEl = "La fecha de firma no puede ser posterior a hoy.";
  else if (envio && firmadoEl < envio) errores.firmadoEl = "La fecha de firma no puede ser anterior al envío del contrato.";
  if (!fechaLimite) errores.fechaLimite = "Asigna la fecha límite para cumplir las obligaciones.";
  else if (firmadoEl && fechaLimite <= firmadoEl) errores.fechaLimite = "Debe ser posterior a la fecha de firma.";
  else if (tope && fechaLimite > tope) {
    errores.fechaLimite = "En Plantaciones Sustentables las actividades concluyen a más tardar el último día hábil de septiembre.";
  }
  if (!contratoFirmado && !yaTieneArchivo) errores.contratoFirmado = "Adjunta el contrato firmado en PDF.";
  if (firmaTardia(firmadoEl, limiteFirma) && !causaFirmaTardia.trim()) {
    errores.causaFirmaTardia = "Se firmó después de los 10 días hábiles: escribe la causa justificada (RO 8.1.9.2 e).";
  }
  return errores;
}

// ¿Se firmó después del plazo de 10 días hábiles? (fechas AAAA-MM-DD se comparan como texto)
export const firmaTardia = (firmadoEl, limiteFirma) => Boolean(firmadoEl && limiteFirma && firmadoEl > limiteFirma);
