import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ESTADOS, ETIQUETA_ESTADO, TONO_ESTADO, nombrePrograma } from "../datos/catalogos";
import MapaPredio from "../componentes/MapaPredio";
import ZonaArchivo from "../componentes/ZonaArchivo";
import EditorPoligono from "../componentes/EditorPoligono";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { diferenciaSuperficie, nombreSolicitante } from "../utilidades/resultados";
import { fechaLarga, hoyISO } from "../utilidades/reglas";
import { SOBREVIVENCIA_MINIMA } from "../utilidades/plantaciones";
import { planta, validarDiagnostico } from "../utilidades/restauracion";
import "./Listados.css";
import "./Contratos.css";
import "./Formalizacion.css";
import "../vistas/DictamenTecnico.css";

// HU-2.2-01 · Visita técnica y evaluación espacial (Delegación Regional: su personal técnico visita el predio, RO RHF 10.1 c y f).
// Restauración Hidrológico-Forestal: "Diagnóstico Técnico" del glosario de las RO, 8.1.7 b) y 10.1 c) y f).
// La visita al predio es física; en el sistema se vuelve:
//   1. la poligonal levantada en campo (archivo KML, KMZ, GeoJSON o Shapefile) → sustituye a la del registro,
//   2. las condiciones medidas (cobertura arbórea, zona climática, vegetación, sobrevivencia en Preservación),
//   3. las hectáreas que sí son aptas por concepto (nunca más de lo que pidió),
//   4. la lista de criterios que solo se ven en campo (Sí / No) y
//   5. fotografías como evidencia.
// Con eso el sistema calcula el resultado (factible o no y por qué) y las plantas por hectárea de la RO 10.1 s).
// Cada técnico solo ve los predios de su delegación (RO 8.1.3).
export default function DiagnosticoCampo() {
  const { solicitudes, cargando, leerDiagnosticos, leerVisitas } = useAlmacen();
  const [visitas, setVisitas] = useState([]); // Plantaciones: citas programadas (necesidad 11)
  const [citaId, setCitaId] = useState(null); // solicitud cuya visita se está programando
  const { usuario } = useSesion();
  const [diagnosticos, setDiagnosticos] = useState(null); // null = cargando
  const [abiertaId, setAbiertaId] = useState(null);
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    Promise.all([leerDiagnosticos(), leerVisitas()])
      .then(([d, v]) => vigente && (setDiagnosticos(d), setVisitas(v)))
      .catch((e) => vigente && (setDiagnosticos([]), setError(e.message)));
    return () => {
      vigente = false;
    };
    // Solo al abrir la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (cargando || diagnosticos === null) {
    return <p className="app-aviso app-aviso--suelto" role="status">Cargando visitas de campo...</p>;
  }

  // Restauración y Plantaciones de la delegación: las que esperan visita (en dictamen) y las que ya tienen diagnóstico
  const filas = solicitudes
    .filter((s) => PROGRAMAS_CON_VISITA.includes(s.programa) && s.delegacion === usuario.delegacion)
    .map((s) => ({ s, diagnostico: diagnosticos.find((d) => d.solicitud === s.id), cita: visitas.find((v) => v.solicitud === s.id) }))
    .filter(({ s, diagnostico }) => s.estado === ESTADOS.EN_DICTAMEN || diagnostico);
  const abierta = filas.find((f) => f.s.id === abiertaId);
  const porCitar = filas.find((f) => f.s.id === citaId);
  const porVisitar = filas.filter((f) => !f.diagnostico).length;

  const guardado = (diagnostico) => {
    setDiagnosticos((antes) => [diagnostico, ...antes.filter((d) => d.solicitud !== diagnostico.solicitud)]);
    setAviso(
      `${diagnostico.folio}: Diagnóstico Técnico guardado. Resultado de campo: ` +
        `${diagnostico.resultado === "FACTIBLE" ? "factible" : "no factible"}. Pasa al Área Técnica para el dictamen técnico.`
    );
  };

  return (
    <div className="app-pagina">
      <h1 className="app-titulo">Visitas de campo</h1>
      <p className="app-entrada">
        Registra el Diagnóstico Técnico de cada predio de Restauración Hidrológico-Forestal y de Plantaciones
        Sustentables de la Delegación Regional {usuario.delegacion}: la poligonal medida en campo, las condiciones del predio, las hectáreas aptas
        por concepto, la lista de criterios y las fotografías. Sin este diagnóstico el Área Técnica no puede emitir el
        dictamen técnico.
      </p>

      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
      {aviso && <p className="app-aviso" role="status">{aviso}</p>}

      {abierta && (
        <FormularioDiagnostico
          key={abierta.s.id}
          solicitud={abierta.s}
          onCerrar={() => setAbiertaId(null)}
          onGuardado={guardado}
        />
      )}

      {porCitar && (
        <ProgramarVisita
          key={porCitar.s.id}
          solicitud={porCitar.s}
          cita={porCitar.cita}
          onCerrar={() => setCitaId(null)}
          onGuardada={(visita) => {
            setVisitas((antes) => [...antes.filter((v) => v.solicitud !== visita.solicitud), visita]);
            setCitaId(null);
            setAviso(
              `${porCitar.s.folio}: visita programada para el ${fechaLarga(visita.fecha)} a las ${visita.hora.slice(0, 5)}. ` +
                (visita.correo_enviado ? "Se avisó por correo a la persona." : "No se pudo enviar el correo; avísale por otro medio.")
            );
          }}
        />
      )}

      {filas.length === 0 ? (
        <p className="app-vacio">
          No hay predios de Restauración ni de Plantaciones por visitar en tu delegación. Aparecen aquí cuando la ventanilla acepta el
          expediente completo y pasa a dictaminación.
        </p>
      ) : (
        <>
          <dl className="li-resumen co-resumen">
            <div><dt>Predios</dt><dd>{filas.length}</dd></div>
            <div><dt>Por visitar</dt><dd>{porVisitar}</dd></div>
            <div className="li-resumen--disponible"><dt>Con diagnóstico</dt><dd>{filas.length - porVisitar}</dd></div>
          </dl>
          <div className="li-tabla-caja">
            <table className="li-tabla">
              <thead>
                <tr>
                  <th scope="col">Folio</th>
                  <th scope="col">Solicitante y predio</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Diagnóstico Técnico</th>
                  <th scope="col"><span className="co-oculto">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map(({ s, diagnostico, cita }) => (
                  <tr key={s.id} className={s.id === abiertaId ? "fo-fila--abierta" : undefined}>
                    <td className="li-folio">{s.folio}<small>{nombrePrograma(s.programa)}</small><small>Dictaminar a más tardar el {fechaLarga(s.fechaLimiteDictamen)}</small></td>
                    <td>{nombreSolicitante(s)}<small>{s.respuestas.Nombre_predio} · {s.respuestas.Municipio_predio}</small></td>
                    <td><span className={`app-etiqueta ${TONO_ESTADO[s.estado] ?? ""}`}>{ETIQUETA_ESTADO[s.estado]}</span></td>
                    <td>
                      {diagnostico ? (
                        <>
                          <span className={`app-etiqueta ${diagnostico.resultado === "FACTIBLE" ? "" : "app-etiqueta--negativa"}`}>
                            {diagnostico.resultado === "FACTIBLE" ? "Factible" : "No factible"}
                          </span>
                          <small>Visita del {fechaLarga(diagnostico.fecha_visita)}</small>
                        </>
                      ) : (
                        <>
                          <span className="app-etiqueta">Sin visita</span>
                          {cita && <small>Programada: {fechaLarga(cita.fecha)}, {cita.hora.slice(0, 5)} · {cita.lugar}</small>}
                        </>
                      )}
                    </td>
                    <td className="li-numero">
                      <div className="fo-acciones fo-acciones--junto">
                        {diagnostico && <Link className="app-boton" to={`/documento/diagnostico/${s.folio}`}>PDF</Link>}
                        {!diagnostico && s.programa === "plantaciones" && (
                          <button type="button" className="app-boton" onClick={() => { setAviso(""); setAbiertaId(null); setCitaId(s.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                            {cita ? "Reprogramar" : "Programar visita"}
                          </button>
                        )}
                        <button
                          type="button"
                          className={`app-boton ${diagnostico ? "" : "app-boton--primario"}`}
                          onClick={() => {
                            setAviso("");
                            setCitaId(null);
                            setAbiertaId(s.id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          {diagnostico ? "Consultar o corregir" : "Registrar visita"}
                        </button>
                      </div>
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

// HU-2.2-02: programas con visita de campo (los mismos de criterios_de() en Django)
const PROGRAMAS_CON_VISITA = ["restauracion", "plantaciones"];

// Plantaciones · Cita de la visita técnica (necesidad 11). Django avisa por correo a la persona solicitante.
function ProgramarVisita({ solicitud, cita, onCerrar, onGuardada }) {
  const { programarVisita } = useAlmacen();
  const [datos, setDatos] = useState({
    fecha: cita?.fecha ?? "", hora: cita?.hora.slice(0, 5) ?? "", lugar: cita?.lugar ?? "", tecnico: cita?.tecnico ?? "",
  });
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const guardar = async (e) => {
    e.preventDefault();
    if (Object.values(datos).some((v) => !v.trim())) {
      setError("Completa la fecha, la hora, el punto de encuentro y quién hará la visita.");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      onGuardada(await programarVisita(solicitud.id, datos));
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };
  const campo = (nombre) => ({
    id: `pv-${nombre}`, value: datos[nombre], onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
  });

  return (
    <section className="app-panel co-editor" aria-labelledby="pv-titulo">
      <h2 id="pv-titulo">Programar la visita · {solicitud.folio}</h2>
      <p className="co-folio">{nombreSolicitante(solicitud)} · {solicitud.respuestas.Nombre_predio}, {solicitud.respuestas.Municipio_predio}</p>
      <form onSubmit={guardar} noValidate>
        <div className="fo-campos">
          <div className="app-campo"><label htmlFor="pv-fecha">Fecha</label><input type="date" min={hoyISO()} {...campo("fecha")} /></div>
          <div className="app-campo"><label htmlFor="pv-hora">Hora</label><input type="time" {...campo("hora")} /></div>
          <div className="app-campo"><label htmlFor="pv-lugar">Punto de encuentro</label><input {...campo("lugar")} /></div>
          <div className="app-campo"><label htmlFor="pv-tecnico">Personal técnico que irá</label><input {...campo("tecnico")} /></div>
        </div>
        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        <div className="fo-acciones">
          <button type="button" className="app-boton" onClick={onCerrar} disabled={guardando}>Cancelar</button>
          <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
            {guardando ? "Guardando..." : "Programar y avisar"}
          </button>
        </div>
      </form>
    </section>
  );
}

const VACIO = {
  fechaVisita: "",
  tecnico: "",
  zonaClimatica: "",
  tipoVegetacion: "",
  coberturaArborea: "",
  sobrevivencia: "",
  observaciones: "",
  desviaciones: "",
};

// Formulario del diagnóstico. Si ya existe se precarga para corregirlo (mientras no haya dictamen técnico).
function FormularioDiagnostico({ solicitud, onCerrar, onGuardado }) {
  const { diagnosticoDe, registrarDiagnostico } = useAlmacen();
  const [guia, setGuia] = useState(null);
  const [existente, setExistente] = useState(null);
  const [datos, setDatos] = useState(VACIO);
  const [superficies, setSuperficies] = useState({});
  const [respuestas, setRespuestas] = useState({});
  const [poligono, setPoligono] = useState([]);
  // HU-2.2-01: la poligonal se traza en el mapa (opción inicial) o se sube como archivo del GPS
  const [modoPoligono, setModoPoligono] = useState("mapa");
  const [trazo, setTrazo] = useState(null); // File GeoJSON que arma EditorPoligono
  const archivoPoligono = modoPoligono === "mapa" ? trazo : poligono[0] ?? null;
  const [fotos, setFotos] = useState([]);
  const [acuerdo, setAcuerdo] = useState([]); // Plantaciones II con menos del 50%: acuerdo del Comité (RO PS 9.4.3)
  const [errores, setErrores] = useState({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    diagnosticoDe(solicitud.id)
      .then(({ guia: g, diagnostico: d }) => {
        if (!vigente) return;
        setGuia(g);
        setExistente(d);
        if (d) {
          setDatos({
            fechaVisita: d.fecha_visita,
            tecnico: d.tecnico,
            zonaClimatica: d.zona_climatica,
            tipoVegetacion: d.tipo_vegetacion,
            coberturaArborea: d.cobertura_arborea,
            sobrevivencia: d.sobrevivencia ?? "",
            observaciones: d.observaciones,
            desviaciones: d.desviaciones ?? "",
          });
          setSuperficies(Object.fromEntries(d.superficies.map((x) => [x.concepto, x.hectareas])));
          setRespuestas(d.respuestas ?? {});
        } else {
          setSuperficies(Object.fromEntries(g.conceptos.map((c) => [c.concepto, c.pedidas])));
        }
      })
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solicitud.id]);

  if (!guia) {
    return (
      <section className="app-panel co-editor">
        {error ? <p className="app-aviso app-aviso--alerta" role="alert">{error}</p> : <p role="status">Cargando lo que pidió...</p>}
      </section>
    );
  }

  const conPreservacion = guia.conceptos.some((c) => c.concepto === "PRESERVACION");
  const esPlantaciones = guia.programa === "plantaciones";
  const conMantenimiento = guia.conceptos.some((c) => c.concepto === "mantenimiento"); // Plantaciones, concepto II
  const bloqueado = Boolean(guia.bloqueo);
  const estimado = planta(guia, datos, superficies);

  const contestar = (clave, inciso, valor) =>
    setRespuestas((actual) => ({ ...actual, [clave]: { ...actual[clave], [inciso]: valor } }));

  const guardar = async (e) => {
    e.preventDefault();
    const nuevos = validarDiagnostico({
      datos, superficies, respuestas, guia, hoy: hoyISO(), registradaEl: solicitud.registradaEl,
      conPoligono: Boolean(archivoPoligono) || Boolean(existente), conFotos: fotos.length > 0 || Boolean(existente),
    });
    setErrores(nuevos);
    if (Object.keys(nuevos).length) return;
    setGuardando(true);
    setError("");
    try {
      const diagnostico = await registrarDiagnostico(solicitud.id, {
        ...datos,
        sobrevivencia: conPreservacion || conMantenimiento ? datos.sobrevivencia : "",
        acuerdoSobrevivencia: acuerdo[0] ?? null,
        respuestas,
        superficies,
        archivoPoligono,
        fotos,
      });
      setExistente(diagnostico);
      setPoligono([]);
      setFotos([]);
      onGuardado(diagnostico);
    } catch (e) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  const campo = (nombre) => ({
    id: `dc-${nombre}`,
    value: datos[nombre],
    onChange: (e) => setDatos({ ...datos, [nombre]: e.target.value }),
    "aria-invalid": Boolean(errores[nombre]),
  });
  const Error = ({ de }) => (errores[de] ? <small className="fo-error">{errores[de]}</small> : null);

  return (
    <section className="app-panel co-editor" aria-labelledby="dc-titulo">
      <header className="co-encabezado">
        <div>
          <h2 id="dc-titulo">Diagnóstico Técnico · {solicitud.folio}</h2>
          <p className="co-folio">{nombreSolicitante(solicitud)} · {solicitud.respuestas.Nombre_predio}, {solicitud.respuestas.Municipio_predio}</p>
        </div>
        <div className="fo-acciones fo-acciones--junto">
          {existente && <Link className="app-boton" to={`/documento/diagnostico/${solicitud.folio}`}>Ver PDF</Link>}
          <button type="button" className="app-boton" onClick={onCerrar}>Cerrar</button>
        </div>
      </header>

      {/* Por qué no se puede editar: siempre se dice el motivo y quién sigue */}
      {bloqueado && <p className="app-aviso app-aviso--alerta" role="status">{guia.bloqueo}</p>}

      {existente && (
        <div className="dt-resultado">
          <p>
            Resultado de campo: <strong>{existente.resultado === "FACTIBLE" ? "factible" : "no factible"}</strong>
            {" "}· superficie verificada {existente.superficie_verificada} ha de la poligonal de {existente.superficie_poligono} ha.
          </p>
          {existente.motivos?.length > 0 && <ul className="dt-motivos">{existente.motivos.map((m) => <li key={m}>{m}</li>)}</ul>}
          {existente.plantas && (
            <p>
              Planta (RO 10.1 s): de {existente.plantas.minimo.toLocaleString("es-MX")} a{" "}
              {existente.plantas.maximo.toLocaleString("es-MX")} plantas ({existente.plantas.minimo_por_ha} a{" "}
              {existente.plantas.maximo_por_ha} por ha en {existente.plantas.hectareas} ha).
            </p>
          )}
        </div>
      )}

      <h3 className="app-subtitulo">Polígono {existente ? "declarado y levantado en campo" : "del registro"}</h3>
      {/* El polígono del registro es solo referencia: si no cuadra con lo declarado, se levanta el predio completo */}
      {diferenciaSuperficie(solicitud)?.fuera && (
        <p className="app-aviso app-aviso--alerta" role="status">
          {diferenciaSuperficie(solicitud).texto} Levanta en campo la superficie real del predio, aunque no coincida con
          el archivo del solicitante: esa es la que cuenta (RO 8.1.7 g y 10.1 c). Anota la diferencia en "Desviaciones".
        </p>
      )}
      {/* Dos capas: verde = lo que se declaró al registrar · naranja punteado = lo que se midió en campo */}
      <MapaPredio
        poligono={existente?.poligono_declarado ?? solicitud.poligono}
        capaCampo={existente?.poligono_declarado ? existente.poligono : null}
        zonas={guia.zonas ?? []}
        alto={280}
      />
      {/* HU-2.2-01: cruce con las capas del SIG (comando cargar_zonas). Sin capas cargadas no hay nada que cruzar */}
      <p className="fo-nota">
        {guia.zonas?.length
          ? `El predio toca ${guia.zonas.length === 1 ? "una zona especial" : `${guia.zonas.length} zonas especiales`}: ` +
            guia.zonas.map((z) => `${z.tipo_texto} "${z.nombre}" (${z.hectareas} ha)`).join("; ") + "."
          : "El predio no toca ninguna zona especial cargada (áreas elegibles, Bosque de Agua, ANP o zonas críticas)."}
      </p>
      {existente?.coincidencia != null && (
        <p className={`app-aviso ${existente.coincidencia < 90 ? "app-aviso--alerta" : ""}`} role="status">
          El polígono de campo cubre el {existente.coincidencia}% de lo declarado
          {existente.coincidencia < 90 ? ": hay una desviación, anótala abajo." : "."}
        </p>
      )}

      <form onSubmit={guardar} noValidate>
        <fieldset disabled={bloqueado || guardando} className="dc-fieldset">
          <h3 className="app-subtitulo">Visita</h3>
          <div className="fo-campos">
            <div className="app-campo">
              <label htmlFor="dc-fechaVisita">Fecha de la visita</label>
              <input type="date" min={solicitud.registradaEl} max={hoyISO()} {...campo("fechaVisita")} />
              <Error de="fechaVisita" />
            </div>
            <div className="app-campo">
              <label htmlFor="dc-tecnico">Personal técnico que hizo la visita</label>
              <input {...campo("tecnico")} />
              <Error de="tecnico" />
            </div>
          </div>

          <h3 className="app-subtitulo">Condiciones del predio</h3>
          <div className="fo-campos">
            <div className="app-campo">
              <label htmlFor="dc-zonaClimatica">Zona climática</label>
              <select {...campo("zonaClimatica")}>
                <option value="">Elige...</option>
                <option value="TEMPLADA">Templada</option>
                <option value="CALIDA">Cálida</option>
              </select>
              <Error de="zonaClimatica" />
            </div>
            <div className="app-campo">
              <label htmlFor="dc-tipoVegetacion">{esPlantaciones ? "Uso actual del terreno y vegetación" : "Tipo de vegetación"}</label>
              <input placeholder={esPlantaciones ? "Ej. terreno agrícola en descanso" : "Ej. bosque de pino-encino"} {...campo("tipoVegetacion")} />
              <Error de="tipoVegetacion" />
            </div>
            <div className="app-campo">
              <label htmlFor="dc-coberturaArborea">Cobertura arbórea (%)</label>
              <input type="number" min="0" max="100" step="0.01" {...campo("coberturaArborea")} />
              {!esPlantaciones && <small className="dt-ayuda">Más de 49% no es elegible (RO 8.1.1.1 a).</small>}
              <Error de="coberturaArborea" />
            </div>
            {conPreservacion && (
              <div className="app-campo">
                <label htmlFor="dc-sobrevivencia">Sobrevivencia de la reforestación (%)</label>
                <input type="number" min="0" max="100" step="0.01" {...campo("sobrevivencia")} />
                <small className="dt-ayuda">
                  Preservación: mínimo {guia.sobrevivencia_minima.TEMPLADA}% en zona templada y{" "}
                  {guia.sobrevivencia_minima.CALIDA}% en cálida (RO 8.1.1.1 d).
                </small>
                <Error de="sobrevivencia" />
              </div>
            )}
            {conMantenimiento && (
              <div className="app-campo">
                <label htmlFor="dc-sobrevivencia">Sobrevivencia de la plantación (%)</label>
                <input type="number" min="0" max="100" step="0.01" {...campo("sobrevivencia")} />
                <small className="dt-ayuda">
                  Mínimo {SOBREVIVENCIA_MINIMA}%. Se repone solo la planta muerta, hasta 50% (RO 7.2, concepto II).
                </small>
                <Error de="sobrevivencia" />
              </div>
            )}
            {conMantenimiento && datos.sobrevivencia !== "" && Number(datos.sobrevivencia) < SOBREVIVENCIA_MINIMA && (
              <div className="app-campo fo-ancho">
                <label htmlFor="dc-acuerdo">
                  Acuerdo del Comité (PDF) · solo si la baja no fue culpa de la persona (RO 9.4.3)
                </label>
                <ZonaArchivo id="dc-acuerdo" archivos={acuerdo} accept=".pdf" onCambiar={setAcuerdo}
                  texto={existente?.acuerdo_sobrevivencia ? "Ya hay un acuerdo adjunto; puedes cambiarlo" : undefined} />
                <small className="dt-ayuda">Sin el acuerdo el resultado de campo es "no factible".</small>
              </div>
            )}
          </div>

          <h3 className="app-subtitulo">Hectáreas aptas por concepto</h3>
          <p className="fo-nota">
            Escribe lo que sí es apto en campo. No puede pasar de lo que pidió; si queda en 0 ese concepto no se apoya.
            La suma tampoco puede pasar de la poligonal levantada.
            {esPlantaciones && " En Plantaciones el monto y la planta se calculan con esta superficie (RO 7.2)."}
          </p>
          {esPlantaciones && guia.maximo_poligonos && (
            <p className="fo-nota">
              La poligonal puede tener como máximo {guia.maximo_poligonos} polígonos (RO 7.2, criterio general 2: dos hasta
              1 ha y cinco en superficies mayores).
            </p>
          )}
          <div className="fo-campos">
            {guia.conceptos.map((c) => (
              <div key={c.concepto} className="app-campo">
                <label htmlFor={`dc-ha-${c.concepto}`}>{c.nombre} (pidió {c.pedidas} ha)</label>
                <input
                  id={`dc-ha-${c.concepto}`}
                  type="number"
                  min="0"
                  max={c.pedidas}
                  step="0.01"
                  value={superficies[c.concepto] ?? ""}
                  onChange={(e) => setSuperficies({ ...superficies, [c.concepto]: e.target.value })}
                  aria-invalid={Boolean(errores[`ha-${c.concepto}`])}
                />
                <Error de={`ha-${c.concepto}`} />
              </div>
            ))}
          </div>
          {estimado && (
            <p className="fo-nota" aria-live="polite">
              Con {datos.coberturaArborea}% de cobertura en zona {datos.zonaClimatica === "CALIDA" ? "cálida" : "templada"}:
              {" "}{estimado.porHa[0]} a {estimado.porHa[1]} plantas por ha → {estimado.minimo.toLocaleString("es-MX")} a{" "}
              {estimado.maximo.toLocaleString("es-MX")} plantas (RO 10.1 s).
            </p>
          )}

          {guia.listas.map((tabla) => (
            <fieldset key={tabla.clave} className="dt-tabla">
              <legend>{tabla.titulo} · lo que se ve en campo</legend>
              <ol className="dt-criterios">
                {tabla.criterios.map((c) => {
                  const valor = respuestas[tabla.clave]?.[c.numero];
                  return (
                    <li key={c.numero} className={`dt-criterio ${typeof valor !== "boolean" ? "dt-criterio--pendiente" : ""}`}>
                      <span className="dt-numero">{c.numero}</span>
                      <span className="dt-texto">{c.texto}</span>
                      <span className="dt-opciones" role="radiogroup" aria-label={`Criterio ${c.numero}`}>
                        {[true, false].map((opcion) => (
                          <label key={String(opcion)} className="dt-opcion">
                            <input
                              type="radio"
                              name={`dc-${tabla.clave}-${c.numero}`}
                              checked={valor === opcion}
                              onChange={() => contestar(tabla.clave, c.numero, opcion)}
                            />
                            {opcion ? "Sí" : "No"}
                          </label>
                        ))}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </fieldset>
          ))}
          <Error de="respuestas" />

          <h3 className="app-subtitulo">Evidencia</h3>
          <div className="fo-campos">
            <div className="app-campo fo-ancho">
              <span className="dc-etiqueta">Poligonal levantada en campo{existente ? " (opcional al corregir)" : ""}</span>
              <div className="dc-modos" role="radiogroup" aria-label="Cómo se entrega la poligonal">
                <label><input type="radio" checked={modoPoligono === "mapa"} onChange={() => setModoPoligono("mapa")} />
                  Trazarla en el mapa</label>
                <label><input type="radio" checked={modoPoligono === "archivo"} onChange={() => setModoPoligono("archivo")} />
                  Subir el archivo del GPS (KML, KMZ, GeoJSON o Shapefile .zip)</label>
              </div>
              {modoPoligono === "mapa" ? (
                <EditorPoligono
                  key={existente ? `campo-${existente.id}` : "registro"}
                  base={existente?.poligono ?? solicitud.poligono}
                  onCambiar={setTrazo}
                />
              ) : (
                <ZonaArchivo id="dc-poligono" archivos={poligono} accept=".kml,.kmz,.geojson,.json,.zip" onCambiar={setPoligono}
                  invalida={Boolean(errores.poligono)} />
              )}
              <Error de="poligono" />
            </div>
            <div className="app-campo fo-ancho">
              <label htmlFor="dc-fotos">
                Fotografías de la visita (JPG o PNG){existente ? `, ya hay ${existente.evidencias.length}; puedes agregar más` : ""}
              </label>
              <ZonaArchivo id="dc-fotos" archivos={fotos} accept=".jpg,.jpeg,.png" multiple onCambiar={setFotos}
                invalida={Boolean(errores.fotos)} />
              <Error de="fotos" />
            </div>
            <div className="app-campo fo-ancho">
              <label htmlFor="dc-desviaciones">Desviaciones: ¿qué no coincide con lo declarado? (superficie, ubicación, vegetación…)</label>
              <textarea rows="3" placeholder="Si todo coincide, déjalo vacío." {...campo("desviaciones")} />
            </div>
            <div className="app-campo fo-ancho">
              <label htmlFor="dc-observaciones">Observaciones</label>
              <textarea rows="3" {...campo("observaciones")} />
            </div>
          </div>
        </fieldset>

        {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
        {!bloqueado && (
          <div className="fo-acciones">
            <button type="button" className="app-boton" onClick={onCerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando}>
              {guardando ? "Guardando..." : existente ? "Guardar corrección" : "Guardar diagnóstico"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
