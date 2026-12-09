import { normalizarProgramaId } from "./catalogos";

// Cláusulas del contrato de adhesión (HU-2.7-01), una versión por programa.
// Cada texto resume lo que dicen las Reglas de Operación (RO) de docs/reglas-operacion/ y cita su numeral,
// para que la Unidad Jurídica pueda cotejarlo. Si cambian las RO, solo se edita este archivo.
//
// Cada programa define:
//   ro: nombre de las Reglas de Operación (para el fundamento legal)
//   comite / ejecutora: quién aprueba y quién elabora el contrato
//   objeto(ctx), entrega(ctx): textos que dependen del predio, la superficie y el monto
//   obligaciones: [inciso, texto] del numeral 8.1.7
//   seguimiento, sanciones, reintegro, conclusion, firma: textos fijos con su numeral
//   firmas: quién firma el contrato
//
// ctx = { beneficiario, predio, superficie, monto, ejercicio }

const pesos = (monto) => monto.toLocaleString("es-MX", { style: "currency", currency: "MXN" });

// "70% ($7,000.00)" a partir del monto total. Si no hay monto, solo el porcentaje.
const parte = (monto, porcentaje) =>
  monto > 0 ? `${porcentaje}% (${pesos((monto * porcentaje) / 100)})` : `${porcentaje}%`;

// Ministraciones 70/30 que comparten PS, RHF, PSAH, MFS (ETF) y Capturando Carbono (más de 5 ha)
const setentaTreinta = (monto, despues) =>
  `una primera ministración del ${parte(monto, 70)}, posterior a la firma de este contrato, y una segunda del ` +
  `${parte(monto, 30)} ${despues}, o en su caso la parte proporcional del porcentaje realizado`;

const sinRecurso =
  "El Comité no asignó recurso económico a esta solicitud: el apoyo es en especie (planta) y acompañamiento técnico " +
  "gratuito, de acuerdo con la disponibilidad presupuestal";

const COMITE_ADMISION = "Comité de Admisión y Seguimiento del Programa";
const RESTAURACION = "Dirección de Restauración y Fomento Forestal de PROBOSQUE";

const REINTEGRO_CUENTA =
  "a la cuenta bancaria de PROBOSQUE que le proporcione la Dirección de Administración, Finanzas y de Gestión " +
  "Documental, una vez que le sea notificado por cualquier medio";

