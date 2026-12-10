import { useState } from "react";
import { Link } from "react-router-dom";
import { ETIQUETA_ESTADO, nombrePrograma } from "../datos/catalogos";
import { NOMBRE_ROL } from "../datos/usuarios";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { expedientesVisibles } from "../utilidades/expedientes";
import { fechaLarga } from "../utilidades/reglas";
import { nombreSolicitante } from "../utilidades/resultados";
import "./Listados.css"; // misma tabla que los listados del Comité
import "./Resultados.css"; // mismos filtros que Resultados

// Consulta de expedientes para todos los roles que agregan algo al expediente (ROLES_EXPEDIENTE).
// Cada fila abre la carpeta completa (/expediente/:folio), que se llena conforme avanza el trámite.
// Analogía con Express: GET /expedientes?texto=&programa=&estado= que regresa la lista y enlaza al detalle.
export default function Expedientes() {
  const { solicitudes, cargando, recargar } = useAlmacen();
  const { usuario } = useSesion();
  const [filtros, setFiltros] = useState({ texto: "", programa: "", estado: "" });
  const cambiar = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));

  if (cargando && solicitudes.length === 0) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes...</p>;
  }

  const suyas = expedientesVisibles(solicitudes, usuario);
  const filas = expedientesVisibles(solicitudes, usuario, filtros);
  const programas = [...new Set(suyas.map((s) => s.programa))];
  const estados = [...new Set(suyas.map((s) => s.estado))];

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Expedientes</h1>
      <p className="app-entrada">
        Consulta el expediente completo de cualquier solicitud: documentos, dictámenes, contrato, pagos, seguimiento e
        historial. Se va llenando conforme avanza el trámite.
        {usuario?.delegacion && ` Como ${NOMBRE_ROL[usuario.rol]}, ves los de la delegación ${usuario.delegacion}.`}
      </p>

      <div className="re-filtros">
        <div className="app-campo">
          <label htmlFor="ex-texto">Buscar</label>
          <input id="ex-texto" type="search" value={filtros.texto} onChange={cambiar("texto")}
            placeholder="Folio, nombre, municipio o correo" />
        </div>
        <div className="app-campo">
          <label htmlFor="ex-programa">Programa</label>
          <select id="ex-programa" value={filtros.programa} onChange={cambiar("programa")}>
            <option value="">Todos los programas</option>
            {programas.map((p) => <option key={p} value={p}>{nombrePrograma(p)}</option>)}
          </select>
        </div>
        <div className="app-campo">
          <label htmlFor="ex-estado">Estado</label>
          <select id="ex-estado" value={filtros.estado} onChange={cambiar("estado")}>
            <option value="">Todos los estados</option>
            {estados.map((e) => <option key={e} value={e}>{ETIQUETA_ESTADO[e] ?? e}</option>)}
          </select>
        </div>
        <button type="button" className="app-boton" onClick={recargar}>Actualizar</button>
      </div>

      <p className="fo-nota" aria-live="polite">{filas.length} de {suyas.length} expedientes</p>

      {filas.length === 0 ? (
        <p className="app-vacio">No hay expedientes con esos filtros.</p>
      ) : (
        <table className="li-tabla">
          <thead>
            <tr>
              <th scope="col">Folio</th>
              <th scope="col">Solicitante</th>
              <th scope="col">Programa</th>
              <th scope="col">Municipio</th>
              <th scope="col">Registrada</th>
              <th scope="col">Estado</th>
              <th scope="col">Expediente</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((s) => (
              <tr key={s.id}>
                <td>{s.folio}{s.folioProyecto && <small>Proyecto {s.folioProyecto}</small>}</td>
                <td>{nombreSolicitante(s)}</td>
                <td>{nombrePrograma(s.programa)}</td>
                <td>{s.municipio}</td>
                <td>{fechaLarga(s.registradaEl)}</td>
                <td>{ETIQUETA_ESTADO[s.estado] ?? s.estado}</td>
                <td><Link to={`/expediente/${s.folio}`}>Abrir</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
