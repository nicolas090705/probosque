# Plantaciones Sustentables (PS) en el sistema

**Idea central:** el sistema ya llevaba una solicitud de Plantaciones por todo el trámite igual que a los otros
programas. Lo que faltaba eran las reglas propias de sus Reglas de Operación (RO PS 2026, Gaceta del 27 de enero
de 2026): cuánto dinero y cuánta planta toca según el concepto, y cuánto se paga al final según lo que de verdad
se plantó. Ahora **esos números los calcula el sistema y nadie los escribe a mano**, y el trámite **se detiene con
el motivo escrito** cuando una regla no se cumple.

No se agregaron servicios al archivo general ni pantallas nuevas: todo entra como validación dentro de las
historias de usuario que ya existían. La revisión de las historias contra las 38 necesidades del programa está en
[`HISTORIAS_PS.md`](HISTORIAS_PS.md).

---

## 1. Qué se agregó

| # | Regla de las RO | HU | Dónde se ve | Qué hace el sistema |
|---|---|---|---|---|
| 1 | Tres conceptos de apoyo con superficie mínima y máxima (RO 7.2) | HU-1.2-01 | Registro (FO-PB-501A) | No registra la solicitud si la superficie sale del rango del concepto o si el desglose suma más que lo solicitado |
| 2 | Monto por hectárea (RO 7.2) | HU-2.5-01 | Listados | El monto es tarifa × superficie; el Comité no puede aprobar otro |
| 3 | Planta por hectárea (RO 7.2, tabla "Apoyos por hectárea") | HU-3.3-01 | Entrega de planta | Muestra cuánta planta corresponde y no deja que los vales amparen más |
| 4 | Actividades hasta el último día hábil de septiembre (RO 7.2, criterio general 5) | HU-2.8-01 | Formalización | La fecha límite de las obligaciones no puede pasar de ese día |
| 5 | Verificación en campo: planta en el 100% de la superficie y mínimo 70% ejecutado (RO 7.2, criterios generales 9 y 10) | HU-3.2-01 | Seguimiento | La evaluación final pide el porcentaje ejecutado y si la planta quedó distribuida; con eso decide "cumple" o "no cumple" |
| 6 | Segunda ministración "del 30% o la parte proporcional del porcentaje realizado" (RO 7.2) | HU-4.1-02 | Solicitudes de cheque | Al turnarla, ajusta el monto a lo ejecutado y lo anota en el historial |
| 7 | Menos del 70% → reintegro (RO 8.1.9 c, inciso c) | HU-4.1-02 y HU-4.2-01 | Solicitudes de cheque | No deja turnar la segunda ministración y dice que corresponde el reintegro |
| 8 | Concepto III sin recurso económico (RO 7.2 III) | HU-4.1-01 | Ministraciones | No se asignan ministraciones: el apoyo es la planta |

### Conceptos, montos y planta (RO 7.2)

| Concepto | Monto | Superficie | Planta por hectárea |
|---|---|---|---|
| I. Plantación Forestal Comercial maderable y no maderable | $10,000/ha (70% y 30%) | 1 a 150 ha | Maderable 1,100 · Navideño 2,000 a 2,500 · No maderables 800 a 2,500 |
| II. Mantenimiento de plantaciones y sistemas agroforestales | $5,000/ha (70% y 30%) | 0.5 a 150 ha | Reposición, hasta 1,250 |
| III. Mantenimiento de plantaciones navideñas | Sin recurso económico | desde 0.5 ha | Reposición, hasta 1,250 |

Ejemplo: 3 ha del concepto I, con 2 ha maderables y 1 ha navideña → apoyo de $30,000 ($21,000 y $9,000) y entre
4,200 y 4,700 plantas.

### Verificación final y segunda ministración

La Delegación registra la evaluación final (visita de campo, con el FO-PB-509-A). En Plantaciones captura además el
**porcentaje de la superficie con actividades realizadas** y **si la planta quedó repartida en toda la superficie**.

| Lo que encuentra en campo | Resultado | Apoyo final | Segunda ministración |
|---|---|---|---|
| 100% y planta distribuida | Cumple | 100% | el 30% completo |
| 70% a 99% y planta distribuida | Cumple (ajuste) | total × % ejecutado | lo que falta después del 70% ya pagado |
| Menos de 70%, o planta concentrada en una fracción | No cumple | solo lo ya pagado | no se paga: corresponde el reintegro |

