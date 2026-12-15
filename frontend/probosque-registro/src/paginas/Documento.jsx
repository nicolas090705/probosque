import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import DocumentoOficial from "../componentes/DocumentoOficial";
import { camposDeConvocatoria } from "../datos/camposFormulario";
import { ROLES } from "../datos/usuarios";
import { useAlmacen } from "../estado/Almacen";
import { useSesion } from "../estado/Sesion";
import { acuseDe, diagnosticoTecnicoDe, dictamenDe, dictamenTecnicoRhfDe, registroDatosDe } from "../utilidades/documentos";
import { descargarPdf } from "../utilidades/pdf";
import { diferenciaSuperficie } from "../utilidades/resultados";

// Página de un documento con folio. Muestra la hoja en pantalla y la descarga como PDF.
//   "acuse"            comprobante de recepción
//   "solicitud"        copia de la solicitud llena, con todo lo que capturó la persona
//   "dictamen"         dictamen jurídico (en Restauración, con la lista de requisitos legales)
//   "diagnostico"      Diagnóstico Técnico de la visita de campo (Restauración, HU-2.2-01)
//   "dictamen-tecnico" dictamen técnico de Restauración con sus listas (HU-2.3-01)
const NOMBRE = {
  dictamen: "dictamen jurídico",
  diagnostico: "Diagnóstico Técnico",
  "dictamen-tecnico": "dictamen técnico",
};
const REGRESO = { dictamen: "/dictamenes", diagnostico: "/diagnostico", "dictamen-tecnico": "/dictamen-tecnico" };

