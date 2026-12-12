# Restauración Hidrológico-Forestal (RHF) en el sistema

**Idea central:** las Reglas de Operación (RO) de RHF piden cosas físicas, como ir al predio, medir la superficie o revisar escrituras. El sistema no puede hacerlas, pero sí puede **obligar a que cada paso quede registrado**. Cada paso se registra con una lista de Sí/No que cita el inciso de las RO, evidencia (polígono y fotos) y un PDF firmable. Además, el sistema **bloquea el avance cuando una regla no se cumple, y siempre dice por qué y quién sigue**.

Todo lo que está aquí sale de una Historia de Usuario (HU) y de un numeral de las RO RHF 2026. No se agregaron servicios nuevos al archivo general. La lista depurada de HU (sin el certificado de graduación, que la RO RHF no prevé) está en [`HISTORIAS_RHF.md`](HISTORIAS_RHF.md).

---

## 1. Flujo completo y quién hace cada paso

| # | Paso (RO) | HU | Rol en el sistema | Pantalla | PDF |
|---|---|---|---|---|---|
| 1 | Solicitud con superficie por concepto y modalidad (RO 7.1, 8.1.1.2) | HU-1.2-01 | Solicitante (sin cuenta) | Registro (FO-PB-501A) | Acuse |
| 2 | Cotejo de documentos y subsanación (RO 8.1.1.2) | HU-2.1-01 | Delegación (ventanilla) | Recepción | — |
| 3 | **Se desecha si no subsana a tiempo** (RO 8.1.1.2, último párrafo) | HU-2.1-01 | Delegación (ventanilla) | Recepción → "Desechar por plazo vencido" | — |
| 4 | **Visita técnica: Diagnóstico Técnico** (glosario, RO 8.1.7 b, 10.1 c y f) y cruce con capas del SIG (RO 8.1.2 i) | HU-2.2-01 | Delegación Regional | Visitas de campo | Diagnóstico Técnico |
| 5 | Dictamen técnico: criterios de selección y priorización (RO 8.1.1.1 y 8.1.2) | HU-2.3-01 | Área Técnica | Dictamen técnico | Dictamen técnico |
| 6 | Dictamen jurídico: requisitos legales (RO 8.1.1.2, 8.1.1.1 f, g, i, k, n, o, p) | HU-2.4-01 | Unidad Jurídica | Dictámenes | Dictamen jurídico |
| 7 | Monto según la superficie **verificada** (RO 7.2) | HU-2.5-01 | Comité | Listados | — |
| 7b | **PTRFI actualizado** si la superficie asignada de Restauración Integral cambió (RO 8.1.1.2, 8.1.9 b num. 4) | HU-2.7-02 (nueva) | Beneficiario | Mis solicitudes | — |
| 8 | Contrato por la superficie verificada (RO 8.1.7 g) | HU-2.7-01 | Unidad Jurídica | Contratos | Contrato con cláusulas RHF |
| 9 | Planta: sin planta en modalidad uno; tope de plantas por ha (RO 7.1 y 10.1 s) | HU-3.3-01 | Vivero | Entrega de planta | Vale de planta |
| 10 | Aviso de término (informe final) (RO 10.1 t) | HU-3.1-01 | Beneficiario | Mis solicitudes | — |
| 11 | **Verificación final en campo, ajuste de superficie y firma del acta** (RO 10.1 n, t y u, 8.1.9 c num. 4) | HU-5.2-01 | Delegación Regional | Verificación final | Acta de verificación sellada |
| 12 | Segunda ministración ajustada o cancelada (RO 7.2 y 8.1.9 c) | HU-4.1-02 | Área Responsable del Programa | Solicitudes de cheque | — |
| 13 | Cierre del expediente (concluido o no concluido) e informe estadístico (RO 8.2, 10.1 p y w) | HU-5.1-01 | Instancia Ejecutora (`comite@`) | Cierre | — |
| 14 | Envío de los concluidos al Padrón Único; **sin certificado** (RO 8.2) | HU-5.3-01 | Instancia Ejecutora (`comite@`) | Padrón Único | — |

