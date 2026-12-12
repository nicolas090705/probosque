// HU-2.2-01 · El personal técnico de la Delegación Regional traza la poligonal sobre la imagen de satélite.
// Parte del polígono que declaró el solicitante (verde) y lo ajusta (naranja):
//   · arrastra un punto para moverlo · clic en el mapa agrega un punto en el lado más cercano
//   · clic sobre un punto lo quita  · "Agregar mi ubicación" usa el GPS del celular, parado en cada esquina
// El resultado se entrega como un archivo GeoJSON, igual que si lo hubiera subido: Django no cambia.
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { geojsonDe, insertarPunto, puntosDe } from "../utilidades/poligonoMapa";
import "./MapaPredio.css";

const VERTICE = L.divIcon({ className: "ep-vertice", iconSize: [16, 16] });

export default function EditorPoligono({ base, onCambiar, alto = 380 }) {
  const contenedor = useRef(null);
  const mapa = useRef(null);
  const capaTrazo = useRef(null);
  const [puntos, setPuntos] = useState(() => puntosDe(base?.coordinates ? base : null));
  const [avisoGps, setAvisoGps] = useState("");

  // 1) El mapa se crea una sola vez: satélite + polígono del solicitante como referencia
  useEffect(() => {
    const m = L.map(contenedor.current, { scrollWheelZoom: false, doubleClickZoom: false });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "Imagen &copy; Esri",
    }).addTo(m);
    if (base) {
      const declarado = L.geoJSON(base, {
        style: { color: "#16a34a", weight: 2, fillOpacity: 0.15 },
        interactive: false,
      }).addTo(m);
      m.fitBounds(declarado.getBounds(), { padding: [24, 24] });
    } else {
      m.setView([19.35, -99.6], 9); // Estado de México
    }
    m.on("click", (e) => setPuntos((actuales) => insertarPunto(actuales, [e.latlng.lat, e.latlng.lng])));
    capaTrazo.current = L.layerGroup().addTo(m);
    mapa.current = m;
    return () => m.remove();
  }, [base]);

  // 2) Cada vez que cambian los puntos se redibuja el trazo y se avisa al formulario
  useEffect(() => {
    const capa = capaTrazo.current;
    if (!capa) return;
    capa.clearLayers();
    if (puntos.length >= 2) {
      L.polygon(puntos, { color: "#ea580c", weight: 3, fillColor: "#fdba74", fillOpacity: 0.35, interactive: false })
        .addTo(capa);
    }
    puntos.forEach((p, i) => {
      L.marker(p, { icon: VERTICE, draggable: true, title: `Punto ${i + 1}: clic para quitarlo` })
        .on("dragend", (e) => {
          const { lat, lng } = e.target.getLatLng();
          setPuntos((actuales) => actuales.map((q, j) => (j === i ? [lat, lng] : q)));
        })
        .on("click", () => setPuntos((actuales) => actuales.filter((_, j) => j !== i)))
        .addTo(capa);
    });
    const geojson = geojsonDe(puntos);
    onCambiar(geojson
      ? new File([JSON.stringify(geojson)], "poligonal_trazada_en_campo.geojson", { type: "application/geo+json" })
      : null);
  }, [puntos, onCambiar]);

  const agregarMiUbicacion = () => {
    if (!navigator.geolocation) {
      setAvisoGps("Este navegador no tiene GPS. Haz clic en el mapa para agregar el punto.");
      return;
    }
    setAvisoGps("Buscando tu ubicación…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const punto = [coords.latitude, coords.longitude];
        setPuntos((actuales) => insertarPunto(actuales, punto));
        mapa.current?.panTo(punto);
        setAvisoGps(`Punto agregado (precisión de ±${Math.round(coords.accuracy)} m).`);
      },
      () => setAvisoGps("No se pudo leer el GPS. Revisa el permiso de ubicación o haz clic en el mapa."),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  return (
    <div className="ep">
      <div className="ep-botones">
        <button type="button" className="ps-boton" onClick={agregarMiUbicacion}>Agregar mi ubicación (GPS)</button>
        <button type="button" className="ps-boton" onClick={() => setPuntos((a) => a.slice(0, -1))} disabled={!puntos.length}>
          Quitar el último punto
        </button>
        <button type="button" className="ps-boton" onClick={() => setPuntos(puntosDe(base))} disabled={!base}>
          Volver al del solicitante
        </button>
        <button type="button" className="ps-boton" onClick={() => setPuntos([])} disabled={!puntos.length}>
          Empezar de cero
        </button>
      </div>
      <div ref={contenedor} className="mapa-predio" style={{ height: alto }} role="application"
        aria-label="Mapa para trazar la poligonal del predio" />
      <ul className="mapa-leyenda">
        <li><span className="mapa-leyenda-color" style={{ background: "#86efac" }} />Declarado por el solicitante</li>
        <li><span className="mapa-leyenda-color" style={{ background: "#fdba74", outline: "2px solid #ea580c" }} />
          Trazado en campo ({puntos.length} {puntos.length === 1 ? "punto" : "puntos"})</li>
      </ul>
      <p className="fo-nota" aria-live="polite">
        {avisoGps || (puntos.length < 3
          ? "Faltan puntos: el polígono necesita al menos 3."
          : "Arrastra un punto para moverlo, haz clic en el mapa para agregar uno o clic sobre un punto para quitarlo.")}
      </p>
    </div>
  );
}
