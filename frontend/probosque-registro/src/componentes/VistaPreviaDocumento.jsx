import { useState } from "react";
import MapaPredio from "./MapaPredio";
import { esArchivoGeografico } from "../utilidades/nombresDocumentos";

// Vista previa de un documento del expediente, en el mismo renglón donde se coteja (Ventanilla, Unidad Jurídica):
//   · PDF: se abre y se cierra con un botón (uno a la vez: abierto / onAlternar los controla la pantalla)
//   · Archivo del polígono (GeoJSON, KML, KMZ o Shapefile en .zip): el mapa con el polígono que Django leyó de
//     ese archivo y guardó en PostGIS (Solicitud.poligono). Se muestra abierto para revisarlo antes de aceptarlo.
// mapa: props extra para MapaPredio (alto, delegacionResaltada...) · nota: texto encima del mapa
const extension = (nombre = "") => nombre.toLowerCase().split(".").pop();

export default function VistaPreviaDocumento({ doc, poligono, abierto, onAlternar, prefijo, mapa = {}, nota = null }) {
  const [verMapa, setVerMapa] = useState(true);

  if (esArchivoGeografico(doc)) {
    const id = `${prefijo}-mapa-${doc.id}`;
    return (
      <div className="ps-vista-pdf">
        <button type="button" className="ps-vista-pdf-boton" aria-expanded={verMapa} aria-controls={id}
                onClick={() => setVerMapa((v) => !v)}>
          {verMapa ? "Ocultar mapa del polígono" : "Ver mapa del polígono"}
        </button>
        {verMapa && (
          <div id={id} className="ps-vista-mapa">
            {nota}
            {poligono ? (
              <MapaPredio poligono={poligono} {...mapa} />
            ) : (
              <p className="ps-plazo">No se pudo leer un polígono de este archivo. Ábrelo para revisarlo.</p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (extension(doc.nombre) !== "pdf") return null;
  const id = `${prefijo}-pdf-${doc.id}`;
  return (
    <div className="ps-vista-pdf">
      <button type="button" className="ps-vista-pdf-boton" aria-expanded={abierto} aria-controls={id} onClick={onAlternar}>
        {abierto ? "Cerrar vista previa" : "Previsualizar PDF"}
      </button>
      {abierto && <iframe id={id} className="ps-pdf" src={doc.url} title={`Vista previa de ${doc.nombre}`} />}
    </div>
  );
}
