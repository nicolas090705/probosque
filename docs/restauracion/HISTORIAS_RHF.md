# Historias de usuario de Restauración Hidrológico-Forestal (lista depurada)

Base: `docs/analisis/Historias_de_usuario.pdf` (formato "Como … deseo … considerando … para …").
Alcance: **solo Restauración Hidrológico-Forestal (RHF)**, RO publicadas el 27 de enero de 2026. Guardabosques lo
trabaja otro integrante del equipo y no se toca aquí.

Cambios respecto al PDF:

| Cambio | HU | Motivo |
|---|---|---|
| 🗑️ Se quita | HU-5.4-01 Generación del certificado de graduación | La RO RHF 8.2 define la graduación como "dar por concluido" el apoyo cuando se cumplió el contrato o su ajuste. No prevé ningún certificado. La conclusión ya queda registrada en el cierre (HU-5.1-01) y en el padrón (HU-5.3-01) |
| 🗑️ Se quita | HU-5.5-01 Formalización y distribución del certificado | Depende de la 5.4-01. Además, las RO no fijan firmas ni plazo de entrega |
| ✏️ Se corrige | HU-4.1-02 Soportes de la solicitud de cheque | El rol "Departamento de Servicios Ambientales" **no aparece en ninguna RO**. La RO RHF 10.1 l y o le da esta tarea al **Área Responsable del Programa** |
| ✏️ Se corrigen | 1.2-01, 1.3-01, 2.1-01, 2.3-01, 2.5-01 a 2.9-01, 3.1-01 a 3.3-01, 4.1-01, 4.1-03, 4.2-01, 5.1-01 y 5.2-01 | Roles y plazos que no coincidían con las RO RHF. Ver "Revisión de roles y plazos contra las RO RHF" |
| ✏️ Se precisa | HU-2.2-01 Visita técnica y evaluación espacial | La hace la **Delegación Regional** (como dice la HU y la RO 10.1 c y f): visita al predio con la poligonal trazada en el mapa, más el cruce con las capas del SIG |
| ➕ Se agrega | **HU-2.7-02 Entrega del PTRFI actualizado** | La RO RHF 8.1.1.2 (párrafo final) pide el PTRFI ajustado en 10 días hábiles cuando la superficie asignada de Restauración Forestal Integral es distinta a la solicitada, y la 8.1.9 b num. 4 permite dar de baja a quien no lo entrega. Ninguna HU del PDF lo cubría. Va dentro del servicio 2.7 (con ese PTRFI se elabora el contrato): no es un servicio nuevo |
| ✏️ Se precisa | HU-5.2-01 Verificación técnica final | En Restauración la visita mide la **superficie trabajada**: con 70 % o más se ajusta el apoyo y con menos procede el reintegro (RO 7.2, 8.1.9 c num. 4 y 10.1 u). Si la persona no avisa el término, la Delegación verifica al vencer la fecha límite (RO 10.1 n y t) |

> **Depuración (diciembre de 2026).** Antes había una HU-2.2-02 y un rol "Técnico de campo". **Se quitaron**
> porque no están en las HU del equipo: la visita de campo es de la Delegación Regional según la HU-2.2-01 y la
> RO RHF 10.1 c y f. La pantalla (con el trazo en el mapa) se quedó igual, ahora en la cuenta de la Delegación.
> También se quitó la firma electrónica del contrato: la RO 10.1 k pide firma y sello en papel a través de las
> Delegaciones, y la HU-2.8-01 solo pide registrar esas firmas. La firma digital del acta de la HU-5.2-01 sí
> se queda porque esa HU la pide ("registrar y firmar digitalmente la inspección final").

---

## Cómo se cumple la HU-2.2-01 en Restauración

### HU-2.2-01 | Visita técnica y evaluación espacial (parte de la visita al predio)

Texto de la HU: "Como **Delegación Regional** o Área Técnica deseo registrar la información de la visita de campo,
evaluar la poligonal y cruzar el polígono con capas geográficas mediante el SIG, considerando los datos técnicos
del predio y las restricciones aplicables, para generar el diagnóstico técnico preliminar".
En Restauración la visita la registra la Delegación con: la poligonal levantada, la cobertura arbórea, la zona
climática, la sobrevivencia (si es preservación), las hectáreas aptas por concepto, la lista de criterios que se
verifican en campo y las fotografías.