Ejemplo con un apoyo de $20,000 (primera de $14,000): con 85% ejecutado el apoyo final es de $17,000 y la segunda
ministración baja de $6,000 a $3,000. Con 55% no hay segunda y la Unidad Jurídica notifica el reintegro (HU-4.2-01).

---

## 2. Dónde está en el código

| Archivo | Qué tiene |
|---|---|
| `backend/registro/apoyos.py` (sección Plantaciones) | Tabla de conceptos, `validar_formulario_ps`, `calcular_apoyo_ps`, `plantas_ps` y `ajuste_ps`. Aquí se cambia si las RO cambian |
| `backend/registro/models.py` | `Solicitud.clean()` valida al registrar; `Solicitud.apoyo` y `Solicitud.planta` (calculados, salen en la API) |
| `backend/registro/plazos.py` | `ultimo_dia_habil_de_septiembre` |
| `backend/aprobacion/models.py` | `Formalizacion.clean()`: tope de la fecha límite |
| `backend/seguimiento/models.py` | `Inspeccion.porcentaje_ejecutado` y `planta_distribuida` (migración `0002_verificacion_plantaciones`), `revisar_verificacion_ps` y `ValePlanta.revisar_planta_ps` |
| `backend/finanzas/models.py` | `motivos_segunda_ps`, `segunda_ajustada_ps`, `ajustar_segunda_ps` y la regla del concepto III en `asignar_esquema` |
| `backend/finanzas/tests_plantaciones.py` | Las pruebas de Plantaciones; cada una cita la regla que revisa |
| `backend/aprobacion/criterios_ps.py` | Criterios de selección, priorización y jurídicos de Plantaciones, con su numeral |
| `backend/aprobacion/management/commands/estadisticas_plantaciones.py` | Estadísticas y suma de montos |
| `frontend/.../paginas/SeguimientoReintegros.jsx` | Devolución y salida del Listado de Incumplidas |
| `backend/aprobacion/management/commands/escenario_plantaciones.py` | El escenario completo (sección 4) |
| `frontend/.../utilidades/plantaciones.js` | Las mismas reglas en el navegador, para avisar antes de enviar (con sus pruebas) |
| `frontend/.../paginas/Seguimiento.jsx`, `EntregaPlanta.jsx`, `Formalizacion.jsx` | Los campos y avisos nuevos |

**Base de datos:** se agregan dos columnas opcionales a `seguimiento_inspeccion` y las del seguimiento del
reintegro en `finanzas_reintegro` (migración `finanzas/0002`). Se quedan vacías en los
demás programas y en las evaluaciones intermedias. El monto, la planta y el ajuste no se guardan: se calculan cada
vez con los datos de la solicitud, así que no pueden quedar desfasados.

**Solicitudes anteriores:** las reglas del registro solo se aplican a solicitudes nuevas. Una solicitud vieja sin
concepto no se bloquea; simplemente no tiene cálculo automático y sigue como antes.

Para probarlo:

```bash
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py test registro aprobacion seguimiento finanzas
cd frontend/probosque-registro && npm test
```

---

## 3. Por definir con PROBOSQUE

Son lecturas de las RO que el equipo tomó para poder programar; si PROBOSQUE dice otra cosa, se cambia en un solo lugar.

| Tema | Cómo quedó | Dónde se cambia |
|---|---|---|
| "Parte proporcional del porcentaje realizado" | Se calcula sobre el apoyo total (total × %), igual que en Restauración. La otra lectura sería 30% × % | `ajuste_ps` |
| 1,250 piezas del concepto III | Por hectárea, porque la tabla se titula "Apoyos por hectárea" | `PLANTA_REPOSICION` |
| Tipos que no son maderable ni navideño (agave, celulósico, follaje, agroforestal...) | Usan el rango de "no maderables", 800 a 2,500 por ha | `TIPOS_PLANTACION_PS` |
| Septiembre de qué año | El septiembre siguiente a la firma del contrato | `ultimo_dia_habil_de_septiembre` |
| Planta que se repone en el concepto II | 2,500 por ha × la parte que murió, hasta 1,250 por ha | `DENSIDAD_MAXIMA_PS` |
| Capa de áreas naturales protegidas | No distingue federales de estatales: conviene cargar solo las federales | `cargar_zonas` |
| Hasta cuándo se puede sustituir a alguien | Las RO hablan de la temporada de actividades, sin fecha; no se limita | `Sustitucion` |
| Peso de los criterios de priorización | Las RO no dan puntos: todos pesan igual (puntaje = % de criterios cumplidos) | `puntaje_priorizacion` en `criterios_ps.py` |
| Datos de campo (zona climática, cobertura) | Se reutilizan los de Restauración; el FO de Plantaciones podría pedir otros | `DiagnosticoTecnico` |
| Sobreposición con ANP u otras capas | Solo se informa, no hace inelegible | `evaluacion_tecnica_ps` |
| Firma después de los 10 días hábiles | Se anota; la baja la decide el Comité, y solo con el plazo vencido | `firmar_contrato`, `Sancion` |

