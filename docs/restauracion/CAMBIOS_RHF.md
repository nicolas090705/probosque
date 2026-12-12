# Bitácora de cambios: Restauración Hidrológico-Forestal (RHF)

Qué se agregó y qué se cambió en el portal PROBOSQUE desde que empezó el trabajo de Restauración
Hidrológico-Forestal. El punto de partida es el `main` del equipo después del módulo 4 de finanzas
(commit `fb145d0`, 4 de diciembre de 2026). Todo está en la rama `claude/gracious-wozniak-9j8obx`: **12 commits,
101 archivos, unas 8,700 líneas**.

Documentos relacionados:

- `docs/restauracion/README.md`: cada regla de las RO, convertida en mecanismo y su justificación.
- `docs/restauracion/HISTORIAS_RHF.md`: lista depurada de historias de usuario.
- `docs/FLUJO_Y_HISTORIAS.md`: flujo de principio a fin y concordancia HU por HU.

> 🧹 **Depuración contra las RO y las HU (diciembre de 2026).** Se quitó todo lo de Restauración que no sale de
> la RO RHF 2026 ni de `Historias_de_usuario.pdf` (menos el trazo de la poligonal en el mapa). Detalle en la
> sección 8. Lo que este documento cuenta de esas piezas es historia: ya no están en el código.

> ✅ **Módulo 5 de vuelta (sección 9).** La verificación final, el cierre y el padrón de Restauración ya están sobre
> la app `cierre` del `main` del equipo. Lo que las secciones 1 a 8 cuentan del módulo 5 "propio" es historia: el
> código actual es el de la sección 9.

**Idea central.** Las RO de Restauración piden cosas físicas, como ir al predio, medir la superficie o revisar
escrituras. El sistema no puede hacerlas, pero sí **obliga a que cada paso quede registrado**: una lista Sí/No
que cita el inciso de las RO, evidencia (polígono y fotos) y un PDF. Además **bloquea el avance cuando una regla no
se cumple, y siempre dice por qué y quién sigue**.

---

## 1. Resumen por etapas

| # | Commit | Qué se hizo |
|---|---|---|
| 1 | `0684945` | Reglas de operación de RHF en el backend: monto, diagnóstico, dictámenes, contrato, planta y verificación final |
| 2 | `8e80124` | Pantallas, PDF y rol nuevo **Técnico de campo** |
| 3 | `f32d223`, `ee1b842` | Polígono de prueba sin sobreposición; mensajes más claros en la verificación final |
| 4 | `37bab1f` | Máscaras de captura, colores de las delegaciones en los mapas, contadores en el menú y PDF de pagos |
| 5 | `1d3cb18` | Firma del contrato con botón y huella SHA-256; puntaje por criterio y desempate por hora en el listado |
| 6 | `6473a13` | Cola del Comité por integrante, rol Presidencia, cierre de expedientes, padrón, lista oficial pública y expediente con pestañas |
| 7 | `14b268e` | Nómina de ministraciones, aviso de pagos con comprobante, reporte con formato simple y visita de campo con dos capas |
| 8 | `fa00149` | Comandos `escenario_completo` y `estadisticas` |
| 9 | `6eb7067` | Documentación del flujo y concordancia con las HU |
| 10 | `40e3816` | **Purga:** solo Restauración. Firma del acta de verificación, registro en ventanilla y capas del SIG |
| 11 | `a10199d` | El técnico de campo **traza la poligonal en el mapa satelital** |

> Los commits 5 y 9 traían cosas de Guardabosques (monto fijo de $25,550 y certificado de graduación).
> **Se quitaron en el commit 10**: Guardabosques lo trabaja otro integrante del equipo.

---

## 2. Reglas de operación convertidas en validaciones

### 2.1 Monto del apoyo (RO RHF 7.2): nadie lo captura
`registro/apoyos.py`: **tarifa por hectárea × hectáreas de cada concepto**.