| Dato | Valor |
|---|---|
| Rol | Delegación Regional Forestal. En el sistema: `delegacion.<delegacion>@probosque.test` |
| Actividad | Pantalla **Visitas de campo** → "Registrar visita" → PDF del Diagnóstico Técnico |
| API | `GET /api/diagnosticos/guia/?solicitud=<id>`, `POST /api/diagnosticos/registrar/` |
| Fundamento | RO RHF, glosario ("Diagnóstico Técnico": lo emite la Delegación con visitas a predios y el SIG); 10.1 c y f (levantamiento en campo de la poligonal y datos técnicos); 8.1.1.1 a y d (cobertura máxima de 49% y sobrevivencia); 7.2 (hectáreas por concepto); 10.1 s (plantas por hectárea según la cobertura) |

**Criterios de aceptación**

1. Solo ve los predios de **su** delegación (RO 10.1 c: no se reciben solicitudes de otra delegación) y solo los que ya pasaron el cotejo (HU-2.1-01).
2. La poligonal de campo es obligatoria la primera vez y **sustituye** a la del registro. Se entrega de dos formas: **trazándola en el mapa satelital**, a partir del polígono del solicitante (arrastrar puntos, agregar con un clic o con el GPS del celular parado en cada esquina, quitar con un clic), o subiendo el archivo del GPS (KML, KMZ, GeoJSON o Shapefile en .zip). El mapa muestra las dos capas y el porcentaje que coinciden. Si coinciden menos de 90 %, pide anotar la desviación.
3. Cobertura arbórea mayor a 49 % o sobrevivencia menor al mínimo de su zona climática → el diagnóstico sale **No factible** con el motivo escrito.
4. Las hectáreas aptas de un concepto no pasan de lo que se pidió, y la suma no pasa de la superficie de la poligonal.
5. Todos los criterios de campo se contestan con Sí o No y se adjunta al menos una fotografía.
6. El sistema calcula el mínimo y el máximo de plantas (RO 10.1 s) y genera el PDF del Diagnóstico Técnico.
7. Sin diagnóstico, el Área Técnica no puede emitir el dictamen técnico, y la pantalla dice quién sigue. Ya emitido el dictamen, el diagnóstico no se edita.

Estado: ✅. Pruebas: `aprobacion/tests_restauracion.py` (`DiagnosticoTecnicoTests`).

---

## HU agregada

### HU-2.7-02 | Entrega del PTRFI actualizado

**Como** persona beneficiaria de Restauración Forestal Integral **deseo** entregar el Proyecto Técnico de
Restauración Forestal Integral (PTRFI) ajustado a la superficie que me asignaron, **considerando** el plazo de 10
días hábiles posteriores a la notificación (RO RHF 8.1.1.2, párrafo final) y que sin él no se elabora el contrato y el
Comité puede darme de baja (RO RHF 8.1.9 b num. 4), **para** que mi contrato de adhesión se elabore con la superficie
correcta.

| Dato | Valor |
|---|---|
| Rol | Persona beneficiaria (con su cuenta). La Unidad Jurídica lo consulta al elaborar el contrato |
| Actividad | **Mis solicitudes** → panel "PTRFI actualizado" (sube el PDF). En **Contratos**, Jurídica ve el aviso y el enlace al archivo |
| API | `POST /api/documentos/` con `tipo = ptrfiActualizado` (multipart). `GET /api/solicitudes/<id>/` trae `ptrfi_actualizado = {solicitadas, asignadas, fecha_limite, entregado}`, o `null` si no aplica |
| Fundamento | RO RHF 8.1.1.2 (párrafo final: "En caso de ser asignado con superficie diferente a la solicitada…"), 8.1.9 b num. 4 (baja por no entregarlo) y 10.1 k (el contrato se elabora después de la aprobación) |

**Criterios de aceptación**