---

## 4. Escenario completo y observaciones del profesor

**Idea central:** un solo comando lleva una solicitud de Plantaciones desde el registro hasta el último pago,
usando la API igual que el portal, y en el camino intenta lo que las RO prohíben para mostrar que el sistema lo
detiene con el motivo escrito.

```bash
docker compose exec backend python manage.py escenario_plantaciones                  # 85% ejecutado: ajuste
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 100  # se paga completo
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 55   # sin segunda: reintegro
```

Usa 3 ha del concepto I (2 maderables y 1 navideña). Así se suman los montos:

| Ejecutado en campo | Aprobado | Primera (70%) | Segunda | Apoyo final |
|---|---|---|---|---|
| 100% | $30,000 | $21,000 | $9,000 | $30,000 |
| 85% | $30,000 | $21,000 | $4,500 (parte proporcional) | $25,500 |
| 55% | $30,000 | $21,000 | no se paga: reintegro | $21,000 ya pagados |

Reglas que el escenario comprueba (el sistema contesta con el motivo): el Comité no aprueba un monto distinto al
de las RO, la fecha límite no pasa del último día hábil de septiembre, el vale no ampara más planta que la tabla,
la segunda ministración no se turna sin la verificación final y, con menos del 70%, no hay segunda ministración.

### Observaciones del profesor frente a Plantaciones

✅ comprobado con el escenario · 🟢 pantalla general del portal (viene de la rama de Restauración, no depende del
programa) · ⏳ falta para Plantaciones

| Observación | Estado | Cómo queda en Plantaciones |
|---|---|---|
| Que la historia de usuario concuerde con la implementación | ✅ | [`HISTORIAS_PS.md`](HISTORIAS_PS.md): las 38 necesidades con su historia y su estado |
| Escenario completo de principio a fin | ✅ | `escenario_plantaciones` |
| Script para ver cómo se suman los montos | ✅ | El mismo comando, con `--ejecutado` (tabla de arriba) |
| Script de estadísticas | ✅ | `estadisticas_plantaciones`: estados, conceptos, suma de montos (solicitado, aprobado, pagado, final, reintegros), nómina, planta y puntajes. Las estadísticas generales del portal son las del módulo 5 (pantalla Cierre, informe estadístico) |
| Revisar escenarios de cada programa | ✅ | Plantaciones tiene el suyo; Restauración usa `escenario_completo` |
| Cola de atención del Comité | ➖ | Se quitó en la rama de Restauración (el Comité queda con Secretaría Técnica y Presidencia); Plantaciones sigue ese cambio |
| Dictámenes aprobados y que el monto concuerde | ✅ | El listado rechaza un monto distinto a tarifa × superficie |
| Número del criterio de priorización para ir sumando | ✅ | El dictamen técnico de Plantaciones contesta los criterios del RO 8.1.2 por inciso y suma el puntaje (en el escenario: 4 de 6 = 66.67) |
| Desempate por fecha y hora de la solicitud | ✅ | El listado ordena por el puntaje del dictamen técnico y, si empatan, va primero la que se registró antes (fecha de registro y, el mismo día, orden de llegada). La base del equipo ya no guarda la hora exacta |
| Rol Presidencia y cierre de acciones del Comité | ✅ | La cuenta `coordinador@probosque.test` (Coordinador del Comité) aprueba el listado definitivo; el cierre del expediente se hace en la pantalla Cierre del módulo 5, y el escenario de Plantaciones llega hasta ahí |
| Flujo y reglas de operación | ✅ | Secciones 1 y 3 de este documento |
| Todo lo generado se revisa en el expediente | ✅ | Pantalla Expedientes → Abrir (`/#/expediente/<folio>`): carpetas numeradas, de 01 Solicitud a 13 Historial (revisada con un expediente PS) |
| Ministraciones como una nómina | ✅ | Pantalla Nómina (cuenta de Finanzas); el escenario paga las dos ministraciones y adjunta su comprobante |
| Avisar que hay dinero, listado de pagados y comprobante | ✅ | Paso "Ventanilla avisa que hay dinero" del escenario |
| Contrato: obligaciones según el programa | ✅ | El contrato y su PDF usan las 8 cláusulas propias de Plantaciones; tope de septiembre en la formalización |
| Firma con botón e identificador; en firma, firmado y PDF guardado | ✅ | Paso "Beneficiario firma con el botón" (huella SHA-256). Solo en Plantaciones: los demás programas firman en papel en su Delegación |
| Formato de reporte simple | ✅ | En Plantaciones solo se usa el informe final (aviso de término) |
| Solicitudes como un folder con pestañas | ✅ | El mismo expediente: una carpeta por etapa, y cada rol ve las de su área |
| Anotar desviaciones de la parte técnica | ✅ | La visita de campo tiene el campo "Desviaciones"; se ve en el dictamen técnico y en el expediente |
| Visita de campo con mapa, checklist y otra capa | ✅ | La pantalla Visitas de campo ya atiende Plantaciones: poligonal en el mapa, lista de criterios PS, fotos y cruce con capas (informativo) |

