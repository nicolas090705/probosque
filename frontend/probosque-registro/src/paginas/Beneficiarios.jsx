import { useState } from "react";
import DocumentosExpediente from "../componentes/DocumentosExpediente";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe } from "../utilidades/contratos";
import { fechaLarga, pesos } from "../utilidades/reglas";
import "./Listados.css"; // misma tabla que los listados del Comité
import "./Resultados.css"; // mismos filtros que Resultados
import "./Contratos.css"; // panel .co-editor

// HU-2.5-01 · Padrón de personas beneficiarias (Comité de Admisión y Dirección General).
// Lista las solicitudes en estado BENEFICIARIO: las que el Comité aprobó en el listado definitivo.
// Los datos salen de la base (folio de proyecto, monto y fecha de aprobación), no del navegador.
export default function Beneficiarios() {
  const { solicitudes, convocatorias, cargando } = useAlmacen();
  const [programa, setPrograma] = useState("");
  const [texto, setTexto] = useState("");
  const [abierta, setAbierta] = useState(null); // id de la persona cuyo expediente se está viendo

  const todas = beneficiariosDe(convocatorias, solicitudes);
  const buscado = texto.trim().toLowerCase();
  const filas = todas.filter(
    (f) =>
      (!programa || f.programa === programa) &&
      (!buscado || [f.folio, f.folioProyecto, f.nombre].some((v) => v?.toLowerCase().includes(buscado)))
  );
  const filaAbierta = todas.find((f) => f.id === abierta);
  const montoTotal = filas.reduce((suma, f) => suma + (Number(f.monto) || 0), 0);
  const conContrato = filas.filter((f) => f.envio).length;
  const programas = [...new Set(todas.map((f) => f.programa))];

  if (cargando && convocatorias.length === 0) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando beneficiarios...</p>;
  }

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Personas beneficiarias</h1>
      <p className="app-entrada">
        Solicitudes que el Comité de Admisión y Seguimiento aprobó en el listado definitivo. Cada una tiene folio
        de proyecto y el monto del apoyo aprobado.
      </p>

      <dl className="li-resumen re-resumen" aria-live="polite">
        <div><dt>Beneficiarios</dt><dd>{filas.length}</dd></div>
        <div className="li-resumen--disponible"><dt>Monto aprobado</dt><dd>{pesos(montoTotal)}</dd></div>
        <div><dt>Con contrato enviado</dt><dd>{conContrato}</dd></div>
        <div><dt>Sin contrato</dt><dd>{filas.length - conContrato}</dd></div>
      </dl>

      <div className="re-filtros">
        <div className="app-campo">
          <label htmlFor="be-programa">Programa</label>
          <select id="be-programa" value={programa} onChange={(e) => setPrograma(e.target.value)}>
            <option value="">Todos los programas</option>
            {programas.map((p) => (
              <option key={p} value={p}>{nombrePrograma(p)}</option>
            ))}
          </select>
        </div>
        <div className="app-campo">
          <label htmlFor="be-texto">Buscar</label>
          <input
            id="be-texto"
            type="search"
            placeholder="Folio, folio de proyecto o nombre"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
        </div>
      </div>

      {filas.length === 0 ? (
        <p className="app-vacio">
          {todas.length === 0
            ? "Todavía no hay personas beneficiarias. Aparecen cuando el Comité aprueba el listado definitivo de una convocatoria."
            : "Ninguna persona beneficiaria coincide con los filtros."}
        </p>
      ) : (
        <>
        {filaAbierta && (
          <section className="app-panel co-editor" aria-labelledby="be-expediente">
            <header className="co-encabezado">
              <div>
                <h2 id="be-expediente">Expediente de la persona beneficiaria</h2>
                <p className="co-folio">{filaAbierta.folioProyecto} · {filaAbierta.nombre} · {nombrePrograma(filaAbierta.programa)}</p>
              </div>
              <button type="button" className="app-boton" onClick={() => setAbierta(null)}>Cerrar expediente</button>
            </header>
            <DocumentosExpediente solicitud={filaAbierta.solicitud} />
          </section>
        )}
        <div className="li-tabla-caja">
          <table className="li-tabla">
            <thead>
              <tr>
                <th scope="col">Folio de proyecto</th>
                <th scope="col">Beneficiario</th>
                <th scope="col">Programa</th>
                <th scope="col">Delegación</th>
                <th scope="col">Aprobado el</th>
                <th scope="col" className="li-numero">Monto aprobado</th>
                <th scope="col">Contrato de adhesión</th>
                <th scope="col">Expediente</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id}>
                  <td className="li-folio">
                    {f.folioProyecto}
                    <small>{f.folio}</small>
                  </td>
                  <td>
                    {f.nombre}
                    {f.municipio && <small>{f.municipio}</small>}
                  </td>
                  <td>{nombrePrograma(f.programa)} {f.ejercicio}</td>
                  <td>{f.delegacion}</td>
                  <td>{fechaLarga(f.fecha)}</td>
                  <td className="li-numero">{f.monto > 0 ? pesos(f.monto) : "Solo planta"}</td>
                  <td>
                    {f.envio ? (
                      <span className="app-etiqueta">Enviado el {fechaLarga(f.envio.fecha)}</span>
                    ) : (
                      <span className="app-etiqueta app-etiqueta--cerrada">Sin enviar</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="app-boton"
                      aria-pressed={abierta === f.id}
                      onClick={() => {
                        setAbierta(f.id);
                        window.scrollTo({ top: 0, behavior: "smooth" }); // el panel se abre arriba de la tabla
                      }}
                    >
                      Ver documentos
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