1. Solo aplica a Restauración Forestal Integral (modalidad uno o dos), cuando la superficie verificada en campo (HU-2.2-01) es distinta a la solicitada y el Comité ya aprobó la solicitud. En los demás casos `ptrfi_actualizado` es `null` y no se pide nada.
2. La persona ve cuántas hectáreas pidió, cuántas le asignaron y la fecha límite (10 días hábiles desde la aprobación del Comité, que es cuando se le notifica). Si ya venció, el aviso cambia de color y dice que el Comité puede darla de baja.
3. Solo se acepta un PDF. Después del cotejo, es el único documento que se le puede agregar al expediente.
4. Sin el PTRFI actualizado, la Unidad Jurídica no puede guardar el contrato ni el Comité enviarlo: Django responde "Falta el PTRFI actualizado…" con el numeral y quién sigue. Ya entregado, el contrato se elabora con la superficie verificada, que la pantalla propone sola (RO 8.1.7 g).
5. La baja por no entregarlo la registra el Comité en **Sanciones y sustituciones** (RO 8.1.9 b num. 4); el sistema no la aplica solo, porque la RO deja a salvo la "causa justificada".

Estado: ✅. Pruebas: `aprobacion/tests_restauracion.py` (`PtrfiActualizadoTests`) y `utilidades/restauracion.test.js`.

---

## HU precisadas

### HU-2.2-01 | Visita técnica y evaluación espacial (cruce con capas)

**Como** Delegación Regional o Área Técnica **deseo** cruzar el polígono del predio con las capas geográficas del
SIG y con las demás solicitudes, **considerando** las áreas elegibles, Bosque de Agua, ANP y zonas críticas,
**para** conocer las restricciones y prioridades del predio antes del dictamen.

**Criterios de aceptación**

1. Las capas se cargan una vez con `python manage.py cargar_zonas <archivo> [--tipo ANP] [--reemplazar]` (GeoJSON, KML o Shapefile en .zip) en la tabla `ZonaEspecial`.
2. La visita de campo y el dictamen técnico muestran cada zona que toca el predio, con las hectáreas encimadas, y el mapa la dibuja.
3. El criterio de priorización **i** de la RO RHF 8.1.2 (Restauración Integral modalidad uno dentro de las áreas elegibles) lo contesta PostGIS. Si no hay capa cargada, queda en "No".
4. Un polígono que se encima con otra solicitud vigente impide el dictamen favorable (RO RHF 8.1.9 b, num. 14).

**Por definir:** no tenemos las capas oficiales de PROBOSQUE ni de la CONANP. `docs/pruebas/zonas_ficticias.geojson` es una capa **ficticia** solo para probar.

Estado: ✅ (con la capa de ejemplo).

### HU-4.1-02 | Soportes de la solicitud de pago (texto corregido)

**Texto original (PDF del equipo):** "Como Departamento de Servicios Ambientales deseo integrar, adjuntar y
consultar la documentación comprobatoria de cada solicitud de cheque…"

**Texto corregido:** **Como** Área Responsable del Programa **deseo** integrar, adjuntar y consultar la
documentación comprobatoria de cada solicitud de pago (cheque o transferencia) y remitirla a la Dirección de
Administración, Finanzas y de Gestión Documental, **considerando** el oficio de solicitud de pago de la Delegación
Regional, los soportes requeridos y su relación con el expediente del beneficiario, **para** sustentar el trámite
de pago.

| Dato | Valor |
|---|---|
| Fundamento | RO RHF 10.1 l) "La Instancia Ejecutora a través del Área Responsable del Programa genera la solicitud del recurso económico posterior a la recepción del oficio de solicitud de pago de la Delegación Regional" y 10.1 o) "…remitirá la solicitud de pago a la Dirección de Administración, Finanzas y de Gestión Documental". Igual en MFS (10.1 k y m) y PSAHEM (10.1 fracc. VIII) |
| Por qué se corrige | Ninguna de las 6 RO menciona un "Departamento de Servicios Ambientales" |
| En el sistema | Pantalla **Solicitudes de cheque**, cuenta `servicios@probosque.test` (la clave interna `servicios` no cambia para no romper a los otros programas); en pantalla, en el PDF y en el historial se llama "Área Responsable del Programa (solicitud de pago)" |
| Pendiente | El **oficio de solicitud de pago de la Delegación** que piden las RO todavía no es un soporte del sistema (los soportes son la solicitud de cheque y el recibo). Se propone al equipo |

### HU-5.2-01 | Verificación técnica final (firma del acta)

**Como** Delegación Regional **deseo** registrar y **firmar digitalmente** la
verificación final en campo, **considerando** la superficie contratada y la trabajada, **para** validar el
cumplimiento antes del cierre (RO RHF 7.2, 8.1.9 c num. 4, 8.2 y 10.1 n, t y u).