Las pantallas se revisaron en el navegador con un expediente de Plantaciones (visita de campo, dictamen técnico,
dictamen jurídico, listados, expediente por carpetas, contrato, nómina, verificación final, cierre y reintegros). En la revisión se corrigieron
tres detalles: el expediente no abría sin el módulo 5, la planta se calculaba con hectáreas redondeadas y el texto
del listado decía un orden distinto al real.

---

## 5. Lo que entró después y lo que falta

> **Orden de fusión:** esta rama está montada sobre `restauracion-hidrologico` (PR de Restauración) para no chocar
> con ella. Ese PR entra primero a `main`; después entra este, ya sin conflictos entre los dos. Las cláusulas del
> contrato y la visita de campo de esa rama ya están disponibles aquí.

### Lo que entró en la segunda parte

| Regla | Cómo quedó |
|---|---|
| Visita de campo y diagnóstico (RO 10.1 c) | La misma pantalla de Restauración, con los criterios de Plantaciones (`criterios_ps.py`). Sin visita no hay dictamen técnico |
| Dictamen técnico (RO 10.1 f, 8.1.1.1, 7.2) | Criterios de selección (obligatorios) y de priorización (puntaje). El sistema contesta el rango de superficie y el máximo de polígonos |
| Dictamen jurídico (RO 8.1.1.2 y "Serán inelegibles") | Lista de requisitos y causales; el sistema contesta el Listado de Incumplidas |
| Superficie verificada | El apoyo y la planta se calculan con lo verificado en campo, no con lo declarado |
| Máximo de polígonos (RO 7.2, criterio general 2) | 2 hasta 1 ha y 5 en superficies mayores; sin límite para núcleos agrarios y sociedades |
| Aviso a no factibles | Al emitir un dictamen desfavorable se avisa a la persona con el motivo |
| 10 días hábiles para firmar (RO 8.1.9) | Se calcula el límite y la firma tardía queda anotada en el historial (no se bloquea) |
| 30 días hábiles para la verificación (RO 7.2, criterio 6) | La verificación tardía queda anotada "fuera de plazo" |
| Listado de Incumplidas (RO 8.1.9) | Devolución con comprobante, escrito de la persona y acuerdo del Comité para salir; pantalla de seguimiento en Reintegros (migración `finanzas/0002`) |
| Cláusulas del contrato | El contrato y los PDF usan las cláusulas propias de Plantaciones |
| Estadísticas | `manage.py estadisticas_plantaciones [--ejercicio 2026]` |

### Lo que sigue pendiente

| Pendiente | Por qué no entró | Depende de |
|---|---|---|
| Inicio de sesión real en el servidor | La cuenta se valida en el navegador en todo el portal | Decisión del equipo |

## Ajuste a la base del equipo (9 de diciembre de 2026)

