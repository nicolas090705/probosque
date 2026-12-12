import { formularioDePrograma } from "../datos/camposFormulario";

// Cada documento se nombra con el requisito al que se subió y el folio de la solicitud:
//   campo "1. Identificación oficial vigente con fotografía (si no trae domicilio...)" + PEG-2026-0001 + .pdf
//   → "Identificación oficial vigente con fotografía PEG-2026-0001.pdf"
// Se usa al subir (así se guarda en Django y se descarga con ese nombre) y al mostrar (así también los
// documentos que se subieron antes de este cambio se ven con su requisito).

const LARGO_MAXIMO = 70; // Django guarda la ruta completa en 100 caracteres: se deja espacio para carpeta y folio

// Quita la numeración del formato ("1. ", "10 a) ", "10 d) / 12. ") y la aclaración entre paréntesis
export function etiquetaCorta(etiqueta) {
  let texto = String(etiqueta ?? "")
    .replace(/^\d+\s*(?:[a-z]\))?(?:\s*\/\s*\d+)?\.?\s*/i, "")
    .replace(/\s*\(.*$/, "")
    .trim();
  if (texto.length > LARGO_MAXIMO) {
    texto = texto.slice(0, LARGO_MAXIMO).replace(/\s+\S*$/, ""); // corta en la última palabra completa
  }
  return texto;
}

// Etiqueta del campo de archivo (tipo = id del campo) en el formulario del programa; si no existe, el id
// Documentos que genera el sistema (no son un campo del formulario)
const DOCUMENTOS_DEL_SISTEMA = { registroDatos: "Registro de datos de la solicitud" };

export function etiquetaDeDocumento(programa, tipo) {
  if (DOCUMENTOS_DEL_SISTEMA[tipo]) return DOCUMENTOS_DEL_SISTEMA[tipo];
  const campo = formularioDePrograma(programa)?.campos.find((c) => c.id === tipo);
  return etiquetaCorta(campo?.etiqueta) || tipo;
}

const extension = (nombre) => {
  const punto = String(nombre ?? "").lastIndexOf(".");
  return punto > 0 ? String(nombre).slice(punto).toLowerCase() : "";
};

// numero: 2, 3... cuando el mismo requisito trae varios archivos
export function nombreDocumento({ programa, tipo, folio, original, numero = 1 }) {
  const partes = [etiquetaDeDocumento(programa, tipo), folio, numero > 1 ? `(${numero})` : ""];
  return partes.filter(Boolean).join(" ") + extension(original);
}

// File con el nombre nuevo (el contenido es el mismo)
export const renombrarArchivo = (archivo, datos) =>
  new File([archivo], nombreDocumento({ ...datos, original: archivo.name }), { type: archivo.type });

// ¿Es el archivo del polígono del predio? (GeoJSON, KML, KMZ o Shapefile en .zip). En el cotejo se previsualiza
// como mapa en vez de PDF (componentes/VistaPreviaDocumento.jsx).
const TIPO_POLIGONO = "validacionSig"; // igual que Documento.TIPO_POLIGONO en Django
const EXTENSIONES_GEO = ["geojson", "json", "kml", "kmz", "zip"];
export const esArchivoGeografico = (doc) =>
  doc.tipo === TIPO_POLIGONO ||
  EXTENSIONES_GEO.includes(String(doc.nombreOriginal || doc.nombre || "").toLowerCase().split(".").pop());