| Concepto | Numeral | $ por ha al año | ¿Lleva planta? |
|---|---|---|---|
| Restauración Forestal Integral, modalidad uno | 7.2.1.1 | 30,000 | No (RO 7.1) |
| Restauración Forestal Integral, modalidad dos | 7.2.1.2 | 14,000 | Sí |
| Bosques de agua | 7.2.2 | 3,500 | Sí |
| Preservación de reforestaciones establecidas | 7.2.3 | 3,000 | Sí |

- Se paga **70 % al firmar el contrato y 30 % al concluir**.
- Mientras no hay visita de campo se usan las hectáreas del formulario. Cuando el técnico registra el diagnóstico,
  se usan las **verificadas en campo**: la RO 8.1.7 g dice que la superficie verificada es el dato definitivo.
- Validaciones del formulario FO-PB-501A:
  - superficie mínima de 0.5 ha;
  - ningún polígono menor de 0.25 ha (RO 8.1.1.1 c y 10.1 r);
  - modalidad obligatoria en Restauración Integral;
  - los conceptos no pueden sumar más que la superficie total.

### 2.2 Plazos y estados
- **Desechar por plazo vencido (HU-2.1-01, RO 8.1.1.2):** si el solicitante no subsana a tiempo, la ventanilla la
  pasa a *No factible* con un botón que solo se habilita cuando vence el plazo.


### 2.3 Tabla de validaciones
| Regla (RO RHF) | Dónde vive | Qué pasa si no se cumple |
|---|---|---|
| Cobertura arbórea máxima de 49 % (8.1.1.1 a) | Diagnóstico técnico | No factible, con el motivo escrito |
| Sobrevivencia de 70 % (templada) o 40 % (cálida) en Preservación (8.1.1.1 d) | Diagnóstico técnico | No factible |
| Hectáreas aptas: no más de lo pedido ni de la poligonal (7.2) | Diagnóstico técnico | 400 |
| Plantas por hectárea según la cobertura y la zona (10.1 s) | `criterios_rhf.PLANTAS_POR_HECTAREA` | Tope de los vales de planta |
| Sin planta en modalidad uno (7.1) | Vale de planta | No se emite el vale |
| Polígono encimado con otra solicitud (8.1.9 b, num. 14) | PostGIS `__intersects` | El dictamen técnico no puede ser favorable |
| Modalidad uno dentro de las áreas elegibles (8.1.2 i) | `en_area_elegible()` y capa `ZonaEspecial` | El criterio queda en "No" |
| Un criterio de selección en "No" (8.1.1.1) | Dictamen técnico | Solo se puede emitir desfavorable |
| Un requisito legal en "No" (8.1.1.2) | Dictamen jurídico | Solo desfavorable |
| Reintegro pendiente (Listado de Incumplidos) | Dictamen jurídico, inciso f | El sistema lo contesta: bloqueo |
| El contrato lleva la superficie verificada (8.1.7 g) | Contratos | Rechaza otra superficie |
| Verificación final: menos de 70 % es incumplimiento (8.1.9 c num. 4, 10.1 u) | `cierre.models` | Sin ajuste; se cancela la segunda ministración |
| Entre 70 % y 100 %: pago proporcional | `cierre.models` | Se recalcula la segunda ministración |
| El acta de verificación se firma (HU-5.2-01) | `registrar_verificacion(firmo=True)` | 400 "Marca Firmo el acta" |
| Cierre solo con todo pagado y la verificación final que cumple (8.2) | `motivo_sin_cierre()` | La pantalla dice qué falta |
| El listado no se aprueba con revisiones del Comité pendientes | `pendientes_de_revision()` | 400 "Faltan revisiones del Comité" |
| La lista pública no lleva nombres, correos, CURP ni CLABE | `PublicoViewSet.resultados` | Prueba automática |

---

## 3. Lo nuevo, por historia de usuario

### HU-1.2-02 · Registro en ventanilla
- En **Recepción → Registrar en ventanilla** se elige la convocatoria y se abre el **mismo formulario** que usa el
  solicitante.
- La solicitud queda con `Solicitud.origen = VENTANILLA`. Esto aparece en el historial y en los detalles de
  Recepción ("Medio de registro").