| Dato | Valor |
|---|---|
| Rol | Delegación Regional Forestal (`delegacion.<delegacion>@probosque.test`) |
| Actividad | Pantalla **Verificación final** → "Registrar verificación" → PDF del acta |
| API | `GET /api/verificaciones-finales/guia/?solicitud=<id>` y `POST /api/verificaciones-finales/firmar/` (multipart) |
| Base | La app `cierre` del `main` del equipo (sirve a los 6 programas). Restauración le agrega la superficie trabajada, el porcentaje y el ajuste del apoyo |

**Criterios de aceptación**

1. Se verifica con el contrato formalizado y el **aviso de término** (informe final, RO 10.1 t). Si la persona no avisa, la Delegación espera a la fecha límite de las actividades (último día hábil de septiembre; de octubre con Restauración Integral modalidad uno) y después verifica de todos modos, porque la RO 10.1 n le pide verificar todos los predios. Mientras no se pueda, la pantalla muestra el motivo y quién sigue en lugar del formulario.
2. La Delegación marca cada compromiso de Restauración (actividad obligatoria del concepto, actividades alternas, trabajos dentro de los polígonos dictaminados, densidad de plantación y planta establecida; los que no aplican al concepto no aparecen) y captura las **hectáreas trabajadas**, que no pueden pasar de la superficie del contrato (RO 8.1.8 j).
3. El sistema calcula el porcentaje y el resultado: 100 % → cumple; de 70 % a menos de 100 % → **cumple con ajuste** y el apoyo final es la parte proporcional (RO 7.2); menos de 70 % o algún compromiso sin cumplir → **no cumple**: no hay segunda ministración y procede el reintegro (RO 8.1.9 c num. 4 y 10.1 u).
4. Al firmar, la segunda ministración se recalcula sola (RO 7.2 y 10.1 o). Con 70 % exacto no queda segunda: el apoyo termina con la primera (RO 8.1.9 b num. 15). Todo queda en el historial (`VERIFICACION_FINAL` y `MINISTRACION_AJUSTADA`).
5. Firma: nombre y cargo de quien inspecciona. Se guardan la fecha, la hora y un **sello HMAC-SHA256** de los datos (incluye la superficie y el porcentaje). Si alguien cambia un dato después, el sello deja de coincidir y la pantalla lo marca. Es una firma electrónica simple, no la e.firma del SAT.
6. Plazo de la RO 10.1 t (10 días hábiles después de la fecha límite): si se firma después, el historial lo anota como entregado fuera de plazo. No se bloquea, porque la verificación es obligatoria.
7. Una verificación que cumple ya no se cambia. Una que no cumple se puede repetir con una nueva visita mientras el expediente no esté cerrado.
8. El acta en PDF trae la sección "Superficie trabajada y ajuste del apoyo", con la segunda ministración que queda.

Estado: ✅. Pruebas: `cierre/tests_restauracion.py` (11 pruebas) y `utilidades/cierre.test.js`.

### HU-5.1-01 y HU-5.3-01 | Cierre, informe y Padrón en Restauración

Usan las pantallas del `main` (**Cierre** y **Padrón Único**, cuenta `comite@`, que hace de Instancia Ejecutora).
Lo propio de Restauración:

1. El expediente se cierra como **concluido** solo si la verificación final cumple (con o sin ajuste), todas las ministraciones están pagadas (con ajuste, la segunda ya recalculada) y no hay reintegros. El aviso de término aparece en la lista como "Aviso de término de actividades (informe final, RO RHF 10.1 t)".
2. Con una verificación que no cumple, una baja o un reintegro, se cierra como **no concluido** con el motivo escrito. Nunca queda atorado: el cierre "no concluido" siempre está disponible.
3. Solo los concluidos pasan al Padrón Único (HU-5.3-01). El informe estadístico por programa y ejercicio sale en la pantalla **Cierre** (HU-5.1-01).
4. Restauración **no tiene certificado de graduación** (RO 8.2): la pantalla **Certificados** no lista sus expedientes y explica por qué, y Django rechaza generar uno.

Estado: ✅. Pruebas: `cierre/tests_restauracion.py` y `escenario_completo` (llega hasta el Padrón).

---

## Revisión de roles y plazos contra las RO RHF

Se comparó cada HU del PDF del equipo con las RO RHF 2026 (numerales 8.1, 9, 10.1, 10.2 y 15). Abajo va la
tabla de inconsistencias y luego el **texto corregido** de cada HU que cambia. Las HU que no aparecen aquí
quedan igual que en el PDF porque ya coinciden con las RO.