La rama se juntó con Restauración (PR #13) y con el módulo 5 (PR #14 y #17), que ya están en la base del equipo.
Lo que cambió para Plantaciones:

| Tema | Cómo quedó |
|---|---|
| Folio de proyecto | Lo asigna el servidor, consecutivo por programa y año (`PS-2026-P001`). El portal y el escenario ya no lo inventan |
| Orden del listado | Regla `DICTAMEN_TECNICO` en `aprobacion/priorizacion.py`: el puntaje sale de `criterios_ps.py` (visita de campo y gabinete), no se captura dos veces |
| Firma con botón | Se conserva solo para Plantaciones (`aprobacion/0016`); Restauración la quitó porque su RO pide firma en papel |
| Visita de campo | La registra la cuenta de la Delegación Regional (ya no existe la cuenta de técnico de campo) |
| Contrato | El Comité no lo puede enviar sin que la Unidad Jurídica lo genere y valide |
| Comprobante de pago | Finanzas adjunta el comprobante del banco; el sistema ya no genera uno |
| Cola de votos del Comité | Se quitó en la base; el listado lo aprueba el Coordinador del Comité |
| Cierre | El escenario ahora llega al acta de verificación final, el cierre del expediente y el Padrón Único (módulo 5) |
| Expediente | Se consulta por carpetas numeradas según el rol, desde la pantalla Expedientes |
| Documentos | `GUIA.md`, `RECORRIDO.md` y la guía de usuario en Word (`Guia_de_usuario_Plantaciones.docx`, PR #16) ya describen estas pantallas y cuentas |

## Reglas de las RO PS 2026 que entraron el 15 de diciembre de 2026

**Idea central:** con esto quedan cubiertas las 38 necesidades. El flujo completo está en
[`flujo_ps.puml`](flujo_ps.puml).

| Regla | Numeral | Qué hace el sistema |
|---|---|---|
| Sobrevivencia en el mantenimiento | 7.2 II y 9.4.3 | Se mide en la visita. Menos del 50% es "no factible", salvo acuerdo del Comité en PDF. Solo se repone la planta muerta |
| Apoyo solo con planta | 7.2 II | Si no hay dinero, el Comité marca "solo planta": se aprueba con $0, sin ministraciones |
| Mantenimiento navideño | 7.2 III | La visita revisa la comercialización o el siniestro |
| Inventario del vivero | 7.2, criterio 8 | El vale sale de la planta registrada por vivero y especie; puede haber un vale por especie |
| Vale vencido | 8.1.7 | A los 30 días la persona pierde esa planta y vuelve al inventario |
| Especie en área protegida | 7.2 | No se emite vale de Pinus patula para plantar dentro de un área natural protegida |
| Agenda de la visita | necesidad 11 | La Delegación programa la cita y se avisa por correo |
| Firma en línea | 8.1.9 | Se usa la firma en línea del equipo |
| Aviso de término | 7.2, criterios 5 y 7 | No hay reportes mensuales, solo el informe final |
| Ajuste de 70% a 99% | 7.2, criterio 10 | Pide la justificación de la persona; sin ella no se acepta |
| Pago con cheque | 7.1 | Solo con causa justificada y visto bueno en PDF |
| CLABE | necesidad 33 | Revisa los 18 dígitos y el dígito de control |
| Planta que no se plantó | 8.1.9 c | Se reintegra: piezas × precio oficial |
| Baja y sustitución | 8.1.9 e y 10.2 | Baja por falta de firma solo con el plazo vencido; entra quien sigue en la lista de espera |
| Conclusión | 8.2 | Sin certificado de graduación: termina con el cierre y el Padrón Único |

Migraciones: `aprobacion/0018`, `finanzas/0004` y `0005`, `seguimiento/0004`. Pruebas: `finanzas/tests_plantaciones_ro.py`.

### Expedientes de demostración

```bash
docker compose exec backend python manage.py datos_ps            # un expediente detenido en cada etapa
docker compose exec backend python manage.py datos_ps --borrar   # quita solo esos
```

Al crearlos dice el folio, la etapa y a qué rol le toca seguir.

## Cambios de diciembre de 2026

- **Sesión del Comité:** se registra el voto de cada integrante. Los invitados no votan y el empate lo decide la
  Presidencia (RO PS 9.4.1). El acta lleva la votación y la firma de cada asistente, que registra el Coordinador.
- **Una solicitud por persona:** nadie puede tener dos solicitudes en trámite en el mismo ejercicio. Se reconoce por el
  correo, o por el nombre completo dentro del mismo programa.
- **Inicio:** cada programa sale una sola vez.
- **Contrato:** el correo con el que se envía dice los compromisos que se aceptan.
- **Pagos:** la persona marca si recibió cada pago y queda en el historial.
- **Segunda ministración:** el oficio y la solicitud de cheque se generan después de la verificación final, ya con el
  monto que corresponde a lo ejecutado.
- **Reportes y evaluación:** ya no se elige si es el final; el sistema dice a qué corresponde.
- **Copia de la solicitud:** se descarga en PDF junto al acuse.
- **Persona externa:** en [ejemplo_externo](ejemplo_externo/README.md) está todo para registrar una solicitud de prueba.
- **datos_ps:** deja cuatro sesiones del Comité hechas y dos solicitudes listas para la siguiente.