### HU-2.1-01 · Recepción
- Botón **"Desechar por plazo vencido"**.
- Mapa con las delegaciones pintadas y la del predio resaltada.
- **Polígono contra lo declarado.** La API devuelve `superficie_poligono` (hectáreas del polígono subido, en EPSG 6372).
  Si el polígono mide **más de 20 % menos** que las hectáreas del formulario (ejemplo: 110 ha declaradas y un polígono
  de 4 ha), se avisa en tres lugares, sin bloquear nada:
  - **Acuse** del solicitante: la ventanilla lo revisará y lo que cuenta es lo que se levante en campo.
  - **Recepción**: sugiere marcar el archivo del polígono como incorrecto para pedir la subsanación (RO 8.1.1.2, 5 días hábiles).
  - **Visita de campo**: el técnico levanta la superficie real y anota la diferencia en "Desviaciones" (RO 8.1.7 g y 10.1 c).
  Un polígono **más grande** que lo declarado no se avisa: es normal que el predio completo sea mayor que lo que se pide apoyar.
  Las RO no rechazan solas por esta diferencia; el rechazo solo llega si no se subsana o si no cumple los criterios de selección.

### HU-2.2-01 · Visita de campo · rol **Delegación Regional**
Pantalla **Visitas de campo** en la cuenta de cada Delegación (`delegacion.<delegacion>@probosque.test`); solo ve sus
predios.

- **Poligonal**, de dos formas:
  - **Trazarla en el mapa satelital:** parte del polígono del solicitante. Se arrastran los puntos, se agrega uno
    con clic o con el **GPS del celular** parado en cada esquina, y se quita con clic sobre él.
  - **Subir el archivo del GPS:** KML, KMZ, GeoJSON o Shapefile en .zip.
- El mapa muestra **dos capas** (declarado en verde, campo en naranja) y el **porcentaje de coincidencia**. Con menos
  de 90 % pide anotar la desviación.
- Se capturan: cobertura arbórea, zona climática, sobrevivencia, hectáreas aptas por concepto, lista Sí/No de los
  criterios de campo, fotografías y observaciones.
- El sistema calcula **Factible / No factible** con sus motivos y el **mínimo y máximo de plantas**.
- Se genera el **PDF del Diagnóstico Técnico**.

### HU-2.2-01 · Cruce con capas geográficas (SIG)
- Modelo **`ZonaEspecial`**: área elegible, Bosque de Agua, Área Natural Protegida y zona crítica, con geometría
  MultiPolygon.
- Comando **`cargar_zonas`** para cargar capas en GeoJSON, KML o Shapefile.
- La visita de campo y el dictamen técnico muestran las **zonas que toca el predio y las hectáreas encimadas**, y el
  mapa las dibuja.
- `docs/pruebas/zonas_ficticias.geojson` es una capa **ficticia** para pruebas. No tenemos las capas oficiales.

### HU-2.3-01 · Dictamen técnico
- Dos listas de la RO:
  - **criterios de selección** (8.1.1.1, obligatorios);
  - **criterios de priorización** (8.1.2, dan el puntaje).
- Cada criterio dice quién lo contesta: **el sistema** (cobertura, superficie, sobrevivencia, sobreposición, área
  elegible), **la visita de campo** o **el Área Técnica en gabinete**.
- **Puntaje = criterios de priorización cumplidos ÷ criterios que le aplican × 100.** Todos pesan igual porque las
  RO no les asignan puntos. El criterio *n* (grupo prioritario) viene sugerido por lo que se marcó en la solicitud.
- No se puede emitir sin el diagnóstico de campo.
- PDF del dictamen técnico.

### HU-2.4-01 · Dictamen jurídico
- Lista de requisitos legales con su inciso (8.1.1.2).
- El inciso **f** (Listado de Incumplidos y reintegros) lo contesta el sistema con los reintegros que tienen bloqueo.
- El PDF incluye los requisitos no cumplidos.

### HU-2.5-01 · Comité y listados
- **Comité con dos cuentas:** Secretaría Técnica (`comite@`, arma y aprueba el listado) y **Presidencia**
  (`presidente@`, consulta resultados y beneficiarios). Hubo una cola de votos con tres Vocales, pero **se
  quitó** (migración `aprobacion/0013_sin_cola_del_comite.py`): las HU no piden vocales y la cola atoraba el listado
  mientras faltara un voto.