### Inconsistencias encontradas

| HU | Dice el PDF del equipo | Dicen las RO RHF | Corrección |
|---|---|---|---|
| 1.2-01 | El solicitante registra su solicitud en línea | 10.1 c: la recepción es **física** en la Delegación que le corresponde; "en ningún caso" en oficinas centrales | Se precisa: el registro en línea es una **pre-captura**; la solicitud cuenta como recibida cuando la Delegación la recibe y coteja (HU-2.1-01) |
| 1.3-01 | El solicitante sube su Shapefile o KML | 10.1 c y f: la Delegación hace el levantamiento en campo de la poligonal | Se precisa: lo que sube el solicitante es un **croquis de referencia**; la poligonal oficial es la de la visita (HU-2.2-01) |
| 2.1-01 | Avisa faltantes (sin plazo) | 8.1.1.2: la Delegación informa conforme al acuse y hay **5 días hábiles** para entregar lo faltante; si no, se desecha | Se agrega el plazo de 5 días hábiles (ya está en el sistema: `DIAS_SUBSANACION = 5`) |
| 2.3-01 | "Área Técnica" | 10.1 f: el técnico lo emite el **Área Responsable del Programa** | Cambia el rol |
| 2.5-01 | "Instancia Ejecutora o Comité de Admisión"; el Comité revisa la suficiencia | 10.1 f y g: el Área Responsable emite el listado preliminar y **convoca** al Comité; el Comité analiza, valida y autoriza (9.4.3 b). Lista de espera: 10.2 | Se separan los dos papeles |
| 2.6-01 | "Instancia Ejecutora" publica | 10.1 h: el **Área Responsable** tramita la publicación; 9.4.3 b: el Comité autoriza que se dé a conocer en las Delegaciones y en la página web | Cambia el rol y se nombran los dos lugares de publicación |
| 2.7-01 | "Unidad Jurídica" **genera** y valida el contrato | 10.1 j: Jurídica **valida el proyecto** (modelo) de contrato y adenda; 10.1 k: el **Área Responsable elabora** cada contrato | Se separan: Jurídica valida la plantilla, el Área Responsable la llena |
| 2.8-01 | "Instancia Ejecutora" registra la formalización | 10.1 k: las firmas y sellos se recaban **a través de las Delegaciones**; 8.1.1.2 (párrafo final): si la superficie asignada cambia, el PTRFI ajustado se entrega en **10 días hábiles** | Se precisa que las firmas llegan por la Delegación |
| 2.9-01 | El beneficiario captura sus datos al ser aprobado | 8.1.1.2 (párrafo final, "En caso de ser asignado…"): el documento bancario se presenta **al momento de la firma del contrato**; el cambio de cuenta se notifica por escrito | Se precisa el momento |
| 3.1-01 | Reportes **periódicos** | Las RO RHF no piden reportes periódicos. 10.1 t: la persona beneficiaria **informa el término de las actividades** a la Delegación | Cambia a "aviso de término de actividades" (en el sistema: el informe final; el mensual queda opcional, ya no bloquea el pago en RHF) |
| 3.2-01 | "técnico" | 10.1 n, t y u: las **Delegaciones** verifican en los predios, levantan minutas y mandan el formato de verificación al Área Responsable en **10 días hábiles** tras la fecha límite; 15: el Área Responsable evalúa | Cambia el rol a Delegación (verifica) + Área Responsable (evalúa) |
| 3.3-01 | "30 días para recoger la planta" | 8.1.7 e: **15 días hábiles** después de entregar el Vale de Salida; 10.1 i: el aviso va por la Delegación, con carta compromiso; no aplica a Restauración Integral Modalidad uno (8.1.7 d) | Cambia el plazo (el sistema ya usa 15 hábiles: `PLAZO_RECOLECCION`) |
| 4.1-01 | "Secretaría Técnica del Comité" asigna las ministraciones | 9.4.1: la Secretaría Técnica es la persona titular de PROBOSQUE, no un área operativa. 10.1 l y o: el **Área Responsable** genera las solicitudes de pago (70 % y 30 %) | Cambia el rol |
| 4.1-02 | Ya corregida (Área Responsable) | 10.1 l y o | Sin cambio |
| 4.1-03 | Finanzas | 10.1 a y m: paga cuando lo pide la Dirección de Restauración y con el contrato firmado | Coincide; se agrega la condición del contrato firmado |
| 4.2-01 | Jurídica gestiona el reintegro | 10.1 b y 9.4.3 e: Jurídica gestiona la devolución **previo acuerdo e instrucción del Comité** | Se agrega el acuerdo del Comité |
| 5.1-01 | "Instancia Ejecutora" emite informes | 10.1 p y w, 15: el **Área Responsable** emite los listados finales para el Comité y el informe anual | Cambia el rol |
| 5.2-01 | Delegación firma la inspección final | 10.1 n y t: coincide | Se agrega el plazo de 10 días hábiles |
| 1.1-01 | "Director General" | 13.2: la Convocatoria la emite PROBOSQUE (Instancia Responsable, 9.1), cuyo titular es la Dirección General | Coincide; sin cambio |

