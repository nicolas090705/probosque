import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { pesos } from "../utilidades/reglas";
import "./Listados.css";

// HU-2.6-01 Publicación de resultados: lista oficial de proyectos aprobados por el Comité.
// Es pública (sin sesión) y por eso solo muestra el folio del proyecto, el programa, el municipio y el monto:
// ningún nombre, correo, CURP ni CLABE (los datos personales no se publican).
export default function ListaOficial() {
  const { leerListaOficial } = useAlmacen();
  const [filas, setFilas] = useState(null);
  const [programa, setPrograma] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    leerListaOficial().then(setFilas).catch((e) => (setFilas([]), setError(e.message)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (filas === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando la lista oficial...</p>;

  const programas = [...new Map(filas.map((f) => [f.clave, f.programa])).entries()];
  const visibles = programa ? filas.filter((f) => f.clave === programa) : filas;
  const total = visibles.reduce((t, f) => t + Number(f.monto ?? 0), 0);

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Lista oficial de resultados</h1>
      <p className="app-entrada">
        Proyectos aprobados por el Comité de cada programa. Busca tu <strong>folio de proyecto</strong>; por
        protección de datos personales no se publican nombres.
      </p>
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

      <div className="app-campo" style={{ maxWidth: "22rem" }}>
        <label htmlFor="lo-programa">Programa</label>
        <select id="lo-programa" value={programa} onChange={(e) => setPrograma(e.target.value)}>
          <option value="">Todos</option>
          {programas.map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
        </select>
      </div>

      {visibles.length === 0 ? (
        <p className="app-vacio">Todavía no hay resultados publicados.</p>
      ) : (
        <div className="li-tabla-caja">
          <table className="li-tabla">
            <thead>
              <tr>
                <th scope="col">Folio de proyecto</th>
                <th scope="col">Programa</th>
                <th scope="col">Ejercicio</th>
                <th scope="col">Municipio</th>
                <th scope="col">Delegación</th>
                <th scope="col" className="li-numero">Monto aprobado</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.folioProyecto}>
                  <td className="li-folio">{f.folioProyecto}</td>
                  <td>{f.programa}</td>
                  <td>{f.ejercicio}</td>
                  <td>{f.municipio || "—"}</td>
                  <td>{f.delegacion || "—"}</td>
                  <td className="li-numero">{pesos(Number(f.monto ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fo-nota">{visibles.length} proyecto(s) · {pesos(total)} en total.</p>
        </div>
      )}
    </div>
  );
}