- **Listado:**
  - desglose del puntaje por criterio;
  - orden por puntaje de priorización (RO 8.1.2); si empatan queda el orden de recepción;
  - reparto del techo presupuestal: lo que cabe se aprueba y lo que no pasa a lista de espera;
  - el monto sale de la tabla de las RO.

### HU-2.6-01 · Lista oficial pública
- Página **Lista oficial**, sin cuenta y **sin datos personales**. El solicitante ve su resultado en *Mis solicitudes*.

### HU-2.7-01 y HU-2.8-01 · Contrato y firma
- Cláusulas del contrato de RHF con sus numerales (`datos/clausulasContrato.js`) y obligaciones por programa.
- **Firma en papel** (RO 10.1 k: el contrato se requisita a través de la Delegación para su firma y sello). La
  Formalización registra la fecha de esa firma y el contrato firmado escaneado (HU-2.8-01).

### HU-3.1-01 · Reporte de cumplimiento
- **Formato simple:** el beneficiario llena campos y el sistema genera el PDF del reporte.

### HU-3.3-01 · Vale y entrega de planta
- Tope de plantas por hectárea (RO 10.1 s). Sin vale en modalidad uno.

### HU-4.1-01 a HU-4.1-04 · Ministraciones y pagos
- **Nómina** (solo Finanzas, HU-4.1-03 "consultar las ministraciones"): todas las ministraciones con su estado y comprobante.
- **Solicitud de cheque y recibo** generados en PDF con un clic (HU-4.1-02). El comprobante de pago lo adjunta
  Finanzas: es el del banco, el sistema no lo inventa.
- **Pagos disponibles:** aviso uno por uno o "Avisar a todos", con el comprobante a la vista.
- La **segunda ministración** se ajusta o se cancela según la verificación final.

### HU-5.2-01 · Verificación técnica final · rol **Delegación Regional**
- Requiere el contrato formalizado y el **informe final** del beneficiario (aviso de término, RO 10.1 t). Si falta
  algo, dice qué: el contrato de Jurídica o la formalización.
- Se captura: superficie trabajada (no más de la contratada), lista Sí/No con fundamentos y fotos.
- Cálculo:
  - menos de 70 % es incumplimiento;
  - de 70 % a 100 % el apoyo es proporcional;
  - la diferencia se descuenta de la segunda ministración.
- **Firma del acta:** sin marcar "Firmo el acta" no se guarda. Se registran la fecha, la hora y una **huella
  SHA-256** que aparece en el PDF. Si los datos cambian después, la huella deja de coincidir y la pantalla lo avisa.

### HU-5.1-01 y HU-5.3-01 · Cierre y padrón
- **Cierre del expediente:** lo hace la Presidencia del Comité, con número de acuerdo, informe final e informe
  estadístico por programa.
- **Padrón:** exportación en CSV de quienes concluyeron. Las RO no definen el formato institucional del Padrón Único.

### Expediente como sistema de carpetas
- `/#/expediente/<folio>` es un **árbol de 13 carpetas**, una por etapa del trámite. A la izquierda el árbol con el
  número de elementos de cada carpeta; a la derecha el contenido con sus enlaces (PDF, archivos, fotos, comprobantes).
- **Cada rol ve solo sus carpetas** según la RO RHF 9.4 y 10.1. La tabla vive en `utilidades/carpetas.js`
  (`CARPETAS` y `carpetasDe(rol)`), con el numeral de la RO en cada carpeta. Regla: un rol abre la carpeta si la RO
  le pide generarla, revisarla o usarla para su siguiente paso.