### Textos corregidos

**HU-1.2-01 | Integración de la solicitud y documentación**
Como solicitante deseo pre-capturar mi solicitud con los datos generales y adjuntar la documentación requerida,
considerando los requisitos de la RO RHF 8.1.1.2 y que la recepción formal es en la Delegación Regional Forestal que
me corresponde (RO 10.1 c), para llevar mi expediente listo a la ventanilla.

**HU-1.3-01 | Carga de información geográfica del predio**
Como solicitante deseo adjuntar un croquis o archivo de ubicación de mi predio (Shapefile o KML), considerando que la
poligonal oficial la levanta la Delegación en la visita técnica (RO 10.1 c y f) y la superficie mínima de 0.5 ha con
polígonos de al menos 0.25 ha (RO 10.1 r), para que la Delegación ubique el predio.

**HU-2.1-01 | Recepción y validación de expedientes**
Como Delegación Regional deseo recibir y revisar los documentos de las solicitudes y avisar los faltantes conforme al
acuse, considerando los requisitos de integración y el plazo de 5 días hábiles para entregarlos (RO 8.1.1.2), para
determinar qué solicitudes están completas y cuáles se desechan.

**HU-2.3-01 | Emisión de dictamen técnico**
Como Área Responsable del Programa deseo consultar los expedientes, revisar el diagnóstico de la visita técnica y
emitir el dictamen técnico, considerando la información que levantó la Delegación (RO 10.1 f), para determinar si la
solicitud es factible o no factible.

**HU-2.5-01 | Consolidación y aprobación de listados**
Como Área Responsable del Programa deseo integrar los dictámenes jurídico y técnico en el listado preliminar de
factibles y no factibles y presentarlo al Comité (RO 10.1 f y g); y como Comité deseo analizarlo, validarlo y
autorizar las solicitudes con recurso, dejando en espera las factibles sin suficiencia presupuestal (RO 9.4.3 b y
10.2), para identificar las solicitudes aprobadas, rechazadas y en espera.

**HU-2.6-01 | Publicación y notificación de resultados**
Como Área Responsable del Programa deseo tramitar la publicación de los listados autorizados por el Comité en las
Delegaciones Regionales y en la página web de PROBOSQUE y mostrar el resultado a cada solicitante, considerando la
protección de datos personales (RO 9.4.3 b, 10.1 h y 14), para informar el resultado de las solicitudes.

**HU-2.7-01 | Estructuración y validación de contratos**
Como Unidad Jurídica deseo revisar la fundamentación legal y validar el proyecto de contrato de adhesión (y de
adenda) (RO 10.1 j); y como Área Responsable del Programa deseo elaborar con ese modelo el contrato de cada persona
beneficiaria con sus datos y la superficie aprobada (RO 10.1 k), para contar con un contrato listo para firma.

**HU-2.8-01 | Formalización de contratos y asignación de fechas**
Como Área Responsable del Programa deseo registrar el contrato de adhesión firmado y sellado que la Delegación Regional
recabó, adjuntar los soportes (incluyendo el documento bancario) y asignar la fecha límite de las actividades,
considerando la RO 10.1 k y t, para tener el expediente formalizado.

**HU-2.9-01 | Recepción de datos bancarios**
Como persona beneficiaria deseo capturar mi CLABE y adjuntar el documento bancario a mi nombre, considerando que se
presenta al firmar el contrato y que un cambio de cuenta se notifica por escrito (RO RHF 8.1.1.2, párrafo final), para recibir las dos ministraciones por transferencia.

