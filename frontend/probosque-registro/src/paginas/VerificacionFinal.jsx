import { useEffect, useState } from "react";
import { nombrePrograma } from "../datos/catalogos";
import ZonaArchivo from "../componentes/ZonaArchivo";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import {
  PORCENTAJE_MINIMO_RHF, calculoRhf, compromisosDe, resultadoDe, resultadoTextoRhf, selloCorto, validarVerificacion,
} from "../utilidades/cierre";
import { beneficiariosDe } from "../utilidades/contratos";
import { actaVerificacionDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { fechaLarga, hoyISO, pesos } from "../utilidades/reglas";
import { estaFormalizada } from "../utilidades/seguimiento";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "./Cierre.css";

// HU-5.2-01 · Verificación técnica final (Delegación Regional Forestal).
// Lista a las personas beneficiarias de la delegación con contrato formalizado. En la visita final se revisa
// cada compromiso del contrato; el resultado sale de esa revisión y la Delegación lo firma digitalmente.
// Con la verificación firmada que "cumple", la Instancia Ejecutora puede cerrar el expediente (HU-5.1-01).
// Antes de mostrar el formulario se pide la guía a Django: si todavía no se puede verificar (por ejemplo, falta el
// informe final) se dice qué falta y quién sigue. En Restauración la guía trae además los compromisos de la RO,
// la superficie asignada y los plazos de la RO RHF 10.1 t, y se captura la superficie trabajada (RO 7.2 y 10.1 u).
export default function VerificacionFinal() {
  const { usuario } = useSesion();
  const { solicitudes, convocatorias, cargando, leerVerificacionesFinales } = useAlmacen();
  const [verificaciones, setVerificaciones] = useState(null); // null = cargando
  const [abierta, setAbierta] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    leerVerificacionesFinales()
      .then((v) => vigente && setVerificaciones(v))
      .catch((e) => vigente && (setVerificaciones({}), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if ((cargando && convocatorias.length === 0) || verificaciones === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando expedientes...</p>;
  }

  // Solo los expedientes de esta delegación con el contrato ya formalizado; primero los que faltan
  const filas = beneficiariosDe(convocatorias, solicitudes)
    // Manejo Forestal Sustentable no tiene verificación en campo: no aparece aquí
    .filter((f) => f.programa !== "manejo-forestal")
    .filter((f) => estaFormalizada(f.solicitud) && (!usuario?.delegacion || f.delegacion === usuario.delegacion))
    .sort((a, b) => Number(verificaciones[a.id]?.resultado === "CUMPLE") - Number(verificaciones[b.id]?.resultado === "CUMPLE"));
  const cumplen = filas.filter((f) => verificaciones[f.id]?.resultado === "CUMPLE").length;
  const filaAbierta = filas.find((f) => f.id === abierta);

  const descargarActa = (f) =>
    descargarPdf(
      actaVerificacionDe({
        solicitud: f.solicitud,
        convocatoria: convocatorias.find((c) => c.id === f.convocatoriaId),
        fila: f,
        verificacion: verificaciones[f.id],
      })
    ).catch((e) => setError(e.message));

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Verificación técnica final</h1>
      <p className="app-entrada">
        Registra la inspección final en campo de cada persona beneficiaria{usuario?.delegacion ? ` de la Delegación ${usuario.delegacion}` : ""}:
        revisa uno por uno los compromisos de su contrato de adhesión y firma el resultado. Con la verificación
        firmada, la Instancia Ejecutora puede cerrar el expediente.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {filaAbierta && (
        <EditorVerificacion
          fila={filaAbierta}
          anterior={verificaciones[filaAbierta.id]}
          firmanteSugerido={usuario?.nombre ?? ""}
          onCancelar={() => setAbierta(null)}
          onFirmada={(v) => {
            setVerificaciones((antes) => ({ ...antes, [filaAbierta.id]: v }));
            setAbierta(null);
            setAviso(`${filaAbierta.folioProyecto}: verificación final firmada (${v.resultadoTexto.toLowerCase()}).`);
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          Todavía no hay contratos formalizados en esta delegación. Aparecen aquí cuando la Instancia Ejecutora
          formaliza el contrato de adhesión.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Expedientes</dt><dd>{filas.length}</dd></div>
            <div><dt>Por verificar</dt><dd>{filas.length - cumplen}</dd></div>
            <div className="li-resumen--disponible"><dt>Cumplen</dt><dd>{cumplen}</dd></div>
          </dl>

          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio de proyecto</th>
                  <th scope="col">Beneficiario</th>
                  <th scope="col">Verificación final</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const v = verificaciones[f.id];
                  return (
                    <tr key={f.id} className={f.id === abierta ? "fo-fila--abierta" : undefined}>
                      <td className="li-folio">{f.folioProyecto}<small>{f.folio}</small></td>
                      <td>{f.nombre}<small>{nombrePrograma(f.programa)} {f.ejercicio} · {f.municipio}</small></td>
                      <td>
                        {v ? (
                          <>
                            <span className={`app-etiqueta ${v.resultado === "CUMPLE" ? "" : "app-etiqueta--alerta"}`}>{v.resultadoTexto}</span>
                            {v.porcentaje !== null && (
                              <small>
                                {v.superficieTrabajada} de {v.superficieAsignada} ha trabajadas ({v.porcentaje}%)
                                {v.montoFinal !== null ? ` · apoyo final ${pesos(v.montoFinal)}` : ""}
                              </small>
                            )}
                            <small>Visita del {fechaLarga(v.fecha)} · firmó {v.firmante}</small>
                            <small className="ci-sello" title={v.sello}>Sello {selloCorto(v.sello)}{v.selloValido ? "" : " · NO COINCIDE"}</small>
                          </>
                        ) : (
                          <span className="app-etiqueta app-etiqueta--cerrada">Sin verificar</span>
                        )}
                      </td>
                      <td className="li-numero">
                        <div className="co-acciones">
                          {v?.resultado !== "CUMPLE" && (
                            <button
                              type="button"
                              className="app-boton app-boton--primario"
                              onClick={() => {
                                setAviso("");
                                setError("");
                                setAbierta(f.id);
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                            >
                              {v ? "Nueva visita" : "Registrar verificación"}
                            </button>
                          )}
                          {v && <button type="button" className="app-enlace" onClick={() => descargarActa(f)}>Descargar acta (PDF)</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// Formulario de la visita: compromisos uno por uno, datos de la visita y quien firma
function EditorVerificacion({ fila, anterior, firmanteSugerido, onCancelar, onFirmada }) {
  const { firmarVerificacionFinal, leerGuiaVerificacion } = useAlmacen();
  const [guia, setGuia] = useState(null); // null = cargando
  const [datos, setDatos] = useState({
    fecha: "",
    compromisos: compromisosDe(fila.programa),
    superficieTrabajada: "",
    observaciones: "",
    firmante: anterior?.firmante ?? firmanteSugerido,
    cargo: anterior?.cargo ?? "",
  });
  const [acta, setActa] = useState([]);
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [firmando, setFirmando] = useState(false);
  const hoy = hoyISO();

  useEffect(() => {
    let vigente = true;
    leerGuiaVerificacion(fila.id)
      .then((g) => {
        if (!vigente) return;
        setGuia(g);
        // Restauración: los compromisos salen de la RO RHF (Django sabe qué conceptos se verificaron en campo)
        if (g.compromisos) setDatos((d) => ({ ...d, compromisos: g.compromisos.map((texto) => ({ texto, cumplido: null })) }));
      })
      .catch((e) => vigente && (setGuia({ motivo: "", compromisos: null }), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir el formulario de esta fila
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila.id]);

  const rhf = Boolean(guia?.compromisos);
  const calculo = rhf ? calculoRhf(datos, guia) : null;
  const resultado = rhf ? calculo?.resultado ?? "" : resultadoDe(datos.compromisos);
  const textoResultado = rhf
    ? resultadoTextoRhf(calculo)
    : resultado === "CUMPLE" ? "Cumple sus compromisos" : "No cumple sus compromisos";

  const marcar = (i, cumplido) =>
    setDatos({ ...datos, compromisos: datos.compromisos.map((c, j) => (j === i ? { ...c, cumplido } : c)) });

  const firmar = async (e) => {
    e.preventDefault();
    const contexto = { hoy, superficieAsignada: rhf ? guia.superficieAsignada : undefined };
    const nuevos = validarVerificacion({ ...datos, acta: acta[0], resultado }, contexto);
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setFirmando(true);
    setError("");
    try {
      const enviar = { ...datos, resultado, acta: acta[0] ?? null, superficieTrabajada: rhf ? datos.superficieTrabajada : undefined };
      onFirmada(await firmarVerificacionFinal(fila.id, enviar));
    } catch (e) {
      setError(e.message);
      setFirmando(false);
    }
  };

  const encabezado = (
    <header className="co-encabezado">
      <div>
        <h2 id="vf-titulo">Verificación técnica final</h2>
        <p className="co-folio">{fila.folioProyecto} · {fila.nombre}</p>
      </div>
    </header>
  );

  if (guia === null) {
    return (
      <section className="app-panel co-editor" aria-labelledby="vf-titulo">
        {encabezado}
        <p className="app-aviso" role="status">Revisando qué necesita la visita...</p>
      </section>
    );
  }

  // Todavía no se puede verificar: se dice qué falta y quién lo hace, en lugar de un formulario que se rechazaría
  if (guia.motivo) {
    return (
      <section className="app-panel co-editor" aria-labelledby="vf-titulo">
        {encabezado}
        <p className="app-aviso app-aviso--alerta" role="alert">{guia.motivo}</p>
        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCancelar}>Cerrar</button>
        </div>
      </section>
    );
  }

  const fueraDePlazo = rhf && guia.fechaLimiteVerificacion && hoy > guia.fechaLimiteVerificacion;

  return (
    <section className="app-panel co-editor" aria-labelledby="vf-titulo">
      {encabezado}
      {anterior && (
        <p className="app-aviso" role="status">
          La visita del {fechaLarga(anterior.fecha)} no cumplió: {anterior.observaciones}. Esta nueva visita la reemplaza.
        </p>
      )}
      {rhf && (
        <p className="fo-nota ci-nota">
          RO RHF 10.1 t: las actividades terminan a más tardar el {fechaLarga(guia.fechaLimiteActividades)} y la
          Delegación entrega este formato a más tardar el {fechaLarga(guia.fechaLimiteVerificacion)}.
          {fueraDePlazo && " Ese plazo ya pasó: la verificación se registra y el historial anota que fue fuera de plazo."}
        </p>
      )}

      <form onSubmit={firmar} noValidate>
        <fieldset className="ci-compromisos" aria-invalid={Boolean(errores.compromisos)}>
          <legend className="app-subtitulo">
            {rhf ? "Compromisos del contrato de adhesión (RO RHF)" : "Compromisos del contrato de adhesión"}
          </legend>
          {datos.compromisos.map((c, i) => (
            <div key={c.texto} className="ci-compromiso">
              <p>{c.texto}</p>
              <div className="ci-opciones" role="radiogroup" aria-label={`Compromiso ${i + 1}`}>
                <label><input type="radio" name={`c${i}`} checked={c.cumplido === true} onChange={() => marcar(i, true)} /> Cumplido</label>
                <label><input type="radio" name={`c${i}`} checked={c.cumplido === false} onChange={() => marcar(i, false)} /> No cumplido</label>
              </div>
            </div>
          ))}
          {errores.compromisos && <small className="fo-error">{errores.compromisos}</small>}
        </fieldset>

        {rhf && (
          <fieldset className="ci-compromisos" aria-invalid={Boolean(errores.superficieTrabajada)}>
            <legend className="app-subtitulo">Superficie trabajada (RO RHF 7.2 y 10.1 u)</legend>
            <div className="fo-campos">
              <div className="app-campo">
                <label htmlFor="vf-superficie">
                  Hectáreas trabajadas, medidas en campo (asignadas en el contrato: {guia.superficieAsignada} ha)
                </label>
                <input id="vf-superficie" type="number" min="0" step="0.01" max={guia.superficieAsignada}
                  value={datos.superficieTrabajada} aria-invalid={Boolean(errores.superficieTrabajada)}
                  onChange={(e) => setDatos({ ...datos, superficieTrabajada: e.target.value })} />
                {errores.superficieTrabajada && <small className="fo-error">{errores.superficieTrabajada}</small>}
              </div>
            </div>
            {calculo && <p className="fo-nota" aria-live="polite">{explicarCalculo(calculo, guia)}</p>}
          </fieldset>
        )}

        <p className="ci-resultado" aria-live="polite">
          Resultado:{" "}
          {resultado ? (
            <span className={`app-etiqueta ${resultado === "CUMPLE" ? "" : "app-etiqueta--alerta"}`}>{textoResultado}</span>
          ) : rhf && !calculo ? (
            "captura la superficie trabajada y marca todos los compromisos"
          ) : (
            "marca todos los compromisos"
          )}
        </p>

        <div className="fo-campos">
          <div className="app-campo">
            <label htmlFor="vf-fecha">Fecha de la visita de campo</label>
            <input id="vf-fecha" type="date" max={hoy} value={datos.fecha} aria-invalid={Boolean(errores.fecha)}
              onChange={(e) => setDatos({ ...datos, fecha: e.target.value })} />
            {errores.fecha && <small className="fo-error">{errores.fecha}</small>}
          </div>
          <div className="app-campo">
            <label htmlFor="vf-acta">Acta o evidencia de la visita (PDF, opcional)</label>
            <ZonaArchivo id="vf-acta" archivos={acta} accept=".pdf" invalida={Boolean(errores.acta)}
              texto="Arrastra aquí el acta escaneada o las fotos en PDF" onCambiar={setActa} />
            {errores.acta && <small className="fo-error">{errores.acta}</small>}
          </div>
          <div className="app-campo fo-ancho">
            <label htmlFor="vf-observaciones">Observaciones{resultado === "NO_CUMPLE" ? " (obligatorias)" : ""}</label>
            <textarea id="vf-observaciones" rows={3} value={datos.observaciones} aria-invalid={Boolean(errores.observaciones)}
              onChange={(e) => setDatos({ ...datos, observaciones: e.target.value })} />
            {errores.observaciones && <small className="fo-error">{errores.observaciones}</small>}
          </div>
          <div className="app-campo">
            <label htmlFor="vf-firmante">Nombre de quien firma</label>
            <input id="vf-firmante" value={datos.firmante} aria-invalid={Boolean(errores.firmante)}
              onChange={(e) => setDatos({ ...datos, firmante: e.target.value })} />
            {errores.firmante && <small className="fo-error">{errores.firmante}</small>}
          </div>
          <div className="app-campo">
            <label htmlFor="vf-cargo">Cargo</label>
            <input id="vf-cargo" placeholder="Ej. Jefe(a) de la Delegación Regional" value={datos.cargo} aria-invalid={Boolean(errores.cargo)}
              onChange={(e) => setDatos({ ...datos, cargo: e.target.value })} />
            {errores.cargo && <small className="fo-error">{errores.cargo}</small>}
          </div>
        </div>

        <p className="fo-nota ci-nota">
          Al firmar, el sistema sella el acta con tu nombre, la fecha y la hora. Si después alguien cambia un dato,
          el sello deja de coincidir.
        </p>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCancelar} disabled={firmando}>Cancelar</button>
          <button type="submit" className="app-boton app-boton--primario" disabled={firmando}>
            {firmando ? "Firmando..." : "Firmar verificación"}
          </button>
        </div>
      </form>
    </section>
  );
}

// Restauración: qué pasa con el apoyo según el porcentaje trabajado (RO RHF 7.2, 8.1.9 b num. 15 y c num. 4)
function explicarCalculo(calculo, guia) {
  const trabajado = `Se trabajó el ${calculo.porcentaje}% de la superficie asignada.`;
  if (!calculo.alcanza) {
    return `${trabajado} Con menos del ${PORCENTAJE_MINIMO_RHF}% no se acepta ajuste: el resultado es "no cumple", no se paga la segunda ministración y procede el reintegro (RO RHF 8.1.9 c num. 4).`;
  }
  if (calculo.montoFinal === null) {
    return `${trabajado} Con un compromiso sin cumplir no hay ajuste: no se paga la segunda ministración y procede el reintegro (RO RHF 8.1.9 c).`;
  }
  if (calculo.porcentaje >= 100) {
    return `${trabajado} Se paga completa la segunda ministración (${pesos(calculo.segunda)}).`;
  }
  const final = `${trabajado} El apoyo final es de ${pesos(calculo.montoFinal)} (de ${pesos(Number(guia.montoAprobado))}); la primera ministración fue de ${pesos(Number(guia.primeraMinistracion))}`;
  return calculo.segunda > 0
    ? `${final}, así que la segunda se ajusta a ${pesos(calculo.segunda)} (RO RHF 7.2 y 10.1 o).`
    : `${final}, así que no queda segunda ministración: el apoyo termina con la primera (RO RHF 8.1.9 b num. 15).`;
}