| Carpeta | Delegación | Campo (ya no existe) | Área Técnica | Jurídica | Vivero | Servicios | Finanzas | Supervisión* |
|---|---|---|---|---|---|---|---|---|
| 01 Solicitud y documentos (10.1 c, b) | ✔ | ✔ | ✔ | ✔ | | | | ✔ |
| 02 Cotejo en ventanilla (10.1 c, d, e) | ✔ | | ✔ | ✔ | | | | ✔ |
| 03 Visita de campo (10.1 c, f) | ✔ | ✔ | ✔ | | | | | ✔ |
| 04 Dictamen técnico (10.1 f) | | | ✔ | | | | | ✔ |
| 05 Dictamen jurídico (10.1 b, f) | | | ✔ | ✔ | | | | ✔ |
| 06 Comité y listado (9.4.3 b, 10.1 g-i) | ✔ | | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| 07 Contrato de adhesión (10.1 j, k, m, n) | ✔ | ✔ | ✔ | ✔ | | ✔ | ✔ | ✔ |
| 08 Datos bancarios (10.1 a, m) | | | | | | ✔ | ✔ | ✔ |
| 09 Planta (10.1 i, s) | ✔ | ✔ | ✔ | | ✔ | | | ✔ |
| 10 Seguimiento (10.1 n, t, u, b) | ✔ | ✔ | ✔ | ✔ | | ✔ | | ✔ |
| 11 Pagos (10.1 a, l, m, o) | ✔ | | ✔ | ✔ | | ✔ | ✔ | ✔ |
| 12 Reintegros (10.1 b; 9.4.3 d, e) | | | | ✔ | | | ✔ | ✔ |
| 13 Historial | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

  \* Supervisión = Secretaría Técnica del Comité y Dirección General. La columna "Campo" quedó dentro de
  "Delegación" al quitar el rol técnico de campo.
- **Carpeta raíz "Expediente completo (de inicio a fin)":** la tienen los roles que ven las 13 carpetas. Muestra todas
  las subcarpetas seguidas, en el orden del trámite, como un solo expediente. Es la vista para el profesor.
- **Para el profesor:** `comite@probosque.test`. La Secretaría Técnica del Comité es la Instancia Ejecutora que
  "consolida el expediente comprobatorio" (HU-5.1-01), así que ve la carpeta "Expediente completo". (Hubo una
  cuenta `control@` del Órgano Interno de Control: se quitó porque ninguna HU le da funciones.)