export default function Documento({ tipo: tipoFijo }) {
  const { folio, tipo: tipoRuta } = useParams();
  const tipo = tipoFijo ?? tipoRuta;
  const [parametros] = useSearchParams();
  const almacen = useAlmacen();
  const { solicitudes, convocatorias, cargando } = almacen;
  const { usuario } = useSesion();
  const [dictamen, setDictamen] = useState(undefined); // undefined = cargando, null = no tiene
  const [error, setError] = useState("");
  const [descargando, setDescargando] = useState(false);

  const solicitud = solicitudes.find((s) => s.folio === folio?.toUpperCase());
  // Una persona solicitante solo puede ver los documentos de sus propias solicitudes.
  // Sin sesión (recién registrada o desde la consulta con folio) se muestra el acuse del folio.
  const ajena =
    solicitud && usuario?.rol === ROLES.SOLICITANTE && solicitud.correo?.toLowerCase() !== usuario.correo.toLowerCase();
  const solicitudId = solicitud && !ajena ? solicitud.id : null;

  useEffect(() => {
    if (tipo === "acuse" || tipo === "solicitud" || !solicitudId) return;
    let vigente = true; // evita guardar una respuesta vieja si se cambió de folio
    setDictamen(undefined);
    cargarDatos(almacen, tipo, solicitudId)
      .then((d) => vigente && setDictamen(d))
      .catch((e) => vigente && setError(e.message));
    return () => {
      vigente = false;
    };
    // dictamenJuridicoDe se crea en cada render del almacén; solo importa el id de la solicitud
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo, solicitudId]);

  const regreso = !usuario || usuario.rol === ROLES.SOLICITANTE ? `/estatus?folio=${folio}` : REGRESO[tipo] ?? "/recepcion";

  if (cargando) return <p className="app-aviso app-aviso--suelto" role="status">Cargando documento...</p>;
  if (!solicitud || ajena) {
    return (
      <div className="app-pagina app-pagina--angosta">
        <p className="app-vacio">No hay ninguna solicitud tuya con el folio {folio}.</p>
      </div>
    );
  }

  const convocatoria = convocatorias.find((c) => c.id === solicitud.convocatoriaId);
  const campos = camposDeConvocatoria(convocatoria);

  let documento = null;
  if (tipo === "acuse") documento = acuseDe({ solicitud, convocatoria, campos });
  else if (tipo === "solicitud") documento = registroDatosDe({ solicitud, convocatoria, campos, firmadoEl: solicitud.registradaEl });
  else if (dictamen && tipo === "dictamen") documento = dictamenDe({ solicitud, convocatoria, campos, ...dictamen });
  else if (dictamen && tipo === "diagnostico") documento = diagnosticoTecnicoDe({ solicitud, convocatoria, ...dictamen });
  else if (dictamen && tipo === "dictamen-tecnico") documento = dictamenTecnicoRhfDe({ solicitud, convocatoria, ...dictamen });

  const descargar = async () => {
    setDescargando(true);
    setError("");
    try {
      await descargarPdf(documento);
    } catch (e) {
      setError(`No se pudo generar el PDF: ${e.message}`);
    } finally {
      setDescargando(false);
    }
  };

  return (
    <div className="app-pagina">
      {parametros.get("nuevo") && (
        <p className="app-aviso" role="status">
          Registro guardado con el folio <strong>{solicitud.folio}</strong>. Descarga tu acuse: es tu comprobante
          y trae la fecha en que se liberan los dictámenes.
        </p>
      )}
      {/* HU-1.3-01: si el polígono no cuadra con lo declarado, se avisa de inmediato al solicitante */}
      {parametros.get("nuevo") && diferenciaSuperficie(solicitud)?.fuera && (
        <p className="app-aviso app-aviso--alerta" role="status">
          {diferenciaSuperficie(solicitud).texto} La ventanilla de tu Delegación lo revisará y, si el archivo no
          corresponde a tu predio, te pedirá corregirlo en 5 días hábiles (RO 8.1.1.2). En la visita de campo el personal
          técnico mide la superficie real, y esa es la que cuenta para el apoyo (RO 8.1.7 g).
        </p>
      )}
      {error && <p className="app-aviso app-aviso--alerta" role="alert">{error}</p>}

      <div className="doc-barra">
        <Link className="app-enlace" to={regreso}>← Volver</Link>
        {documento && (
          <div className="doc-barra-acciones">
            {tipo === "acuse" && <Link className="app-boton" to={`/copia-solicitud/${solicitud.folio}`}>Copia de mi solicitud</Link>}
            {tipo === "solicitud" && <Link className="app-boton" to={`/acuse/${solicitud.folio}`}>Ver acuse</Link>}
            <button type="button" className="app-boton" onClick={() => window.print()}>Imprimir</button>
            <button type="button" className="app-boton app-boton--primario" disabled={descargando} onClick={descargar}>
              {descargando ? "Generando PDF..." : "Descargar PDF"}
            </button>
          </div>
        )}
      </div>

      {documento ? (
        <DocumentoOficial documento={documento} />
      ) : dictamen === null ? (
        <p className="app-vacio">La solicitud {solicitud.folio} todavía no tiene {NOMBRE[tipo] ?? "este documento"}.</p>
      ) : (
        !error && <p className="app-aviso" role="status">Cargando {NOMBRE[tipo] ?? "documento"}...</p>
      )}
    </div>
  );
}

// Datos de cada documento. Regresa null si la solicitud todavía no lo tiene.
async function cargarDatos(almacen, tipo, id) {
  if (tipo === "dictamen") {
    const [dictamen, evaluacion] = await Promise.all([almacen.dictamenJuridicoDe(id), almacen.evaluacionJuridica(id)]);
    return dictamen && { dictamen, tablas: evaluacion.tablas };
  }
  if (tipo === "diagnostico") {
    const { guia, diagnostico } = await almacen.diagnosticoDe(id);
    return diagnostico && { guia, diagnostico };
  }
  if (tipo === "dictamen-tecnico") {
    const dictamen = await almacen.dictamenTecnicoDe(id);
    if (!dictamen) return null;
    const evaluacion = await almacen.evaluacionTecnica(id);
    return { dictamen, tablas: evaluacion.tablas, diagnostico: evaluacion.diagnostico, apoyo: evaluacion.apoyo };
  }
  return null;
}