export const CLAUSULAS = {
  guardabosques: {
    ro: "Reglas de Operación del Programa Estatal de Guardabosques",
    comite: "Comité de Admisión y Seguimiento del Programa Estatal de Guardabosques (CASPEG)",
    ejecutora: "Dirección de Protección Forestal de PROBOSQUE",
    objeto: ({ beneficiario, predio }) =>
      `PROBOSQUE incorpora a ${beneficiario} como Guardabosque del Programa Estatal de Guardabosques, para realizar ` +
      `actividades de vigilancia, protección, conservación, restauración y fomento forestal en el área de influencia ` +
      `del núcleo agrario${predio ? ` (${predio})` : ""} (RO 7.1).`,
    entrega: ({ monto, ejercicio }) =>
      `El apoyo monetario es de ${monto > 0 ? pesos(monto) : "$25,550.00"} por el ejercicio fiscal ${ejercicio}, ` +
      "dividido hasta en cuatro ministraciones según la disponibilidad presupuestal autorizada. Se entrega por " +
      "transferencia interbancaria a la cuenta de la persona beneficiaria, previa entrega de los reportes mensuales " +
      "de actividades; solo por causa justificada, y a solicitud de la Delegación Regional Forestal, podrá " +
      "entregarse con cheque (RO 7.1.1, 7.2.1 y 10.1 fracc. XIV).",
    obligaciones: [
      ["b", "asistir a las capacitaciones gratuitas que convoque PROBOSQUE"],
      [
        "g",
        "realizar recorridos sistemáticos de vigilancia en su área de influencia para detectar tala ilegal, incendios, " +
          "plagas, cambios de uso del suelo no autorizados y asentamientos irregulares",
      ],
      ["h", "participar en las actividades de protección, conservación, restauración y fomento forestal"],
      ["i", "asistir a los eventos forestales a los que sea convocada"],
      ["j", "hacer del conocimiento de las autoridades competentes las irregularidades en materia forestal"],
      [
        "m",
        "en predios con manantiales u ojos de agua, garantizar el caudal de supervivencia para la fauna silvestre y no " +
          "permitir la desviación del agua para su venta o para estanques comerciales",
      ],
      ["k", "presentar evidencia de que informó a su núcleo agrario de las actividades realizadas"],
    ],
    seguimiento:
      "Entregar en la Delegación Regional Forestal un reporte mensual de actividades en el formato establecido. Si el " +
      "núcleo agrario está en zona estratégica, el reporte debe incluir el Reporte de Integridad Territorial (Anexo " +
      "Técnico) con evidencia fotográfica georreferenciada (RO 8.1.7 inciso l).",
    sanciones:
      "El apoyo se suspende temporalmente si no se entrega el reporte mensual en tiempo y forma, si se falta sin " +
      "causa justificada a tres reuniones o capacitaciones en el ejercicio, o si no se asiste a los eventos forestales " +
      "convocados (RO 8.1.9.1). Procede la baja, aprobada por el CASPEG, si se incumple este contrato o las RO, se " +
      "delegan las funciones a terceras personas, se hace uso indebido de la función, se está sujeto a proceso penal, " +
      "se presentó información falsa, no se presentan tres informes mensuales en el ejercicio, o por defunción " +
      "(RO 8.1.9.2 y 10.1 fracc. XX). La persona dada de baja podrá ser sustituida desde la lista de espera, previa " +
      "aprobación del CASPEG (RO 10.2).",
    reintegro:
      `La persona beneficiaria reintegrará el apoyo recibido ${REINTEGRO_CUENTA} mediante el requerimiento de pago ` +
      "de la Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia, previo acuerdo del CASPEG, cuando: " +
      "se determine el incumplimiento; se haya falseado información o existan conflictos de propiedad, posesión o " +
      "litigio en el predio; reciba apoyo fuera de lo establecido en este contrato; o la autoridad certifique un " +
      "cambio de uso del suelo no reportado en los informes mensuales o complicidad en la venta ilegal de agua. El " +
      "depósito debe hacerse de inmediato a partir de la notificación (RO 8.1.7 inciso d y 8.1.9.3).",
    conclusion:
      "La graduación se determina con el cumplimiento del proceso en todas sus etapas y una vez que el CASPEG sesione " +
      "y acuerde el cierre del programa en el ejercicio fiscal. La persona deja de desempeñarse como Guardabosque al " +
      "finalizar el periodo del órgano de representación del núcleo agrario o al término de sus obligaciones (RO 8.2).",
    firma:
      "El contrato se elabora después de la aprobación del CASPEG y se firma, con el sello del núcleo agrario, a " +
      "través de la Delegación Regional Forestal en los tiempos de la Convocatoria (RO 8.1.7 inciso c y 10.1 fracc. XII).",
    firmas: ["Guardabosque (persona beneficiaria)", "Núcleo agrario (firma y sello)", "Dirección de Protección Forestal"],
  },

  plantaciones: {
    ro: "Reglas de Operación del Programa Plantaciones Sustentables",
    comite: COMITE_ADMISION,
    ejecutora: RESTAURACION,
    objeto: ({ beneficiario, predio, superficie }) =>
      `PROBOSQUE otorga a ${beneficiario} el apoyo del Programa Plantaciones Sustentables para establecer o dar ` +
      `mantenimiento a una plantación forestal comercial en el predio ${predio}, en una superficie de ${superficie} ha. ` +
      "La superficie aprobada por el Comité se verifica en campo, se georreferencia y se toma como dato definitivo " +
      "(RO 8.1.7 inciso h).",
    entrega: ({ monto }) =>
      monto > 0
        ? `El recurso económico de ${pesos(monto)} se entrega en ${setentaTreinta(monto, "a la conclusión de las actividades comprometidas")}, ` +
          "más la planta forestal y el acompañamiento técnico gratuito. La entrega es por transferencia electrónica y, " +
          "solo por causa justificada, con cheque (RO 7.1 y 7.2)."
        : `${sinRecurso}. En el mantenimiento de plantaciones navideñas el único apoyo es la planta y el acompañamiento técnico (RO 7.2, concepto III).`,
    obligaciones: [
      ["b", "acudir a la visita técnica para delimitar el polígono y a las visitas de verificación o seguimiento"],
      ["e", "recoger la planta en el vivero dentro de los 30 días posteriores a la entrega del Vale de Salida de Planta"],
      ["j", "informar por escrito cualquier cambio de lugar del polígono aprobado, antes de establecer la plantación"],
      [
        "k",
        "notificar por escrito, en un plazo no mayor a 15 días hábiles, los conflictos de límites, representación, " +
          "posesión o litigio y los siniestros que afecten el predio",
      ],
      ["m", "utilizar el apoyo solo para los fines que fue otorgado"],
      ["n", "atender oportunamente los incendios forestales en el predio y denunciarlos"],
      ["p", "aplicar la NOM-015-SEMARNAT/SAGARPA-2007 si hace uso del fuego en el predio"],
    ],
    seguimiento:
      "Concluir las actividades a más tardar el último día hábil de septiembre e informar su término a la Delegación " +
      "Regional Forestal, que verificará en campo los trabajos antes del pago de la segunda ministración (RO 7.2, " +
      "criterios generales 5 a 7, y 10.1 inciso m).",
    sanciones:
      "El apoyo puede suspenderse temporalmente por el periodo que determine el Comité para que se subsanen las " +
      "omisiones. Procede la baja e inclusión en el Listado de Personas Beneficiarias Incumplidas si se incurre en " +
      "alguna causa de incumplimiento (no realizar las actividades, no plantar la superficie o densidad asignada, " +
      "no permitir la supervisión, usar el apoyo para otros fines), si hay conflictos o litigios en el predio, si no se " +
      "firma este contrato dentro de los 10 días hábiles posteriores a la publicación de resultados, por desistimiento " +
      "o por negligencia ante incendios forestales (RO 8.1.8 y 8.1.9 incisos a y b).",
    reintegro:
      `La persona beneficiaria reintegrará las ministraciones recibidas, o el valor de la planta no establecida, ${REINTEGRO_CUENTA}, ` +
      "cuando se determine el incumplimiento, se haya falseado información, existan conflictos en el predio, realice " +
      "actividades en menos del 70% de la superficie asignada o reciba recurso fuera de lo establecido en este " +
      "contrato. Quien desista debe reintegrar lo recibido dentro de los 10 días hábiles siguientes " +
      "(RO 8.1.7 incisos l y r, 8.1.8 inciso j y 8.1.9 inciso c).",
    conclusion:
      "El apoyo se da por concluido cuando la persona beneficiaria cumple las actividades comprometidas en este " +
      "contrato, o el ajuste respectivo, lo que podrá comprobarse con visitas de campo y evaluación documentada (RO 8.2).",
    firma:
      "Las Delegaciones Regionales Forestales citan a la persona beneficiaria para firmar dentro de los 5 días hábiles " +
      "posteriores a la publicación de resultados; no acudir en 10 días hábiles es causa de baja (RO 10.1 inciso h y " +
      "8.1.9 inciso b fracc. d).",
    firmas: ["Persona beneficiaria", "PROBOSQUE · Dirección de Restauración y Fomento Forestal"],
  },

  restauracion: {
    ro: "Reglas de Operación del Programa Restauración Hidrológico-Forestal",
    comite: COMITE_ADMISION,
    ejecutora: RESTAURACION,
    objeto: ({ beneficiario, predio, superficie }) =>
      `PROBOSQUE otorga a ${beneficiario} el apoyo del Programa Restauración Hidrológico-Forestal para realizar las ` +
      `actividades de restauración autorizadas en el predio ${predio}, en una superficie de ${superficie} ha, dentro ` +
      "de los polígonos dictaminados como procedentes. La superficie aprobada se verifica en campo y se toma como dato " +
      "definitivo (RO 7.2 y 8.1.7 incisos g y h).",
    entrega: ({ monto }) =>
      monto > 0
        ? `El recurso económico de ${pesos(monto)} se entrega en ${setentaTreinta(monto, "a la conclusión de las actividades comprometidas en este contrato")}, ` +
          "más el Vale de Planta (salvo la Restauración Forestal Integral modalidad uno) y el acompañamiento técnico " +
          "gratuito. La entrega es por transferencia electrónica y, solo por causa justificada, con cheque (RO 7.1 y 7.2)."
        : `${sinRecurso} (RO 7.1).`,
    obligaciones: [
      ["b", "acudir a la visita técnica y a las visitas de verificación o seguimiento"],
      [
        "e",
        "recoger la planta en el vivero dentro de los 15 días hábiles posteriores a la entrega del Vale de Salida de Planta",
      ],
      ["h", "realizar los trabajos dentro de los polígonos dictaminados como procedentes"],
      [
        "i",
        "notificar por escrito, en un plazo no mayor a 15 días hábiles, los conflictos o litigios y los siniestros que afecten el predio",
      ],
      ["k", "reintegrar el valor de la planta otorgada que no se establezca"],
      ["l", "utilizar el apoyo solo para los fines que fue otorgado"],
      ["m", "atender oportunamente los incendios forestales en el predio y denunciarlos"],
    ],
    seguimiento:
      "Las actividades se ejecutan conforme al proyecto y al acompañamiento técnico de la Delegación Regional " +
      "Forestal, que verifica en campo su conclusión antes del pago de la segunda ministración (RO 7.2 y 8.1.8 inciso c).",
    sanciones:
      "El apoyo puede suspenderse temporalmente por el periodo que determine el Comité para que se subsanen las " +
      "omisiones. Procede la baja e inclusión en el Listado de Personas Beneficiarias Incumplidas si se incurre en " +
      "alguna causa de incumplimiento del numeral 8.1.8, si hay conflictos o litigios en el predio, si no se firma este " +
      "contrato dentro de los 10 días hábiles posteriores a la notificación, por proselitismo con los apoyos, por " +
      "desistimiento o por negligencia ante incendios. La superficie no trabajada se cancela (RO 8.1.9 incisos a y b).",
    reintegro:
      `La persona beneficiaria reintegrará las ministraciones recibidas, o el valor de la planta no establecida, ${REINTEGRO_CUENTA}, ` +
      "cuando se determine el incumplimiento, se haya falseado información, existan conflictos en el predio, desista " +
      "después de recibir la primera ministración, realice actividades en menos del 70% de la superficie asignada o " +
      "reciba recurso fuera de lo establecido en este contrato (RO 8.1.7 incisos j y q y 8.1.9 inciso c).",
    conclusion:
      "El apoyo se da por concluido cuando la persona beneficiaria cumple las actividades comprometidas en este " +
      "contrato, o el ajuste respectivo, lo que podrá comprobarse con visitas de campo y evaluación documentada (RO 8.2).",
    firma:
      "No acudir a la firma de este contrato dentro de los 10 días hábiles posteriores a la notificación de ser persona " +
      "beneficiaria, sin causa justificada, es causa de baja (RO 8.1.7 inciso f y 8.1.9 inciso b fracc. 5).",
    firmas: ["Persona beneficiaria", "PROBOSQUE · Dirección de Restauración y Fomento Forestal"],
  },

  "servicios-ambientales": {
    ro: "Reglas de Operación del Programa Pago por Servicios Ambientales Hidrológicos del Estado de México",
    comite: "Comité Técnico del FIPASAHEM",
    ejecutora: RESTAURACION,
    objeto: ({ beneficiario, predio, superficie }) =>
      `PROBOSQUE otorga a ${beneficiario} un pago compensatorio por los servicios ambientales hidrológicos que genera ` +
      `el predio ${predio}, en una superficie de ${superficie} ha, a cambio de conservar y proteger su cobertura ` +
      "forestal. La superficie aprobada por el Comité Técnico del FIPASAHEM se verifica en campo y se toma como dato " +
      "definitivo (RO 7.1.1 y 8.1.7 fracc. V).",
    entrega: ({ monto }) =>
      `El pago de ${monto > 0 ? pesos(monto) : "el monto asignado por el Comité Técnico"} se entrega en ` +
      `${setentaTreinta(monto, "con base en el Informe final de actividades y la minuta de verificación en campo")}. ` +
      "El apoyo se otorga con cheque, que debe cobrarse en un periodo no mayor a 3 meses (RO 7.2 y 8.1.7 fracc. XVI).",
    obligaciones: [
      ["II", "acudir a la visita técnica y a las visitas de verificación o seguimiento"],
      [
        "VII",
        "notificar por escrito, en un plazo no mayor a 15 días hábiles, los conflictos y siniestros que impidan las actividades",
      ],
      ["VIII", "no cambiar el uso del suelo ni la cobertura forestal del predio durante la vigencia de este contrato"],
      [
        "IX",
        "conservar el predio con las actividades registradas en el formato FO-PB-520 A, que se anexa a este contrato",
      ],
      ["XI", "mantener la vigilancia para conservar la densidad y cobertura arbórea que tenía el predio al firmar"],
      ["XVIII", "atender oportunamente los incendios forestales en el predio y denunciarlos"],
      ["XXII", "utilizar los apoyos solo para los fines que fueron otorgados"],
    ],
    seguimiento:
      "Presentar el Informe final de actividades, con la comprobación de gastos, a más tardar el último día de vigencia " +
      "de este contrato (RO 8.1.7 fracc. XVII).",
    sanciones:
      "El apoyo puede suspenderse temporalmente por el periodo que determine el Comité Técnico del FIPASAHEM para que " +
      "se subsanen las omisiones (RO 8.1.9.1). Procede la baja e inclusión en el Listado de Personas Beneficiarias " +
      "Incumplidas si se incurre en alguna causa del numeral 8.1.8, si se alteran la cobertura arbolada o más del 10% " +
      "de la superficie por cambio de uso del suelo, si hay conflictos o litigios, si no se acude a firmar este " +
      "contrato, si vence el cheque sin cobrarse, por desistimiento o por negligencia ante incendios (RO 8.1.9.2).",
    reintegro:
      "La persona beneficiaria reintegrará las ministraciones recibidas a la cuenta del Fideicomiso que le proporcione " +
      "la Dirección de Administración, Finanzas y de Gestión Documental, previo acuerdo del Comité Técnico del " +
      "FIPASAHEM, cuando se determine el incumplimiento, se haya falseado información, existan conflictos en el " +
      "predio, o por baja o desistimiento (RO 8.1.9.3).",
    conclusion:
      "El apoyo concluye cuando la persona beneficiaria lo recibe y cumple el total de las actividades comprometidas en " +
      "este contrato, lo que podrá comprobarse con visitas de campo y evaluación documental (RO 8.2).",
    firma:
      "Este contrato debe suscribirse en los tiempos de la Convocatoria; no acudir o negarse a firmarlo es causa de " +
      "baja (RO 8.1.7 fracc. IV y 8.1.9.2 fracc. V).",
    firmas: ["Persona beneficiaria", "PROBOSQUE · Dirección de Restauración y Fomento Forestal"],
  },

  "manejo-forestal": {
    ro: "Reglas de Operación del Programa Manejo Forestal Sustentable",
    comite: COMITE_ADMISION,
    ejecutora: RESTAURACION,
    objeto: ({ beneficiario, predio, superficie }) =>
      `PROBOSQUE otorga a ${beneficiario} el recurso económico del Programa Manejo Forestal Sustentable para elaborar ` +
      `el Estudio Técnico Forestal o la certificación FSC aprobada para el predio ${predio}, con una superficie de ` +
      `${superficie} ha (RO 7.1.1, 7.1.2 y 7.2).`,
    entrega: ({ monto }) =>
      `El recurso de ${monto > 0 ? pesos(monto) : "el monto asignado por el Comité"} se entrega en dos ministraciones: ` +
      `para Estudios Técnicos Forestales, ${parte(monto, 70)} después de la firma de este contrato y ${parte(monto, 30)} ` +
      `al presentar la Bitácora de autorización del Programa de Manejo; para Certificación FSC, ${parte(monto, 50)} ` +
      `después de la firma y ${parte(monto, 50)} al presentar la solicitud o el plan de auditoría. La entrega es por ` +
      "transferencia electrónica y, solo por causa justificada, con cheque (RO 7.1 y 7.2).",
    obligaciones: [
      ["c", "levantar el polígono del predio con apoyo de un técnico externo a PROBOSQUE"],
      ["h", "cuidar el desarrollo del proyecto hasta su finalización"],
      ["k", "dar facilidades al personal de PROBOSQUE para las visitas de verificación en campo"],
      [
        "m",
        "para Estudios Técnicos Forestales, presentar copia de la Bitácora de autorización del Programa de Manejo o del resolutivo",
      ],
      ["n y o", "para Certificación FSC, presentar la solicitud de auditoría o el plan de auditoría"],
      ["r", "utilizar el recurso económico solo para los fines que fue otorgado"],
      ["s", "aplicar la NOM-015-SEMARNAT/SAGARPA-2007 para la prevención de incendios forestales"],
    ],
    seguimiento:
      "No presentar los entregables del concepto aprobado es causa de incumplimiento (RO 8.1.8 inciso e).",
    sanciones:
      "Si antes de la entrega se detecta un incumplimiento, el apoyo se retiene hasta que se subsane o se cancela " +
      "(RO 8.1.9). El apoyo puede suspenderse temporalmente por el periodo que determine el Comité (RO 8.1.9.1). " +
      "Procede la baja si se falsea información de los estudios o certificaciones, hay conflictos o litigios, se usa " +
      "el recurso para otros fines, no se firma este contrato dentro de los 10 días hábiles posteriores a la " +
      "notificación o por desistimiento (RO 8.1.9.2).",
    reintegro:
      `La persona beneficiaria reintegrará las ministraciones recibidas ${REINTEGRO_CUENTA}, cuando se determine el ` +
      "incumplimiento, se haya falseado información, existan conflictos en el predio, reciba recurso fuera de lo " +
      "establecido en este contrato o desista del apoyo (RO 8.1.7 incisos j y t y 8.1.9.3).",
    conclusion:
      "La graduación se da cuando la persona beneficiaria recibe el recurso y cumple el total de las actividades " +
      "comprometidas en este contrato, con la entrega de la Bitácora o el documento correspondiente (RO 8.2).",
    firma:
      "No acudir a la firma de este contrato dentro de los 10 días hábiles posteriores a la notificación de ser persona " +
      "beneficiaria, sin causa justificada, es causa de baja (RO 8.1.7 inciso f y 8.1.9.2 inciso e).",
    firmas: ["Persona beneficiaria", "PROBOSQUE · Dirección de Restauración y Fomento Forestal"],
  },

  "capturando-carbono": {
    ro: "Reglas de Operación del Programa Capturando Carbono",
    comite: COMITE_ADMISION,
    ejecutora: RESTAURACION,
    objeto: ({ beneficiario, predio, superficie }) =>
      `PROBOSQUE otorga a ${beneficiario} el apoyo del Programa Capturando Carbono para mantener o incrementar el ` +
      `almacenamiento de carbono mediante el cuidado y la protección de la plantación o reforestación del predio ` +
      `${predio}, en una superficie de ${superficie} ha (RO 7.2 y 8.1.7 fracc. V).`,
    entrega: ({ monto, superficie }) => {
      const total = monto > 0 ? pesos(monto) : "el monto asignado por el Comité";
      const forma =
        Number(superficie) <= 5
          ? "en un pago único del 100%, posterior a la firma de este contrato, porque la superficie es de 5 ha o menos"
          : `en ${setentaTreinta(monto, "con base en el Informe Final de Actividades (FO-PB-509-A)")}`;
      return (
        `El recurso de ${total} se entrega ${forma}. La entrega es por transferencia electrónica y, solo por causa ` +
        "justificada, con cheque (RO 7.1 y 7.2)."
      );
    },
    obligaciones: [
      ["II", "acudir a la visita técnica y a las visitas de verificación o seguimiento"],
      [
        "VI",
        "notificar por escrito, en un plazo no mayor a 15 días hábiles, los conflictos y siniestros que impidan las actividades",
      ],
      ["VIII", "no cambiar el uso del suelo ni la cobertura forestal del predio durante la vigencia de este contrato"],
      ["IX", "realizar las actividades indicadas por PROBOSQUE para mantener o incrementar los almacenes de carbono"],
      ["X", "mantener la vigilancia para conservar la densidad arbórea del predio"],
      ["XI", "realizar junto con PROBOSQUE el monitoreo de la captura de carbono"],
      ["XIV", "atender oportunamente los incendios forestales en el predio y denunciarlos"],
    ],
    seguimiento:
      "Realizar los trabajos del formato FO-PB-520-B e informar su término a la Delegación Regional Forestal con el " +
      "Informe Final de Actividades (FO-PB-509-A), firmado por la persona beneficiaria y el personal de PROBOSQUE, " +
      "sin exceder la vigencia de este contrato (RO 7.2 y 8.1.7 fracc. XIII).",
    sanciones:
      "El apoyo puede suspenderse temporalmente por el periodo que determine el Comité para que se subsanen las " +
      "omisiones. Procede la baja e inclusión en el Listado de Personas Beneficiarias Incumplidas si se incurre en " +
      "alguna causa del numeral 8.1.8.1, hay conflictos o litigios, se usan los apoyos para otros fines, no se firma " +
      "este contrato dentro de los 10 días hábiles posteriores a la notificación, por desistimiento o por negligencia " +
      "ante incendios (RO 8.1.9 incisos a y b).",
    reintegro:
      `La persona beneficiaria reintegrará las ministraciones recibidas ${REINTEGRO_CUENTA}, cuando se determine el ` +
      "incumplimiento, se haya falseado información, existan conflictos en el predio, desista del apoyo o realice " +
      "actividades en menos del 70% de la superficie asignada (RO 8.1.7 fracc. VII y XIX y 8.1.9 inciso c).",
    conclusion:
      "El apoyo se da por concluido cuando la persona beneficiaria cumple el total de las actividades comprometidas en " +
      "este contrato, o el ajuste respectivo, lo que podrá comprobarse con visitas de campo y evaluación documentada (RO 8.2).",
    firma:
      "No acudir a la firma de este contrato dentro de los 10 días hábiles posteriores a la notificación de ser persona " +
      "beneficiaria con recurso disponible es causa de baja (RO 8.1.7 fracc. IV y 8.1.9 inciso b fracc. IV).",
    firmas: ["Persona beneficiaria", "PROBOSQUE · Dirección de Restauración y Fomento Forestal"],
  },
};