**HU-3.1-01 | Aviso de término de actividades**
Como persona beneficiaria deseo informar a la Delegación Regional el término de las actividades comprometidas y
adjuntar sus soportes, considerando la fecha límite de septiembre u octubre según el concepto (RO 10.1 t), para que
la Delegación programe la verificación.

**HU-3.2-01 | Seguimiento e inspecciones**
Como Delegación Regional deseo verificar en campo las acciones del contrato, registrar las minutas de acompañamiento
y el formato de verificación de conclusión, y enviarlo al Área Responsable dentro de los 10 días hábiles siguientes a
la fecha límite (RO 10.1 n, t y u), para que el Área Responsable evalúe el cumplimiento (RO 15).

**HU-3.3-01 | Vale y entrega de planta**
Como responsable de entrega de planta deseo emitir y consultar el vale de salida, registrar la carta compromiso y la
entrega, considerando que se notifica a través de la Delegación (RO 10.1 i), el plazo de 15 días hábiles para
recoger la planta y que no aplica a Restauración Integral Modalidad uno (RO 8.1.7 d y e), para dar
seguimiento completo al trámite.

**HU-4.1-01 | Gestión de ministraciones**
Como Área Responsable del Programa deseo consultar los expedientes y asignar las dos ministraciones (70 % y 30 %) de
cada persona beneficiaria, considerando el oficio de solicitud de pago de la Delegación y el ajuste del listado de
quienes concluyeron (RO 10.1 l y o), para organizar la entrega del recurso.

**HU-4.1-03 | Emisión de cheques o depósitos** (se agrega la condición)
… considerando el importe, la fecha, la referencia, el estado del pago y que el contrato esté firmado y sellado
(RO 10.1 a y m) …

**HU-4.2-01 | Gestión y notificación de reintegros** (se agrega la condición)
… considerando la causa de devolución, **el acuerdo e instrucción del Comité** (RO 10.1 b y 9.4.3 e) y, cuando
exista una determinación autorizada, el registro del bloqueo …

**HU-5.1-01 | Cierre de expediente e informe final**
Como Área Responsable del Programa deseo consolidar el expediente, emitir los listados de resultados finales para el
Comité y el informe anual a la Instancia Normativa (RO 10.1 p y w, 15), para dejar constancia de los resultados del
programa y de cada persona beneficiaria.

**HU-5.2-01 | Verificación técnica final** (se agrega el plazo)
… y entregar el formato de verificación al Área Responsable dentro de los 10 días hábiles siguientes a la fecha
límite de conclusión (RO 10.1 t) …

### Qué cambia en el sistema y qué no

- **Ya coincide con la corrección:** 5 días hábiles de subsanación, 15 días hábiles del vale de planta, firma del
  contrato en papel, verificación final por la Delegación, solicitud de pago por el Área Responsable.
- **No se movió código** en esta revisión: las cuentas demo (`tecnico`, `comite`, `juridico`) son compartidas con
  los otros 5 programas. En Restauración se leen así:
  - `tecnico@probosque.test` (Área Técnica) = Área Responsable del Programa cuando dictamina (HU-2.3-01).
  - `comite@probosque.test` (Instancia Ejecutora / Comité) = Área Responsable cuando hace listados, contratos,
    formalización y ministraciones; Comité cuando autoriza.
- **Por decidir (cambian pantallas compartidas):**
  1. Que el registro en línea sea solo pre-captura (HU-1.2-01) o dejarlo como está y declararlo una mejora.
  2. Que las inspecciones de la HU-3.2-01 pasen de la cuenta `tecnico` a la Delegación.
  3. Que la elaboración del contrato pase de Jurídica a la cuenta del Área Responsable (HU-2.7-01).
  4. Que el reintegro pida registrar el acuerdo del Comité (HU-4.2-01).