**Roles (la analogía de "si no puedo correr, no me dejan correr"):** cada cuenta solo ve sus pantallas. Si alguien entra a una pantalla que no es suya, le aparece "Sin acceso". La Delegación de Amecameca solo ve los predios de Amecameca (RO 10.1 c).

---

## 2. Reglas convertidas en mecanismos (y su justificación)

### Paso 3 · Desechar por plazo vencido (HU-2.1-01)
- **Por qué existe:** antes, una solicitud en subsanación se quedaba atorada para siempre si el solicitante no respondía. Las RO dicen "se tendrá por desechada".
- **Cómo funciona:** mientras el plazo corre, el botón está **deshabilitado** y la pantalla dice hasta cuándo puede subsanar. Al vencer, el botón se habilita. La solicitud pasa a **No factible** y el historial guarda la nota "Solicitud desechada: no se entregó la documentación faltante dentro del plazo".

### Paso 4 · Diagnóstico Técnico y cruce con capas (HU-2.2-01): la visita al predio
La visita es física. En el sistema se vuelve un formulario con:

| Qué se captura | Por qué (RO) | Qué valida el sistema |
|---|---|---|
| Poligonal levantada en campo: **trazada en el mapa satelital** (parte del polígono del solicitante; puntos arrastrables, clic o GPS para agregar) o archivo del GPS (KML, KMZ, GeoJSON o Shapefile .zip) | RO 8.1.7 b y 10.1 c | Obligatoria la primera vez. **Sustituye** al polígono del registro: desde aquí PostGIS usa lo medido |
| Cobertura arbórea % | RO 8.1.1.1 a | Más de 49% → **No factible** (motivo escrito) |
| Zona climática (templada o cálida) | RO 10.1 s | Define las plantas por hectárea |
| Sobrevivencia % (solo Preservación) | RO 8.1.1.1 d | Debajo de 70% (templada) o 40% (cálida) → No factible |
| Hectáreas aptas por concepto | RO 7.2 | **Nunca más de lo que pidió**, y la suma no puede pasar del polígono |
| Lista de campo: uso de suelo (b) y dentro del Edomex (e), más la priorización que se ve en campo | RO 8.1.1.1 y 8.1.2 | Todo debe contestarse con Sí o No |
| Fotografías | Evidencia | Al menos una JPG o PNG |

- **Resultado:** el sistema calcula **Factible / No factible** y guarda los **motivos** (por ejemplo, "cobertura 55% mayor al 49%"). También calcula **cuántas plantas** caben (mínimo y máximo, RO 10.1 s).
- **Capas del SIG (HU-2.2-01):** el mapa dibuja las zonas especiales que toca el predio (áreas elegibles, Bosque de Agua, ANP, zonas críticas) con sus hectáreas. Se cargan con `cargar_zonas`; la capa de `docs/pruebas/zonas_ficticias.geojson` es **ficticia**. El criterio de priorización **i** (RO 8.1.2 i) lo contesta PostGIS.
- **Cuándo ya no se puede editar:** cuando el Área Técnica emite el dictamen técnico. Es lo justo: el dictamen se emitió con esos datos. La pantalla muestra el motivo en vez de un formulario roto.

### Paso 5 · Dictamen técnico (HU-2.3-01)
- **Sin Diagnóstico Técnico no hay dictamen técnico.** La pantalla dice: "La Delegación Regional todavía no registra el Diagnóstico Técnico…". Así no queda un callejón sin salida: se sabe quién sigue.
- **Criterios de selección** (obligatorios): unos los contesta el sistema (cobertura, superficie mínima, sobrevivencia, **sobreposición con otras solicitudes por PostGIS**), otros vienen de la visita y otros los revisa el área en gabinete. **Con un solo "No", el botón "Emitir favorable" se deshabilita** y se lista qué criterio falló.
- **Criterios de priorización:** no eliminan a nadie. El Comité ve el porcentaje cumplido, pero **el listado se ordena por fecha de registro**, porque la RO RHF 8.1.2 n, punto 7, manda asignar así cuando no alcanza el presupuesto (regla `FECHA` de `aprobacion/priorizacion.py`, como en el `main`). El inciso m sí cuenta: un predio de una dependencia pública va al final. *Por definir con el Comité:* las RO no les asignan puntos, así que todos pesan igual.

