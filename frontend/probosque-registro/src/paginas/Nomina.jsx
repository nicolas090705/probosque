import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { nombrePrograma } from "../datos/catalogos";
import { puedeVerExpediente } from "../datos/usuarios";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { nombreSolicitante } from "../utilidades/resultados";
import { pesos } from "../utilidades/reglas";
import "./Listados.css";
import "./Nomina.css";

// Ministraciones vistas como una NÓMINA (HU-4.1-01 a 4.1-04): una fila por persona beneficiaria y una columna
// por ministración. Cada celda dice si ya se pagó (con su comprobante de transferencia) o en qué va.
// Abajo se suman las columnas: así el Comité y Finanzas ven cuánto se ha pagado y cuánto falta.
const ESTADO = { PROGRAMADA: "Programada", EN_TRAMITE: "En trámite", PAGADA: "Pagada" };

export default function Nomina() {
  const { solicitudes, leerMinistraciones } = useAlmacen();
  const conExpediente = puedeVerExpediente(useSesion().usuario); // la Presidencia ve la nómina pero no el expediente
  const [ministraciones, setMinistraciones] = useState(null);
  const [programa, setPrograma] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    leerMinistraciones().then(setMinistraciones).catch((e) => (setMinistraciones([]), setError(e.message)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (ministraciones === null) return <p className="app-aviso app-aviso--suelto" role="status">Cargando la nómina...</p>;

  // Agrupar por solicitud: { solicitud, filas: [m1, m2, ...] } (como un GROUP BY)
  const grupos = Object.values(
    ministraciones.reduce((acc, m) => {
      (acc[m.solicitud] ??= { solicitud: solicitudes.find((s) => s.id === m.solicitud), pagos: [] }).pagos.push(m);
      return acc;
    }, {})
  )
    .filter((g) => !programa || g.solicitud?.programa === programa)
    .sort((a, b) => String(a.pagos[0].folioProyecto).localeCompare(String(b.pagos[0].folioProyecto)));
  const columnas = Math.max(0, ...grupos.map((g) => g.pagos.length));
  const programas = [...new Set(ministraciones.map((m) => solicitudes.find((s) => s.id === m.solicitud)?.programa).filter(Boolean))];

  const pagadoDe = (lista) => lista.filter((m) => m.estado === "PAGADA").reduce((t, m) => t + (m.importe ?? m.monto), 0);
  const todas = grupos.flatMap((g) => g.pagos);
  const total = todas.reduce((t, m) => t + m.monto, 0);
  const pagado = pagadoDe(todas);

  // CSV para abrir en Excel (con BOM para que respete los acentos)
  const exportar = () => {
    const encabezado = ["Folio de proyecto", "Beneficiario", "Programa", ...Array.from({ length: columnas }, (_, i) => `Ministracion ${i + 1}`), "Pagado", "Total"];
    const filas = grupos.map((g) => [
      g.pagos[0].folioProyecto, g.solicitud ? nombreSolicitante(g.solicitud) : g.pagos[0].folio, nombrePrograma(g.solicitud?.programa ?? ""),
      ...Array.from({ length: columnas }, (_, i) => (g.pagos[i] ? `${g.pagos[i].monto} ${ESTADO[g.pagos[i].estado]}` : "")),
      pagadoDe(g.pagos), g.pagos.reduce((t, m) => t + m.monto, 0),
    ]);
    const texto = [encabezado, ...filas].map((f) => f.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\n");
    const enlace = document.createElement("a");
    enlace.href = URL.createObjectURL(new Blob(["﻿" + texto], { type: "text/csv" }));
    enlace.download = "nomina-ministraciones.csv";
    enlace.click();
  };

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Nómina de ministraciones</h1>
      <p className="app-entrada">
        Cada fila es una persona beneficiaria y cada columna una ministración. En verde lo pagado, con su comprobante de
        transferencia; abajo, cuánto se lleva pagado por ministración.
      </p>
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

      <dl className="li-resumen co-resumen">
        <div><dt>Personas en nómina</dt><dd>{grupos.length}</dd></div>
        <div className="li-resumen--disponible"><dt>Pagado de {pesos(total)}</dt><dd>{pesos(pagado)}</dd></div>
        <div><dt>Por pagar</dt><dd>{pesos(total - pagado)}</dd></div>
      </dl>

      <div className="no-filtros">
        <div className="app-campo">
          <label htmlFor="no-programa">Programa</label>
          <select id="no-programa" value={programa} onChange={(e) => setPrograma(e.target.value)}>
            <option value="">Todos</option>
            {programas.map((p) => <option key={p} value={p}>{nombrePrograma(p)}</option>)}
          </select>
        </div>
        <button type="button" className="app-boton" onClick={exportar} disabled={grupos.length === 0}>Exportar (CSV)</button>
      </div>

      {grupos.length === 0 ? (
        <p className="app-vacio">Todavía no hay ministraciones asignadas.</p>
      ) : (
        <div className="li-tabla-caja">
          <table className="li-tabla no-tabla">
            <thead>
              <tr>
                <th scope="col">Beneficiario</th>
                {Array.from({ length: columnas }, (_, i) => <th key={i} scope="col" className="li-numero">Ministración {i + 1}</th>)}
                <th scope="col" className="li-numero">Pagado / total</th>
              </tr>
            </thead>
            <tbody>
              {grupos.map((g) => (
                <tr key={g.pagos[0].solicitud}>
                  <td className="li-folio">
                    {conExpediente ? <Link to={`/expediente/${g.pagos[0].folio}`}>{g.pagos[0].folioProyecto}</Link> : g.pagos[0].folioProyecto}
                    <small>{g.solicitud ? nombreSolicitante(g.solicitud) : g.pagos[0].folio} · {nombrePrograma(g.solicitud?.programa ?? "")}</small>
                  </td>
                  {Array.from({ length: columnas }, (_, i) => {
                    const m = g.pagos[i];
                    if (!m) return <td key={i} className="no-celda">—</td>;
                    return (
                      <td key={i} className={`li-numero no-celda no-celda--${m.estado.toLowerCase()}`}>
                        {pesos(m.monto)}
                        <small>
                          {m.estado === "PAGADA" && m.comprobanteUrl ? (
                            <a href={m.comprobanteUrl} target="_blank" rel="noreferrer">Pagada · comprobante</a>
                          ) : ESTADO[m.estado]}
                        </small>
                      </td>
                    );
                  })}
                  <td className="li-numero">
                    {pesos(pagadoDe(g.pagos))}<small>de {pesos(g.pagos.reduce((t, m) => t + m.monto, 0))}</small>
                  </td>
                </tr>
              ))}
              <tr className="li-total">
                <th scope="row">Pagado por ministración</th>
                {Array.from({ length: columnas }, (_, i) => (
                  <td key={i} className="li-numero">{pesos(pagadoDe(grupos.map((g) => g.pagos[i]).filter(Boolean)))}</td>
                ))}
                <td className="li-numero">{pesos(pagado)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