- **Menú "Expedientes"** (`/#/expedientes`) con buscador (folio, nombre, municipio o correo) y filtros de programa y
  estado (`ROLES_EXPEDIENTE` en `datos/usuarios.js`). **No** lo tienen la persona beneficiaria (ve lo suyo en "Mis
  solicitudes") ni la Presidencia del Comité. La Delegación solo ve su delegación.
- El expediente **se actualiza** cada vez que se abre y con el botón "Actualizar". Las carpetas de etapas que no han
  llegado dicen qué las va a llenar ("Se llena cuando…").
- **Límite honesto:** el filtro por carpetas vive en React. La API sigue abierta (`AllowAny`, decisión del equipo; la
  N10 queda fuera). Para que fuera seguridad real habría que dar token a cada rol y filtrar también en Django.

### Purga de historias
- **Se quitaron HU-5.4-01 y HU-5.5-01** (certificado de graduación): la RO RHF 8.2 define la graduación como "dar
  por concluido" el apoyo y no prevé certificado.
- ~~Se agregó HU-2.2-02 (técnico de campo)~~: se quitó en la depuración; la visita es de la Delegación (HU-2.2-01).
- Resultado: **27 HU de Restauración, 26 completas y 1 a medias** (5.3-01, formato del padrón).

---

## 4. Mejoras generales de uso (commit 4)
- **Máscaras de captura** (`utilidades/mascaras.js`): teléfono de 10 dígitos, nombres sin números, correo y folios
  con formato.
- **Mapas:** todos pintan las delegaciones forestales y resaltan la del predio.
- **Vista previa de PDF:** los archivos de `media` ya se pueden ver dentro del portal (se quitó `X-Frame-Options DENY`).
- **Contadores en el menú:** pendientes de verificación final, formalización, solicitudes de cheque, pagos y pagos
  disponibles.
- Estilos para select, textarea y casillas que se veían sin formato.

---

## 5. Cambios técnicos

### Apps y modelos nuevos
| App | Modelo | Para qué |
|---|---|---|
| `aprobacion` | `DiagnosticoTecnico`, `SuperficieConcepto`, `EvidenciaDiagnostico` | Visita de campo (HU-2.2-01) |
| ~~`aprobacion`~~ | ~~`FirmaContrato`~~ | Firma electrónica del contrato (se quitó) |
| `aprobacion` | `ZonaEspecial` | Capas del SIG (HU-2.2-01) |
| `cierre` (**app nueva**) | `VerificacionFinal`, `EvidenciaVerificacion` | Verificación final con firma (HU-5.2-01) |
| ~~`RevisionComite`~~ | — | Cola del Comité (se quitó) |
| `cierre` | `CierreExpediente` | Cierre e informe (HU-5.1-01) |

Campos nuevos en `Solicitud`: `origen` (en línea o ventanilla). `recibida_en` (hora de recepción) se agregó y se quitó.

### Migraciones (se aplican con `migrate`)
| App | Migraciones |
|---|---|
| `registro` | `0007_hora_de_recepcion`, `0008_origen_de_la_solicitud`, `0009_sin_hora_de_recepcion` |
| `aprobacion` | `0008_diagnostico_tecnico`, `0009_firma_contrato`, `0010_diagnostico_capas_y_desviaciones`, `0011_zonas_especiales`, `0012_cola_del_comite`, `0013_sin_cola_del_comite`, `0014_sin_firma_electronica` |
| `cierre` | `0001_initial`, `0002_comite_y_cierre`, `0003_firma_de_la_verificacion` |

### Rutas nuevas de la API
| Ruta | Para qué |
|---|---|
| `/api/diagnosticos/`, `/guia/`, `/registrar/` | Visita de campo, zonas que toca el predio |
| `/api/dictamenes/evaluacion-tecnica/`, `/evaluacion-juridica/` | Listas de criterios de RHF ya contestadas en lo automático |
| ~~`/api/firmas-contrato/mia/`~~ | Firma del contrato por el beneficiario (se quitó) |
| `/api/verificaciones-finales/` | Verificación final y firma del acta |
| ~~`/api/comite/cola/`~~ | Cola del Comité (se quitó) |
| `/api/cierres/cerrar/`, `/pendientes/`, `/padron/`, `/estadisticas/` | Cierre, padrón CSV y estadísticas |
| `/api/publico/resultados/` | Lista oficial pública |

### Pantallas nuevas (React)
`DiagnosticoCampo`, `VerificacionFinal`, `ColaComite`, `CierreExpedientes`, `Expediente`, `ListaOficial`, `Nomina`,
y el componente `EditorPoligono` (`FirmaContrato` se quitó). Además se cambiaron Recepción, Listados, Dictámenes,
Formalización, Pagos y Estatus.

### Comandos
| Comando | Qué hace |
|---|---|
| `cargar_zonas <archivo> [--tipo] [--reemplazar]` | Carga capas del SIG |
| `escenario_completo` | Lleva un expediente de Restauración de principio a fin por la API y lo cierra |
| `estadisticas` | Montos aprobados, pagados y por pagar, y avance del Comité |

### Cuentas de prueba (contraseña `probosque2026`)
| Cuenta | Para qué |
|---|---|
| `delegacion.amecameca@` | Ventanilla y visitas de campo |
| `tecnico@` | Área Técnica |
| `juridico@` | Unidad Jurídica |
| `comite@` | Secretaría Técnica del Comité |
| `presidente@` | Presidencia del Comité |
| `servicios@` | Área Responsable del Programa (solicitud de pago; la HU-4.1-02 la llama "Servicios Ambientales") |
| `finanzas@` | Finanzas |
| `vivero@` | Viveros |

Todas terminan en `@probosque.test`. El beneficiario del escenario es `escenario-restauracion-1@datos-prueba.mx`.

### Pruebas automáticas
- Backend: **126 pruebas** (`registro aprobacion seguimiento finanzas`; las de `cierre` esperan al módulo 5).
- Frontend: **120 pruebas** (`npx vitest run`).
- Todas pasan.

---

## 6. Por definir (vacíos de las RO)
- **Puntaje:** las RO no dan puntos a los criterios de priorización, así que todos pesan igual. Se puede ajustar con
  el Comité.
- **Capas oficiales:** áreas elegibles, ANP y Bosque de Agua no las tenemos; hoy se usa una capa ficticia.
- **Formato del Padrón Único:** las RO no lo definen; se exporta en CSV.
- **Firma del acta de verificación (HU-5.2-01):** es simple (botón y huella), no la e.firma del SAT.
- **Protección de datos personales (N10):** sigue fuera de alcance; la API está abierta por decisión del equipo.
- **Registrar la devolución de un reintegro:** hoy se quita el bloqueo en el admin.

---

## 7. Cómo verlo funcionando
```bash
docker compose up -d --build
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py datos_prueba
docker compose exec backend python manage.py cargar_zonas /docs/pruebas/zonas_ficticias.geojson --reemplazar
docker compose exec backend python manage.py escenario_completo
cd frontend/probosque-registro && npm install && npm run dev
```
Luego se abre http://localhost:5173 y se entra con las cuentas de la sección 5.

---

## 8. Depuración contra las RO y las HU

Regla: se queda lo que sale de la **RO RHF 2026** o de **`docs/analisis/Historias_de_usuario.pdf`**. Lo demás se
quitó, salvo el trazo de la poligonal en el mapa (lo pidió Saul).

| Se quitó | Por qué | Qué queda en su lugar |
|---|---|---|
| Firma electrónica del contrato (botón "Firmar", huella SHA-256, estados *En firma* / *Firmado*, `FirmaContrato`, `/api/firmas-contrato/`) | RO 10.1 k: el contrato se firma y sella a través de la Delegación. La HU-2.8-01 solo pide registrar las firmas | Formalización: fecha de la firma en papel + contrato firmado escaneado (como en el `main` del equipo) |
| Rol **Técnico de campo** (`campo.<delegacion>@`) y la HU-2.2-02 inventada | La HU-2.2-01 dice "Como **Delegación Regional** o Área Técnica…"; RO 10.1 c y f: las Delegaciones levantan la poligonal | La pantalla **Visitas de campo** (con el mapa) pasa a la cuenta de la Delegación |
| Rol **Órgano Interno de Control** (`control@`) | La RO lo nombra invitado del Comité, pero ninguna HU le da funciones | El profesor usa `comite@` (Instancia Ejecutora, HU-5.1-01: consolida el expediente) |
| Desempate por **fecha y hora** (`recibida_en`, etiqueta "Desempate") | La RO RHF no lo define (el orden cronológico es de otra convocatoria) | Orden por puntaje (RO 8.1.2); empates en orden de recepción, como en el `main` |
| Comprobante de pago **generado** y referencia propuesta | HU-4.1-03 pide registrar la operación real; el comprobante lo da el banco | Finanzas adjunta el comprobante (como en el `main`) |
| Nómina para Presidencia y Comité | Ninguna HU les pide consultar pagos | Nómina solo para Finanzas (HU-4.1-03) |

**Revisión de las HU contra las RO RHF.** 17 historias tenían el rol o el plazo distinto a las RO (por ejemplo, el
vale de planta decía 30 días y la RO RHF 8.1.7 e dice 15 hábiles; el contrato lo elabora el Área Responsable, no
Jurídica, RO 10.1 j y k). Los textos corregidos y lo que queda por decidir están en
[HISTORIAS_RHF.md](HISTORIAS_RHF.md#revisión-de-roles-y-plazos-contra-las-ro-rhf).

**Se quedó** porque tiene fundamento: monto por hectárea (7.2), diagnóstico con cobertura, sobrevivencia y plantas
por ha (8.1.1.1, 10.1 s), capas del SIG (HU-2.2-01, 8.1.2 i), dictámenes con listas Sí/No (8.1.1.1, 8.1.1.2),
puntaje de priorización (8.1.2; los pesos iguales son "por definir"), desechar por plazo (8.1.1.2), registro en
ventanilla (HU-1.2-02), lista oficial sin datos personales (HU-2.6-01), cláusulas del contrato (HU-2.7-01),
reporte con formato (HU-3.1-01), vale con tope de plantas (HU-3.3-01, 10.1 i y s), solicitud de cheque y recibo
(HU-4.1-02), Presidencia del Comité (RO 9.4.1) y el expediente en carpetas (las HU piden "consultar el expediente").
Las mejoras de pantalla (máscaras, colores de delegaciones, contadores del menú) no son reglas: no cambian el trámite.

**Para decidir (Saul):** el aviso de "polígono 20 % más chico que lo declarado" y el 90 % de coincidencia en la
visita de campo son ayudas, no reglas de la RO (los porcentajes son nuestros). Se dejaron porque son parte del mapa.

---

## 9. Adaptación al `main` del equipo (diciembre de 2026)

Se unió el `main` más reciente (módulo 5 del compañero, priorización por programa, sanciones y sustituciones) y se
completó el proceso de Restauración según la RO RHF, sin callejones sin salida.

| Qué | HU | RO RHF | Dónde |
|---|---|---|---|
| Verificación final con **superficie trabajada**: cumple (100 %), cumple con ajuste (70 % a 99 %) o no cumple (menos de 70 % o un compromiso sin cumplir). Compromisos propios de Restauración según el concepto | 5.2-01 | 7.2, 8.1.9 c num. 4, 10.1 u | `cierre/models.py` (`VerificacionFinal`, `compromisos_rhf`, `calcular_rhf`), pantalla Verificación final |
| La segunda ministración se recalcula al firmar; con 70 % exacto se cancela y el apoyo termina con la primera | 5.2-01, 4.1-01 | 7.2, 8.1.9 b num. 15, 10.1 o | `aplicar_ajuste_rhf()`, `esquemas_de()` |
| Sin aviso de término, la Delegación verifica al vencer la fecha límite (septiembre u octubre) | 5.2-01 | 10.1 n y t | `motivo_sin_verificacion()` |
| Plazo de 10 días hábiles del formato de verificación (se anota si se entrega tarde) | 5.2-01 | 10.1 t | `views.firmar` |
| Acta en PDF con la sección "Superficie trabajada y ajuste del apoyo" | 5.2-01 | 10.1 u | `utilidades/documentos.js` |
| Cierre: el aviso de término cuenta como informe final; Restauración no tiene certificado | 5.1-01, 5.3-01 | 8.2 | `expediente_de()`, `Certificado.clean()`, pantalla Certificados |
| **Nueva HU-2.7-02:** PTRFI actualizado en 10 días hábiles si cambió la superficie de Restauración Integral; sin él no hay contrato | 2.7-02 | 8.1.1.2, 8.1.9 b num. 4 | `ptrfi_actualizado()`, `motivo_ptrfi()`, `componentes/PtrfiActualizado.jsx` |
| El contrato propone la superficie verificada en campo | 2.7-01 | 8.1.7 g | `paginas/Contratos.jsx` |
| **Hueco cerrado:** el Comité podía enviar el contrato sin que Jurídica lo generara y validara. Ahora no se puede, y ya enviado no se le quita la validación (aplica a los 6 programas) | 2.7-01 | 10.1 j y k | `aprobacion/views.py`, `paginas/ContratosAdhesion.jsx` |
| `escenario_completo` llega al Padrón Único (`--porcentaje 85` prueba el ajuste) | todas | — | `aprobacion/management/commands/escenario_completo.py` |

**Se tomó del `main` sin cambios:** priorización por fecha de registro para Restauración (RO 8.1.2 n, punto 7),
sanciones y sustituciones (RO 8.1.9 y 10.2), informe estadístico en la pantalla Cierre (el comando `estadisticas` ya
no hace falta) y el sello HMAC del acta (en lugar de la huella SHA-256 anterior).

**Se borró** `PENDIENTE_MODULO5.md` y la carpeta `pendiente_modulo5/`: ya se aplicó todo. Quedan en el historial de Git.

**Base de datos:** una migración nueva, `cierre/migrations/0002_superficie_trabajada_rhf.py`.

**Pruebas:** `cierre/tests_restauracion.py` (11) y `PtrfiActualizadoTests` en `aprobacion/tests_restauracion.py`.