### Paso 6 · Dictamen jurídico (HU-2.4-01)
- Lista de requisitos legales con su inciso: identificación y CURP, propiedad, representación, segunda persona beneficiaria, sanciones, litigios, órganos vigentes y servidor público.
- El inciso **f** (Listado de Incumplidos y reintegros pendientes) lo contesta **el sistema**: busca si la persona tiene un reintegro con bloqueo. Si lo tiene, aparece el aviso del bloqueo y el dictamen solo puede ser desfavorable.
- Cualquier "No" **deshabilita "Emitir favorable"**. El fundamento del PDF incluye los requisitos no cumplidos.

### Pasos 7 a 9 · Monto, contrato y planta
- El monto se calcula con las **hectáreas verificadas en campo** y la tarifa de cada concepto (RO 7.2). Para el Comité es un dato calculado, no capturado.
- El contrato **debe** tener la superficie verificada (RO 8.1.7 g). La pantalla **Contratos** la propone sola y la muestra junto a la solicitada; si Jurídica escribe otra, el sistema la rechaza.
- **PTRFI actualizado (HU-2.7-02, RO 8.1.1.2):** si en Restauración Forestal Integral se asignaron menos (o más) hectáreas de las pedidas, la persona beneficiaria entrega el PTRFI ajustado en PDF desde **Mis solicitudes**, a más tardar 10 días hábiles después de la aprobación. Sin él, Jurídica no puede guardar el contrato ni el Comité enviarlo, y el mensaje dice quién sigue. Si no lo entrega, el Comité puede darla de baja en **Sanciones y sustituciones** (RO 8.1.9 b num. 4) y entra alguien de la lista de espera (RO 10.2).
- **Planta:** en Restauración Integral modalidad uno no se emite vale (RO 7.1). Los vales no pueden sumar más del máximo de plantas del diagnóstico (RO 10.1 s).

### Paso 11 · Verificación final (HU-5.2-01)
Usa la pantalla **Verificación final** del `main` (sirve a los 6 programas). Restauración le agrega la superficie y el ajuste.

- **Cuándo se puede verificar:** con el contrato formalizado y el **aviso de término** del beneficiario (informe final, RO 10.1 t). Si la persona no avisa, la Delegación espera a la **fecha límite de las actividades** (último día hábil de septiembre; de octubre con Restauración Integral modalidad uno) y después verifica de todos modos, porque la RO 10.1 n le pide verificar todos los predios. Así no queda un callejón sin salida. Mientras no se pueda, la pantalla muestra el motivo en lugar del formulario.
- **Se captura:** las hectáreas trabajadas (no más de las del contrato, RO 8.1.8 j), los compromisos de Restauración con Sí/No (actividad obligatoria, alternas, polígonos, densidad y planta; los que no aplican al concepto no aparecen), observaciones, nombre y cargo de quien firma y, si se quiere, el acta escaneada en PDF.
- **Firma del acta:** se guardan la fecha, la hora y un **sello HMAC-SHA256** de los datos, que aparece en el PDF; si alguien cambia un dato después, el sello deja de coincidir y la pantalla lo marca.
- **Plazo (RO 10.1 t):** el formato se entrega 10 días hábiles después de la fecha límite. Si se firma después, el historial lo anota como fuera de plazo.
- **Cálculo (RO 7.2, 8.1.9 c num. 4 y 10.1 u):**

| Superficie trabajada | Resultado | Apoyo final | Segunda ministración |
|---|---|---|---|
| 100 % y compromisos cumplidos | Cumple | 100 % | 30 % |
| 70 % a 99 % y compromisos cumplidos | Cumple con ajuste | total × % trabajado | lo que falte después de la primera (con 70 % exacto no hay segunda, 8.1.9 b num. 15) |
| Menos de 70 % o algún compromiso sin cumplir | No cumple | solo la primera (70 %) | **no se paga**; procede el reintegro (HU-4.2-01) |