- **En las RO y sin HU** (cómo quedó cada una):
  - PTRFI ajustado en 10 días hábiles (8.1.1.2): ✅ nueva **HU-2.7-02**.
  - Sanciones (8.1.9) y sustitución con lista de espera (10.2): ✅ con la pantalla **Sanciones y sustituciones**
    del `main`, que hizo el compañero de Manejo Forestal para todos los programas (N9 y N21). Sus causas citan los
    incisos de la RO de MFS; en Restauración corresponden a la RO RHF 8.1.9 a, b y c.
  - Aviso de conflictos en 15 días hábiles (8.1.7 i): ✅ se registra en esa misma pantalla como sanción con causa
    "Conflicto o litigio".
  - Adenda (10.1 j): **por definir**. El ajuste de superficie no necesita adenda en el sistema: el acta sellada de la
    verificación y la segunda ministración recalculada dejan constancia. Si el Comité la pide, se agrega como soporte.
  - Reintegro del valor de la planta (8.1.9 c num. 5): **por definir**. Depende del tabulador de la Secretaría de
    Finanzas, que no tenemos; el reintegro se captura con su importe en **Reintegros** (HU-4.2-01).
  - Capacitación (8.1.7 c) y quejas (18): fuera de alcance (no hay servicio en el archivo general).
- **Orden del listado (HU-2.5-01):** se queda como en el `main`. En Restauración se asigna por **fecha de registro**
  cuando no alcanza el presupuesto (RO RHF 8.1.2 n, punto 7). Los criterios de priorización a–o se siguen contestando
  en el dictamen técnico y el Comité ve su porcentaje, pero no reordenan; el inciso m (predio de una dependencia
  pública) sí manda la solicitud al final. Si el equipo decide otra cosa, solo cambia `aprobacion/priorizacion.py`.

---

## Lista final de Restauración

| HU | Título | Estado |
|---|---|---|
| 1.1-01 | Emisión y publicación de convocatorias | ✅ |
| 1.1-02 | Consulta de convocatorias y requisitos | ✅ |
| 1.2-01 | Integración de la solicitud y documentación | ✅ |
| 1.2-02 | Registro de solicitudes en ventanilla | ✅ Recepción → "Registrar en ventanilla" (queda `origen = VENTANILLA`) |
| 1.3-01 | Carga de información geográfica del predio | ✅ |
| 2.1-01 | Recepción y validación de expedientes | ✅ |
| 2.2-01 | Visita técnica y evaluación espacial (cruce con capas) | ✅ |
| 2.3-01 | Emisión de dictamen técnico | ✅ |
| 2.4-01 | Emisión de dictamen jurídico | ✅ |
| 2.5-01 | Consolidación y aprobación de listados | ✅ |
| 2.6-01 | Publicación y notificación de resultados | ✅ |
| 2.7-01 | Estructuración y validación de contratos | ✅ (la superficie verificada se propone sola; sin la validación de Jurídica el Comité no puede enviarlo) |
| **2.7-02** | **Entrega del PTRFI actualizado** (nueva) | ✅ Mis solicitudes → "PTRFI actualizado"; sin él no hay contrato |
| 2.8-01 | Formalización de contratos y asignación de fechas | ✅ |
| 2.9-01 | Recepción de datos bancarios | ✅ |
| 3.1-01 | Reportes de cumplimiento (en RHF: aviso de término de actividades) | ✅ |
| 3.2-01 | Seguimiento e inspecciones | ✅ |
| 3.3-01 | Vale y entrega de planta | ✅ |
| 4.1-01 | Gestión de ministraciones | ✅ |
| 4.1-02 | Soportes de la solicitud de cheque | ✅ |
| 4.1-03 | Emisión de cheques o depósitos | ✅ |
| 4.1-04 | Notificación de pago disponible | ✅ |
| 4.2-01 | Gestión y notificación de reintegros | ✅ (registrar la devolución: hoy en el admin) |
| 4.2-02 | Consulta del requerimiento de reintegro | ✅ |
| 5.1-01 | Cierre de expediente e informe final | ✅ Cierre (concluido o no concluido, informe estadístico) |
| 5.2-01 | Verificación técnica final (con firma) | ✅ Verificación final: superficie trabajada, ajuste del 70 % y sello |
| 5.3-01 | Envío de datos finales al Padrón Único | ✅ Padrón Único (solo concluidos) |
| ~~5.4-01~~ | ~~Generación del certificado de graduación~~ | 🗑️ No aplica a RHF |
| ~~5.5-01~~ | ~~Formalización y distribución del certificado~~ | 🗑️ No aplica a RHF |

Total: **27 historias de Restauración** (28 del PDF − 2 quitadas + 1 agregada). **Las 27 están completas.**
El módulo 5 ya está sobre la app `cierre` del `main` del equipo (diciembre de 2026). Los textos corregidos de cada
HU están en "Revisión de roles y plazos contra las RO RHF".