export const clausulasDePrograma = (programa) => CLAUSULAS[normalizarProgramaId(programa)] ?? null;

// Arma las cláusulas numeradas del contrato. Devuelve una lista de párrafos.
// Si el programa no está en el catálogo, regresa null y el contrato usa el texto genérico.
export function clausulasDe(programa, ctx) {
  const c = clausulasDePrograma(programa);
  if (!c) return null;
  const obligaciones = c.obligaciones.map(([inciso, texto]) => `${inciso}) ${texto}`).join("; ");
  return [
    `PRIMERA. Objeto. ${c.objeto(ctx)}`,
    `SEGUNDA. Monto y entrega del apoyo. ${c.entrega(ctx)}`,
    `TERCERA. Obligaciones. La persona beneficiaria se obliga a cumplir este contrato y las Reglas de Operación, ` +
      `en particular a: ${obligaciones} (RO 8.1.7).`,
    `CUARTA. Seguimiento y comprobación. ${c.seguimiento}`,
    `QUINTA. Incumplimiento y sanciones. ${c.sanciones}`,
    `SEXTA. Reintegro de los recursos. ${c.reintegro}`,
    `SÉPTIMA. Conclusión. ${c.conclusion}`,
    `OCTAVA. Firma y vigencia. ${c.firma} Este contrato está vigente durante el ejercicio fiscal ${ctx.ejercicio}, ` +
      "a partir de su firma y hasta que se cumplan las obligaciones aquí pactadas.",
  ];
}

// Texto inicial del fundamento legal con los numerales de las RO del programa.
// La Unidad Jurídica puede editarlo antes de generar el contrato.
export function fundamentoDePrograma(programa, ejercicio) {
  const c = clausulasDePrograma(programa);
  if (!c) return null;
  return (
    `${c.ro} para el ejercicio fiscal ${ejercicio}, numerales 7 (apoyo y monto), 8.1.7 (obligaciones), 8.1.8 y ` +
    `8.1.9 (incumplimiento, sanciones y reintegro), 8.2 (graduación) y 10.1 (operación del programa), y su ` +
    `Convocatoria vigente. El contrato lo elabora la ${c.ejecutora} después de la aprobación del ${c.comite}.`
  );
}
