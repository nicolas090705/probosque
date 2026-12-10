import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import DocumentoOficial from "../componentes/DocumentoOficial";
import { nombrePrograma } from "../datos/catalogos";
import { useAlmacen } from "../estado/Almacen";
import {
  ESTADO_CONTRATO,
  ETIQUETA_CONTRATO,
  estadoContrato,
  fundamentoPorOmision,
  numeroContrato,
  TONO_CONTRATO,
  validarContrato,
} from "../utilidades/contratos";
import { contratoDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import { avisoPtrfi, documentoPtrfi } from "../utilidades/restauracion";
import { RESULTADO_FINAL, resultadosDe, superficieSolicitada } from "../utilidades/resultados";
import "./Listados.css"; // misma tabla que los listados del Comité
import "./Contratos.css";

const Etiqueta = ({ contrato }) => {
  const estado = estadoContrato(contrato);
  return <span className={`app-etiqueta ${TONO_CONTRATO[estado] ?? ""}`}>{ETIQUETA_CONTRATO[estado]}</span>;
};

// Un contrato: la Unidad Jurídica captura la superficie aprobada y el fundamento legal,
// genera el contrato con la plantilla, lo revisa en pantalla y lo valida.
function EditorContrato({ resultado, solicitud, convocatoria, guardado, onGenerar, onValidar, onVolver }) {
  const { superficieVerificada } = useAlmacen();
  const solicitada = superficieSolicitada(solicitud);
  const [datos, setDatos] = useState({
    superficie: guardado?.superficie ?? (solicitada ?? ""),
    fundamento: guardado?.fundamento ?? fundamentoPorOmision(resultado.programa, resultado.ejercicio),
  });
  // RHF (RO 8.1.7 g): el contrato asienta la superficie verificada en campo por la Delegación, no la solicitada.
  // Se propone esa cifra mientras Jurídica no haya escrito otra ni haya un contrato guardado.
  const rhf = resultado.programa === "restauracion";
  const [verificada, setVerificada] = useState(null);
  useEffect(() => {
    if (!rhf) return undefined;
    let vigente = true;
    superficieVerificada(solicitud.id)
      .then((ha) => {
        if (!vigente || !ha) return;
        setVerificada(ha);
        setDatos((antes) =>
          guardado || String(antes.superficie) !== String(solicitada ?? "") ? antes : { ...antes, superficie: ha }
        );
      })
      .catch(() => {}); // sin diagnóstico se queda la superficie solicitada y Django explica lo que falte
    return () => {
      vigente = false;
    };
  }, [rhf, solicitud.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [errores, setErrores] = useState({});
  const [aviso, setAviso] = useState("");
  const [descargando, setDescargando] = useState(false);
  const [guardando, setGuardando] = useState(false);

  // Las tres acciones van a la base de datos: si Django rechaza algo, se muestra su mensaje
  const enBase = async (accion, exito) => {
    setGuardando(true);
    setAviso("");
    try {
      await accion();
      setAviso(exito);
    } catch (error) {
      setAviso(`No se guardó: ${error.message}`);
    } finally {
      setGuardando(false);
    }
  };

  const estado = estadoContrato(guardado);
  const validado = estado === ESTADO_CONTRATO.VALIDADO;
  // Si se editó algo después de generar, hay que volver a generar antes de validar
  const sinGuardar =
    Boolean(guardado) &&
    (String(datos.superficie) !== String(guardado.superficie) || datos.fundamento !== guardado.fundamento);

  const cambiar = (campo, valor) => {
    setDatos((antes) => ({ ...antes, [campo]: valor }));
    setAviso("");
  };

  const generar = () => {
    const encontrados = validarContrato(datos, solicitada);
    setErrores(encontrados);
    if (Object.keys(encontrados).length) return;
    enBase(
      () => onGenerar({ superficie: Number(datos.superficie), fundamento: datos.fundamento.trim() }),
      "Contrato generado con la plantilla. Revísalo y valídalo para enviarlo a formalización."
    );
  };

  const validar = () => {
    if (!window.confirm("¿Validar el contrato? Quedará listo para su formalización y ya no se podrá editar.")) return;
    enBase(() => onValidar(true), "");
  };

  const quitarValidacion = () => {
    if (!window.confirm("¿Quitar la validación para corregir el contrato?")) return;
    enBase(() => onValidar(false), "");
  };

  // El número sale siempre del folio de proyecto vigente (si el Comité reabre el listado, puede cambiar)
  const documento = guardado
    ? contratoDe({
        solicitud,
        convocatoria,
        resultado,
        contrato: { ...guardado, numero: numeroContrato(resultado.folioProyecto) },
      })
    : null;

  const descargar = async () => {
    setDescargando(true);
    try {
      await descargarPdf(documento);
    } catch (e) {
      setAviso(`No se pudo generar el PDF: ${e.message}`);
    } finally {
      setDescargando(false);
    }
  };

  return (
    <>
      <div className="doc-barra">
        <button type="button" className="app-enlace" onClick={onVolver}>← Volver a los contratos</button>
        {documento && (
          <div className="doc-barra-acciones">
            <button type="button" className="app-boton" onClick={() => window.print()}>Imprimir</button>
            <button type="button" className="app-boton" disabled={descargando} onClick={descargar}>
              {descargando ? "Generando PDF..." : "Descargar PDF"}
            </button>
          </div>
        )}
      </div>

      <section className="app-panel co-editor">
        <header className="co-encabezado">
          <div>
            <p className="co-folio">{resultado.folioProyecto} · expediente {resultado.folio}</p>
            <h2>{resultado.nombre}</h2>
          </div>
          <Etiqueta contrato={guardado} />
        </header>

        <dl className="app-datos">
          <dt>Programa</dt>
          <dd>{nombrePrograma(resultado.programa)} {resultado.ejercicio}</dd>
          <dt>Monto aprobado por el Comité</dt>
          <dd>{resultado.monto > 0 ? pesos(resultado.monto) : "Apoyo en especie (solo planta)"}</dd>
          <dt>Superficie solicitada</dt>
          <dd>{solicitada ? `${solicitada} ha` : "No capturada en la solicitud"}</dd>
          {verificada !== null && (
            <>
              <dt>Superficie verificada en campo</dt>
              <dd>{verificada} ha (la que se asienta en el contrato, RO RHF 8.1.7 g)</dd>
            </>
          )}
        </dl>

        {/* RO RHF 8.1.1.2: con la superficie de Restauración Forestal Integral ajustada, el contrato se elabora con
            el PTRFI actualizado que entrega la persona beneficiaria */}
        {solicitud.ptrfiActualizado && (
          <p className={`app-aviso ${solicitud.ptrfiActualizado.entregado ? "" : "app-aviso--alerta"}`} role="status">
            {avisoPtrfi(solicitud.ptrfiActualizado, hoyISO())}
            {documentoPtrfi(solicitud) && (
              <>
                {" "}
                <a href={documentoPtrfi(solicitud).url} target="_blank" rel="noreferrer">Abrir el PTRFI actualizado</a>
              </>
            )}
          </p>
        )}

        {validado ? (
          <p className="app-aviso" role="status">
            Contrato validado el {fechaLarga(guardado.validadoEl)}: está listo para su formalización.{" "}
            <button type="button" className="app-enlace" disabled={guardando} onClick={quitarValidacion}>Quitar validación</button>
          </p>
        ) : (
          <>
            <div className="co-campos">
              <div className="app-campo">
                <label htmlFor="co-superficie">Superficie aprobada (ha)</label>
                <input
                  id="co-superficie"
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={datos.superficie}
                  aria-invalid={Boolean(errores.superficie)}
                  aria-describedby={errores.superficie ? "co-superficie-error" : undefined}
                  onChange={(e) => cambiar("superficie", e.target.value)}
                />
                {errores.superficie && <p id="co-superficie-error" className="co-error">{errores.superficie}</p>}
              </div>
              <div className="app-campo co-campo-ancho">
                <label htmlFor="co-fundamento">Fundamento legal aplicable</label>
                <textarea
                  id="co-fundamento"
                  rows={4}
                  value={datos.fundamento}
                  aria-invalid={Boolean(errores.fundamento)}
                  aria-describedby={errores.fundamento ? "co-fundamento-error" : undefined}
                  onChange={(e) => cambiar("fundamento", e.target.value)}
                />
                {errores.fundamento && <p id="co-fundamento-error" className="co-error">{errores.fundamento}</p>}
              </div>
            </div>

            <div className="li-acciones">
              <p>
                {!guardado
                  ? "Los datos del beneficiario y del predio se toman del expediente."
                  : sinGuardar
                    ? "Hay cambios sin aplicar: vuelve a generar el contrato antes de validarlo."
                    : "Revisa el contrato de abajo. Si está correcto, valídalo."}
              </p>
              <div className="co-botones">
                <button
                  type="button"
                  className={`app-boton ${!guardado || sinGuardar ? "app-boton--primario" : ""}`}
                  disabled={guardando}
                  onClick={generar}
                >
                  {guardado ? "Volver a generar" : "Generar contrato"}
                </button>
                {guardado && (
                  <button
                    type="button"
                    className="app-boton app-boton--primario"
                    disabled={sinGuardar || guardando}
                    onClick={validar}
                  >
                    Validar para formalización
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        {aviso && <p className="app-aviso" role="status">{aviso}</p>}
      </section>

      {documento && <DocumentoOficial documento={documento} />}
    </>
  );
}

// HU-2.7-01 · Estructuración y validación de contratos (Unidad Jurídica).
// Lista las solicitudes aprobadas en el listado definitivo; al abrir una se genera y valida su contrato.
export default function Contratos() {
  const { solicitudes, convocatorias, contratos, cargando, leerListado, generarContrato, cambiarValidacionContrato } =
    useAlmacen();
  const [parametros, setParametros] = useSearchParams();

  const aprobadas = resultadosDe(convocatorias, solicitudes, leerListado).filter(
    (f) => f.resultado === RESULTADO_FINAL.APROBADA
  );
  const folio = (parametros.get("folio") ?? "").toUpperCase();
  const elegida = aprobadas.find((f) => f.folio === folio);
  const solicitud = elegida && solicitudes.find((s) => s.id === elegida.id);
  const cuenta = (estado) => aprobadas.filter((f) => estadoContrato(contratos[f.id]) === estado).length;

  if (cargando && convocatorias.length === 0) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando solicitudes...</p>;
  }

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Estructuración y validación de contratos</h1>

      {elegida && solicitud ? (
        <EditorContrato
          key={elegida.id}
          resultado={elegida}
          solicitud={solicitud}
          convocatoria={convocatorias.find((c) => c.id === elegida.convocatoriaId)}
          guardado={contratos[elegida.id]}
          onGenerar={(datos) => generarContrato(elegida.id, datos)}
          onValidar={(validado) => cambiarValidacionContrato(elegida.id, validado)}
          onVolver={() => setParametros({})}
        />
      ) : (
        <>
          <p className="app-entrada">
            Cada solicitud aprobada necesita su contrato de adhesión. Se genera con la plantilla a partir de los
            datos del beneficiario, la superficie aprobada y el fundamento legal; después se valida para su
            formalización.
          </p>

          {folio && (
            <p className="app-aviso app-aviso--alerta" role="status">
              No hay ninguna solicitud aprobada con el folio {folio}.
            </p>
          )}

          {aprobadas.length === 0 ? (
            <p className="app-vacio">
              Todavía no hay solicitudes aprobadas. Aparecen aquí cuando el Comité aprueba el listado definitivo
              de una convocatoria.
            </p>
          ) : (
            <>
              <dl className="li-resumen co-resumen">
                <div><dt>Por generar</dt><dd>{cuenta(ESTADO_CONTRATO.POR_GENERAR)}</dd></div>
                <div><dt>Por validar</dt><dd>{cuenta(ESTADO_CONTRATO.GENERADO)}</dd></div>
                <div className="li-resumen--disponible"><dt>Validados</dt><dd>{cuenta(ESTADO_CONTRATO.VALIDADO)}</dd></div>
              </dl>

              <div className="li-tabla-caja">
                <table className="li-tabla">
                  <thead>
                    <tr>
                      <th scope="col">Folio de proyecto</th>
                      <th scope="col">Beneficiario</th>
                      <th scope="col">Programa</th>
                      <th scope="col" className="li-numero">Monto del apoyo</th>
                      <th scope="col">Contrato</th>
                      <th scope="col"><span className="co-oculto">Acción</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {aprobadas.map((f) => {
                      const estado = estadoContrato(contratos[f.id]);
                      return (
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
                          <td className="li-numero">{f.monto > 0 ? pesos(f.monto) : "Solo planta"}</td>
                          <td><Etiqueta contrato={contratos[f.id]} /></td>
                          <td className="li-numero">
                            <button
                              type="button"
                              className={`app-boton ${estado === ESTADO_CONTRATO.VALIDADO ? "" : "app-boton--primario"}`}
                              aria-label={`${estado === ESTADO_CONTRATO.POR_GENERAR ? "Generar" : "Abrir"} contrato de ${f.folioProyecto}`}
                              onClick={() => setParametros({ folio: f.folio })}
                            >
                              {estado === ESTADO_CONTRATO.POR_GENERAR ? "Generar" : estado === ESTADO_CONTRATO.GENERADO ? "Revisar" : "Ver"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <p className="li-nota">
            Prototipo: los contratos se guardan en este navegador mientras el backend no tenga el modelo Contrato.
          </p>
        </>
      )}
    </div>
  );
}
