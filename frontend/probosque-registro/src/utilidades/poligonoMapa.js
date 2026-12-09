// HU-2.2-01 · Lógica del trazo de la poligonal en el mapa (sin Leaflet, para poder probarla).
// Un punto es [latitud, longitud], como los usa Leaflet. GeoJSON los guarda al revés: [longitud, latitud].

// Puntos del primer polígono de un GeoJSON (Polygon o MultiPolygon), sin repetir el último (que cierra el anillo)
export function puntosDe(geojson) {
  if (!geojson) return [];
  const anillo =
    geojson.type === "MultiPolygon" ? geojson.coordinates?.[0]?.[0]
    : geojson.type === "Polygon" ? geojson.coordinates?.[0]
    : null;
  if (!anillo) return [];
  const puntos = anillo.map(([lon, lat]) => [lat, lon]);
  const [primero, ultimo] = [puntos[0], puntos[puntos.length - 1]];
  if (puntos.length > 1 && primero[0] === ultimo[0] && primero[1] === ultimo[1]) puntos.pop();
  return puntos;
}

// Distancia al cuadrado de un punto p al segmento a-b (en grados: alcanza para elegir el lado más cercano)
function distancia2(p, a, b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const largo2 = dx * dx + dy * dy;
  const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / largo2));
  const [x, y] = [a[0] + t * dx, a[1] + t * dy];
  return (p[0] - x) ** 2 + (p[1] - y) ** 2;
}

// Agrega un punto en el lado del polígono más cercano, para que la figura no se cruce
export function insertarPunto(puntos, nuevo) {
  if (puntos.length < 3) return [...puntos, nuevo];
  let mejor = 0;
  let menor = Infinity;
  puntos.forEach((a, i) => {
    const d = distancia2(nuevo, a, puntos[(i + 1) % puntos.length]);
    if (d < menor) [menor, mejor] = [d, i];
  });
  return [...puntos.slice(0, mejor + 1), nuevo, ...puntos.slice(mejor + 1)];
}

// GeoJSON listo para mandarse a Django como si fuera un archivo subido (null si faltan puntos)
export function geojsonDe(puntos) {
  if (puntos.length < 3) return null;
  const anillo = [...puntos, puntos[0]].map(([lat, lon]) => [Number(lon.toFixed(7)), Number(lat.toFixed(7))]);
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { origen: "Trazado en el mapa por la Delegación Regional" },
      geometry: { type: "Polygon", coordinates: [anillo] } }],
  };
}
