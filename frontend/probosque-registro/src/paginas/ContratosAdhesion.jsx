import { useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import { beneficiariosDe, documentoContrato, porConvocatoria } from "../utilidades/contratos";
import { descargarPdf, pdfComoArchivo } from "../utilidades/pdf";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import "./Listados.css"; // misma tabla que los listados del Comité
import "./Contratos.css";

// HU-2.7-01 · Contratos de adhesión (Comité de Admisión).
// Muestra las solicitudes aceptadas en ventanilla, con dictamen jurídico favorable y aprobadas en el
// listado definitivo. Cada una tiene un botón que genera su contrato en PDF y lo manda al correo del
// beneficiario junto con la notificación de que ya forma parte del programa.
export default function ContratosAdhesion() {
  const { solicitudes, convocatorias, contratos, cargando, enviarContrato } = useAlmacen();
  const [trabajando, setTrabajando] = useState(null); // id de la fila que está generando o enviando
  const [aviso, setAviso] = useState(null); // { texto, error }
  const [filtro, setFiltro] = useState(""); // id de la convocatoria elegida; "" = todas

  const todas = porConvocatoria(beneficiariosDe(convocatorias, solicitudes), convocatorias); // una sección por convocatoria
  // Si la convocatoria elegida ya no tiene beneficiarios (por ejemplo, se reabrió su listado), se muestran todas
  const elegido = todas.find((g) => String(g.convocatoria?.id ?? "") === filtro);
  const grupos = elegido ? [elegido] : todas;
  const filas = grupos.flatMap((g) => g.filas);
  const enviados = filas.filter((f) => f.envio).length;

  // El mismo modelo de documento sirve para descargar y para enviar: así lo que se ve es lo que llega
  // firmaComite: al generarlo, el Comité lo firma con la fecha y hora de ese momento
  const documentoDe = (f, firmaComite = new Date().toISOString()) =>
    documentoContrato(f, { convocatorias, contratos, hoy: hoyISO(), firmaComite });

  const ejecutar = async (f, accion) => {
    setTrabajando(f.id);
    setAviso(null);
    try {
      await accion();
    } catch (error) {
      setAviso({ texto: `${f.folioProyecto}: ${error.message}`, error: true });
    } finally {
      setTrabajando(null);
    }
  };

  const enviar = (f) =>
    ejecutar(f, async () => {
      const documento = documentoDe(f);
      const archivo = await pdfComoArchivo(documento);
      await enviarContrato(f.id, archivo, documento.folio, f.folioProyecto, documento);
      setAviso({
        texto: `${f.folioProyecto}: contrato ${documento.folio} firmado por el Comité y enviado a ${f.solicitud.correo} con la notificación de alta en el programa.`,
      });
    });

  if (cargando && convocatorias.length === 0) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando solicitudes...</p>;
  }

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Contratos de adhesión</h1>
      <p className="app-entrada">
        Solicitudes aceptadas en ventanilla, con dictamen jurídico favorable y aprobadas en el listado definitivo.
        Al generar el contrato se crea el PDF conforme a las Reglas de Operación del programa y se envía al correo
        del beneficiario, junto con la notificación de que ya forma parte del programa.
      </p>

      {aviso && (
        <p className={`app-aviso ${aviso.error ? "app-aviso--alerta" : ""}`} role="status">{aviso.texto}</p>
      )}

      {todas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay personas beneficiarias. Aparecen aquí cuando el Comité aprueba el listado definitivo de una
          convocatoria.
        </p>
      ) : (
        <>
          {todas.length > 1 && (
            <div className="li-controles">
              <div className="app-campo">
                <label htmlFor="co-convocatoria">Convocatoria</label>
                <select id="co-convocatoria" value={elegido ? filtro : ""} onChange={(e) => setFiltro(e.target.value)}>
                  <option value="">Todas las convocatorias</option>
                  {todas.map(({ convocatoria: c, filas: delGrupo }) => (
                    <option key={c?.id ?? "sin"} value={c?.id ?? ""} disabled={!c}>
                      {c
                        ? `${nombrePrograma(c.programa)} ${String(c.fechaApertura).slice(0, 4)} · desde el ${fechaLarga(c.fechaApertura)} (${delGrupo.length})`
                        : `Sin convocatoria (${delGrupo.length})`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <dl className="li-resumen co-resumen">
            <div><dt>Listas para contrato</dt><dd>{filas.length}</dd></div>
            <div><dt>Por enviar</dt><dd>{filas.length - enviados}</dd></div>
            <div className="li-resumen--disponible"><dt>Enviados</dt><dd>{enviados}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Requisitos cumplidos</th>
                  <th scope="col" className="li-numero">Monto del apoyo</th>
                  <th scope="col">Contrato</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              {grupos.map(({ convocatoria, filas: delGrupo }) => (
              <tbody key={convocatoria?.id ?? "sin-convocatoria"}>
                <tr className="co-grupo">
                  <th scope="colgroup" colSpan={6}>
                    {convocatoria
                      ? `${nombrePrograma(convocatoria.programa)} ${String(convocatoria.fechaApertura).slice(0, 4)}`
                      : "Sin convocatoria"}
                    {convocatoria && (
                      <small>
                        Convocatoria del {fechaLarga(convocatoria.fechaApertura)} al {fechaLarga(convocatoria.fechaClausura)} ·{" "}
                        {delGrupo.length} beneficiario(s), {delGrupo.filter((f) => f.envio).length} con contrato enviado
                      </small>
                    )}
                  </th>
                </tr>
                {delGrupo.map((f) => {
                  const ocupado = trabajando === f.id;
                  // HU-2.7-01: solo se envía el contrato que la Unidad Jurídica generó y validó
                  const validado = Boolean(contratos[f.id]?.validadoEl);
                  return (
                    <tr key={f.id}>
                      <td className="li-folio">
                        {f.folioProyecto}
                        <small>{f.folio}</small>
                      </td>
                      <td>
                        {f.nombre}
                        <small>{nombrePrograma(f.programa)} {f.ejercicio}</small>
                        <small>{f.solicitud.correo}</small>
                      </td>
                      <td>
                        <ul className="co-requisitos">
                          <li>Ventanilla: aceptada el {fechaLarga(f.fechas.ventanilla)}</li>
                          <li>Dictamen jurídico favorable: {fechaLarga(f.fechas.dictamen)}</li>
                          <li>Listado definitivo: {fechaLarga(f.fechas.listado)}</li>
                          <li>
                            {validado
                              ? `Contrato validado por Jurídica: ${fechaLarga(contratos[f.id].validadoEl)}`
                              : contratos[f.id]
                                ? "Falta que la Unidad Jurídica valide el contrato (pantalla Contratos)"
                                : "Falta que la Unidad Jurídica genere el contrato (pantalla Contratos)"}
                          </li>
                        </ul>
                      </td>
                      <td className="li-numero">{f.monto > 0 ? pesos(f.monto) : "Solo planta"}</td>
                      <td>
                        {f.firmaBeneficiario ? (
                          <span className="app-etiqueta">Firmado por la persona el {fechaLarga(f.firmaBeneficiario.fecha)}</span>
                        ) : f.envio ? (
                          <span className="app-etiqueta">Enviado el {fechaLarga(f.envio.fecha)}</span>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Sin enviar</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <div className="co-acciones">
                          <button
                            type="button"
                            className={`app-boton ${f.envio ? "" : "app-boton--primario"}`}
                            disabled={trabajando !== null || !validado}
                            title={validado ? undefined : "Primero la Unidad Jurídica genera y valida el contrato"}
                            aria-label={`Generar el contrato firmado de ${f.folioProyecto} y enviarlo`}
                            onClick={() => enviar(f)}
                          >
                            {ocupado ? "Enviando..." : f.envio ? "Reenviar contrato firmado" : "Generar contrato firmado"}
                          </button>
                          <button
                            type="button"
                            className="app-enlace"
                            disabled={trabajando !== null}
                            onClick={() => ejecutar(f, () => descargarPdf(documentoDe(f)))}
                          >
                            Descargar PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              ))}
            </table>
          </div>
        </>
      )}
    </div>
  );
}
