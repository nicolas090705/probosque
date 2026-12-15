import { useEffect, useState } from "react";
import { useAlmacen } from "../estado/Almacen";
import { quorumDe, votacionDe, VOTO } from "../utilidades/listados";
import { hoyISO } from "../utilidades/reglas";

// HU-2.5-01 · Sesión del Comité que aprueba el listado definitivo (RO 9.4.2 de cada programa).
// Antes de aprobar, el Coordinador registra la sesión: cuándo y dónde fue, cuándo se convocó, quién asistió y cómo votó.
// La lista de integrantes la manda Django (aprobacion/comite.py) según las RO del programa; Django también revisa el
// quórum y la anticipación al aprobar. Con estos datos se arma el acta de la sesión en PDF.
//   onAprobar(sesion): promesa; si Django la rechaza, el error se muestra aquí mismo
export default function SesionComite({ programa, onCancelar, onAprobar }) {
  const { leerComite } = useAlmacen();
  const [comite, setComite] = useState(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [datos, setDatos] = useState({
    numero: "",
    tipo: "ORDINARIA",
    modalidad: "PRESENCIAL",
    lugar: "",
    fecha: hoyISO(),
    hora: "10:00",
    convocadaEl: "",
  });
  const [asistencia, setAsistencia] = useState({}); // { clave: { asistio, nombre, suplente, voto } }
  const [otros, setOtros] = useState(""); // "Nombre · Cargo" por renglón

  useEffect(() => {
    let vigente = true;
    leerComite(programa)
      .then((c) => vigente && setComite(c))
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programa]);

  const cambiar = (campo) => (e) => setDatos({ ...datos, [campo]: e.target.value });
  const marcar = (clave, parcial) =>
    setAsistencia({ ...asistencia, [clave]: { asistio: true, nombre: "", suplente: false, voto: "", ...asistencia[clave], ...parcial } });

  const quorum = comite ? quorumDe(comite, asistencia) : null;

  const votacion = comite ? votacionDe(comite, asistencia) : null;
  // La votación casi siempre es unánime: un botón la llena y se corrige a quien votó distinto
  const todosAFavor = () =>
    setAsistencia(Object.fromEntries(
      Object.entries(asistencia).map(([clave, a]) => [clave, a.asistio && !a.voto ? { ...a, voto: "A_FAVOR" } : a])
    ));

  const aprobar = async (e) => {
    e.preventDefault();
    setError("");
    setGuardando(true);
    try {
      await onAprobar({
        numero: datos.numero,
        tipo: datos.tipo,
        modalidad: datos.modalidad,
        lugar: datos.lugar,
        fecha: datos.fecha,
        hora: datos.hora,
        convocada_el: datos.convocadaEl,
        asistentes: Object.entries(asistencia)
          .filter(([, a]) => a.asistio)
          .map(([clave, a]) => ({ clave, nombre: a.nombre, suplente: a.suplente, voto: a.voto })),
        otros: otros
          .split("\n")
          .map((renglon) => renglon.split("·").map((x) => x.trim()))
          .filter(([nombre]) => nombre)
          .map(([nombre, cargo = ""]) => ({ nombre, cargo })),
      });
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  return (
    <section className="app-panel li-sesion" aria-labelledby="li-sesion-titulo">
      <h2 id="li-sesion-titulo" className="app-subtitulo">Sesión del Comité que aprueba el listado</h2>
      {comite && (
        <p className="li-orden">
          {comite.organo} ({comite.numeral}). La Secretaría Técnica convoca a la sesión y levanta el acta con los
          acuerdos. La sesión es válida con la asistencia de la mitad más uno de sus integrantes
          ({comite.quorum} de {comite.base_quorum}) y con la presencia que piden las Reglas de Operación.
          {comite.nota_acta && ` ${comite.nota_acta}`}
        </p>
      )}
      {!comite && !error && <p role="status">Cargando integrantes del Comité...</p>}

      {comite && (
        <form onSubmit={aprobar} noValidate>
          <div className="li-sesion-datos">
            <div className="app-campo li-sesion-ancho">
              <label htmlFor="se-numero">Sesión</label>
              <input id="se-numero" placeholder="Ej. Primera Sesión Ordinaria 2026" value={datos.numero} onChange={cambiar("numero")} />
            </div>
            <div className="app-campo">
              <label htmlFor="se-tipo">Tipo</label>
              <select id="se-tipo" value={datos.tipo} onChange={cambiar("tipo")}>
                <option value="ORDINARIA">Ordinaria</option>
                <option value="EXTRAORDINARIA">Extraordinaria</option>
              </select>
            </div>
            <div className="app-campo">
              <label htmlFor="se-convocada">Convocada el</label>
              <input id="se-convocada" type="date" value={datos.convocadaEl} max={datos.fecha} onChange={cambiar("convocadaEl")} />
            </div>
            <div className="app-campo">
              <label htmlFor="se-fecha">Fecha de la sesión</label>
              <input id="se-fecha" type="date" value={datos.fecha} max={hoyISO()} onChange={cambiar("fecha")} />
            </div>
            <div className="app-campo">
              <label htmlFor="se-hora">Hora</label>
              <input id="se-hora" type="time" value={datos.hora} onChange={cambiar("hora")} />
            </div>
            <div className="app-campo">
              <label htmlFor="se-modalidad">Modalidad</label>
              <select id="se-modalidad" value={datos.modalidad} onChange={cambiar("modalidad")}>
                <option value="PRESENCIAL">Presencial</option>
                <option value="VIRTUAL">A distancia (plataforma digital)</option>
              </select>
            </div>
            <div className="app-campo li-sesion-ancho">
              <label htmlFor="se-lugar">{datos.modalidad === "VIRTUAL" ? "Plataforma" : "Lugar"}</label>
              <input
                id="se-lugar"
                placeholder={datos.modalidad === "VIRTUAL" ? "Ej. Microsoft Teams" : "Ej. Sala de juntas de PROBOSQUE, Metepec"}
                value={datos.lugar}
                onChange={cambiar("lugar")}
              />
            </div>
          </div>

          <h3 className="li-sesion-subtitulo">Lista de asistencia y votación</h3>
          <div className="li-tabla-caja">
            <table className="li-tabla li-asistencia">
              <thead>
                <tr>
                  <th scope="col">Asistió</th>
                  <th scope="col">Cargo en el Comité</th>
                  <th scope="col">Nombre de quien asistió</th>
                  <th scope="col">Suplente</th>
                  <th scope="col">Voto</th>
                </tr>
              </thead>
              <tbody>
                {comite.integrantes.map((i) => {
                  const a = asistencia[i.clave];
                  return (
                    <tr key={i.clave}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Asistió: ${i.cargo}`}
                          checked={Boolean(a?.asistio)}
                          onChange={(e) => marcar(i.clave, { asistio: e.target.checked })}
                        />
                      </td>
                      <td>
                        {i.cargo}
                        <small className="li-calidad">{i.calidad === "VOZ_Y_VOTO" ? "Voz y voto" : "Solo voz"}</small>
                      </td>
                      <td>
                        <input
                          aria-label={`Nombre: ${i.cargo}`}
                          value={a?.nombre ?? ""}
                          disabled={!a?.asistio}
                          onChange={(e) => marcar(i.clave, { nombre: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Asistió como suplente: ${i.cargo}`}
                          checked={Boolean(a?.suplente)}
                          disabled={!a?.asistio}
                          onChange={(e) => marcar(i.clave, { suplente: e.target.checked })}
                        />
                      </td>
                      <td>
                        {i.calidad === "VOZ_Y_VOTO" ? (
                          <select
                            aria-label={`Voto: ${i.cargo}`}
                            value={a?.voto ?? ""}
                            disabled={!a?.asistio}
                            onChange={(e) => marcar(i.clave, { voto: e.target.value })}
                          >
                            <option value="">Elige...</option>
                            {Object.entries(VOTO).map(([clave, texto]) => <option key={clave} value={clave}>{texto}</option>)}
                          </select>
                        ) : (
                          <small>No vota</small>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="app-campo">
            <label htmlFor="se-otros">Otras personas asistentes (una por renglón: Nombre · Cargo)</label>
            <textarea id="se-otros" rows={2} value={otros} onChange={(e) => setOtros(e.target.value)} />
          </div>

          <p className={`li-puntaje ${quorum.hay ? "" : "li-sin-quorum"}`} aria-live="polite">
            Asistencia: <strong>{quorum.presentes}</strong> de {quorum.base} integrantes (se necesitan {quorum.requerido})
            {quorum.faltan.length > 0 && ` · falta: ${quorum.faltan.join(", ")}`}
            {quorum.hay ? " · hay quórum" : " · sin quórum no se puede aprobar"}
          </p>
          <p className={`li-puntaje ${votacion.aprobado && !votacion.faltan ? "" : "li-sin-quorum"}`} aria-live="polite">
            Votación: <strong>{votacion.aFavor}</strong> a favor · {votacion.enContra} en contra · {votacion.abstenciones} abstención(es)
            {votacion.faltan > 0
              ? ` · ${votacion.faltan === 1 ? "falta 1 voto" : `faltan ${votacion.faltan} votos`} `
              : ` · ${votacion.aprobado ? "el listado se aprueba" : "el listado no se aprueba"}${votacion.empate && votacion.aFavor > 0 ? " (en empate decide la Presidencia)" : ""}`}
            {votacion.faltan > 0 && (
              <button type="button" className="app-enlace" onClick={todosAFavor}>Marcar a favor los que faltan</button>
            )}
          </p>
          {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
          <div className="li-acciones">
            <button type="button" className="app-boton" onClick={onCancelar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="app-boton app-boton--primario" disabled={guardando || !quorum.hay || votacion.faltan > 0 || !votacion.aprobado}>
              {guardando ? "Aprobando..." : "Aprobar listado definitivo"}
            </button>
          </div>
        </form>
      )}
      {error && !comite && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}
    </section>
  );
}