- **Una verificación que cumple ya no se modifica.** Una que no cumple se puede repetir con una nueva visita mientras el expediente no esté cerrado.

### Paso 12 · Segunda ministración (HU-4.1-02)
Al firmar la verificación que cumple, la segunda ministración se **recalcula sola** y el historial lo anota (`MINISTRACION_AJUSTADA`). El Área Responsable del Programa **no puede turnarla** sin el aviso de término y la verificación final, ni si la verificación no cumple: la pantalla dice qué falta y quién sigue.

### Pasos 13 y 14 · Cierre y Padrón Único (HU-5.1-01 y HU-5.3-01)
- **Concluido** solo con la verificación que cumple (con o sin ajuste), todo pagado y sin reintegros. Si no, se cierra como **no concluido** con el motivo, que siempre está disponible.
- Los concluidos se envían al **Padrón Único**. El informe estadístico por programa y ejercicio está en la pantalla **Cierre**.
- **Sin certificado de graduación:** la RO 8.2 solo da "por concluido" el apoyo. La pantalla **Certificados** no lista los expedientes de Restauración y explica por qué.

---

## 3. Cambios en la base de datos (cómo explicarlo al profe)

**Idea para contestar:** "Cada cosa que pasa una sola vez por solicitud vive en su propia tabla, ligada uno a uno con la solicitud. Las cosas que pueden ser varias (hectáreas por concepto, fotos) van en tablas hijas. Así no se repiten datos, y si se borra una visita se borran sus fotos."

| Tabla nueva | Relación | Qué guarda | Por qué así |
|---|---|---|---|
| `aprobacion_diagnosticotecnico` | **1 a 1** con `registro_solicitud` (la llave primaria ES la solicitud) | Fecha de la visita, técnico, zona climática, vegetación, cobertura, sobrevivencia, archivo y **polígono PostGIS** medido, respuestas de la lista (JSON), resultado y motivos | Hay una sola visita válida por solicitud. Si se corrige, se actualiza la misma fila |
| `aprobacion_superficieconcepto` | **1 a muchos** desde el diagnóstico | concepto + hectáreas | Un predio puede tener 1 a 4 conceptos. Tenerlos como filas (y no como columnas fijas) permite sumarlos y validarlos. Una **restricción única** (`un_concepto_por_diagnostico`) impide repetir un concepto |
| `aprobacion_evidenciadiagnostico` | **1 a muchos** desde el diagnóstico | foto, descripción | Puede haber muchas fotos |
| `cierre_verificacionfinal` (del `main`) | **1 a 1** con la solicitud | Fecha, compromisos (JSON), resultado, observaciones, acta, firmante, cargo y sello. Restauración agrega la superficie trabajada y, calculados por el sistema, la superficie asignada, el % y el monto final | Una sola verificación final por contrato (si no cumple, la nueva visita la reemplaza) |
| `cierre_cierre` (del `main`) | **1 a 1** con la solicitud | Resultado (concluido o no), observaciones, fecha y envío al Padrón Único | Un expediente se cierra una vez |

**Preguntas probables:**
- **¿Está normalizado?** Sí. Cada dato vive en un solo lugar: el nombre del solicitante sigue en `Solicitud`, y el diagnóstico solo apunta a ella con su llave. Los conceptos y las fotos que se repiten van en tablas hijas, no en columnas `foto1`, `foto2`.
- **¿Por qué las respuestas de la lista están en JSON?** Los **textos** de los criterios no se guardan en la base: están en el código (`aprobacion/criterios_rhf.py`) con su inciso de las RO, una sola vez. En la base solo se guarda `{inciso: Sí/No}`. Si las RO cambian el texto, no hay que migrar datos.
- **¿Hay jerarquía?** Sí. `Programa → Convocatoria → Solicitud`, y de la solicitud cuelgan `DiagnosticoTecnico → SuperficieConcepto / Evidencia`, `Dictamen` (técnico y jurídico), `Contrato`, `Ministracion`, `VerificacionFinal` y `Cierre`.
- **¿Se puede borrar una solicitud con diagnóstico?** No: la relación usa `PROTECT`. Las fotos usan `CASCADE` con su diagnóstico.
- **¿Qué se calcula y no se captura?** El resultado, los motivos, las plantas, el puntaje, el monto final y la segunda ministración. Nadie los escribe a mano, así que no se pueden "maquillar".

```plantuml
@startuml
hide circle
skinparam linetype ortho
entity "Solicitud" as S { *id : PK
  folio
  estado
  poligono (PostGIS)
  monto_aprobado }
entity "DiagnosticoTecnico" as D { *solicitud_id : PK, FK
  fecha_visita
  tecnico
  zona_climatica
  cobertura_arborea
  sobrevivencia
  poligono (PostGIS)
  respuestas (JSON)
  resultado
  motivos (JSON) }
entity "SuperficieConcepto" as SC { *id : PK
  diagnostico_id : FK
  concepto
  hectareas
  <<unique (diagnostico, concepto)>> }
entity "EvidenciaDiagnostico" as ED { *id : PK
  diagnostico_id : FK
  foto }
entity "Dictamen" as DI { *id : PK
  solicitud_id : FK
  tipo (TECNICO / JURIDICO)
  evaluacion (JSON)
  puntaje }
entity "Contrato" as C { *id : PK
  solicitud_id : FK único
  superficie }
entity "Ministracion" as M { *id : PK
  solicitud_id : FK
  numero
  monto }
entity "VerificacionFinal" as V { *solicitud_id : PK, FK
  compromisos (JSON)
  superficie_trabajada
  porcentaje
  resultado
  monto_final
  sello }
entity "Cierre" as CI { *solicitud_id : PK, FK
  resultado
  padron_enviado_el }
S ||--o| D
D ||--o{ SC
D ||--o{ ED
S ||--o{ DI
S ||--o| C
S ||--o{ M
S ||--o| V
S ||--o| CI
@enduml
```

---

## 4. Vacíos de las RO (se declaran "por definir")
- **Peso de los criterios de priorización:** las RO no les dan puntos. Se muestra el porcentaje cumplido con pesos iguales; el orden lo da la fecha de registro (8.1.2 n, punto 7).
- **Criterios comparativos** g, j y k de priorización (comparan solicitudes entre sí): no caben en un Sí/No, así que quedan fuera de la lista.
- Años de Preservación: el formulario usa 2022 a 2024, como el FO-PB-501A.
- **Adenda** del contrato por el ajuste de superficie (10.1 j): el acta sellada y la segunda ministración recalculada dejan constancia; si el Comité pide la adenda, se agrega como soporte.
- La RO dice "10 días hábiles posteriores a la notificación" para el PTRFI actualizado: se cuentan desde la aprobación del Comité.
- El **tabulador del valor de la planta** para el reintegro no está en las RO.
- Festivos: `plazos.py` no los descuenta.

## 5. Cómo probarlo
1. `docker compose exec backend python manage.py datos_prueba`: crea `RHF-2026-0008` en dictamen (Amecameca).
2. Entra como `delegacion.amecameca@probosque.test` (clave `probosque2026`) → **Visitas de campo** → registra la visita con `docs/pruebas/predio_las_trancas.kml` y una foto. Descarga el PDF.
3. Entra como `tecnico@probosque.test` → **Dictamen técnico**. Con los datos de prueba el polígono se encima con otras solicitudes (todas usan el mismo KML), así que el sistema **solo deja emitir desfavorable** y explica por qué.
4. Entra como `juridico@probosque.test` → **Dictámenes** → contesta la lista legal.
5. Todo el trámite de una vez: `docker compose exec backend python manage.py escenario_completo --porcentaje 85` lleva un expediente del registro al Padrón Único con un ajuste del 85 % (sin `--porcentaje`, 100 %).
6. Pruebas automáticas: `docker compose exec backend python manage.py test registro aprobacion seguimiento finanzas cierre` y `npm test`.
