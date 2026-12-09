# Guía de Plantaciones Sustentables

**En una idea:** el portal lleva una solicitud de Plantaciones Sustentables desde el registro hasta el cierre
del expediente, y en cada paso aplica las Reglas de Operación (RO PS 2026): calcula los montos y la planta, y detiene el
trámite con el motivo escrito cuando una regla no se cumple.

---

## 1. Cómo se ejecuta

Se necesitan tres programas instalados: **Docker Desktop**, **Node.js** y **Git**.

### Paso 1. Encender el servidor y la base de datos

Abrir Docker Desktop y, en la carpeta del proyecto (`C:\proyectos\probosque`):

```bash
docker compose up -d
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py datos_prueba
```

| Comando | Para qué sirve |
|---|---|
| `docker compose up -d` | Enciende la base de datos y el servidor (queda en `http://localhost:8000`) |
| `migrate` | Crea o actualiza las tablas de la base de datos |
| `datos_prueba` | Carga convocatorias y solicitudes de ejemplo (no duplica si ya estaban) |

### Paso 2. Encender el portal (las pantallas)

```bash
cd frontend/probosque-registro
npm install      # solo la primera vez
npm run dev
```

El portal queda en **http://localhost:5173**.

### Paso 3. Entrar con una cuenta

Todas las cuentas de demostración usan la contraseña `probosque2026`.

| Cuenta | Quién es | Qué hace en Plantaciones |
|---|---|---|
| `delegacion.toluca@probosque.test` | Delegación Regional | Coteja documentos, registra la visita de campo (diagnóstico), avisa de los pagos y firma el acta de verificación final |
| `tecnico@probosque.test` | Área Técnica | Emite el dictamen técnico con puntaje y registra la evaluación de campo |
| `juridico@probosque.test` | Unidad Jurídica | Dictamen jurídico, contratos y reintegros |
| `comite@probosque.test` | Instancia Ejecutora / Comité | Prepara el listado, envía y formaliza contratos, asigna ministraciones, cierra el expediente |
| `capitan@probosque.test` | Capitán del Comité | Lo mismo que el Comité y además aprueba el listado definitivo |
| `vivero@probosque.test` | Vivero | Vales de salida de planta |
| `servicios@probosque.test` | Área Responsable del Programa | Arma la solicitud de pago |
| `finanzas@probosque.test` | Finanzas | Paga las ministraciones y consulta la nómina |

### Paso 4. Ver el trámite completo con un solo comando

```bash
docker compose exec backend python manage.py escenario_plantaciones                  # 85% ejecutado
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 100  # se paga completo
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 55   # sin segunda: reintegro
docker compose exec backend python manage.py estadisticas_plantaciones               # sumas y conteos
```

| Comando | Para qué sirve |
|---|---|
| `escenario_plantaciones` | Lleva una solicitud de principio a fin y, en el camino, intenta lo que las RO prohíben para mostrar que el sistema lo detiene. Llega hasta el cierre y el Padrón Único. Al final dice el folio para abrirlo en `/#/expediente/<folio>` |
| `estadisticas_plantaciones` | Muestra cuántas solicitudes hay por estado, la suma de montos (solicitado, aprobado, pagado, reintegros), la nómina, la planta y los puntajes |

### Paso 5. Correr las pruebas

```bash
docker compose exec backend python manage.py test     # 199 pruebas del servidor
cd frontend/probosque-registro && npm test            # 159 pruebas del portal
```

### Para apagar

```bash
docker compose down
```

---

## 2. Con qué está hecho

| Herramienta | Para qué sirve aquí |
|---|---|
| **Python + Django 5.2** | El servidor: guarda los datos y aplica las reglas |
| **Django REST Framework** | Hace que el servidor conteste por una API (el portal le pide y le manda datos) |
| **PostgreSQL + PostGIS** | La base de datos; PostGIS guarda y mide los polígonos de los predios |
| **Docker** | Enciende la base de datos y el servidor igual en cualquier computadora |
| **React 18 + Vite** | El portal: las pantallas que ve cada persona |
| **React Router** | Cambia de pantalla según la dirección (`/#/listados`, `/#/nomina`...) |
| **Leaflet** | Los mapas donde se ve y se traza el polígono |
| **jsPDF** | Genera los PDF (acuse, dictámenes, contrato) |
| **Vitest** y pruebas de Django | Las pruebas automáticas del portal y del servidor |
| **Git + GitHub** | Guardar los cambios y entregarlos por *pull request* (PR #15) |

---

## 3. Las partes del sistema y para qué sirven

El servidor está dividido en cinco partes, una por etapa del trámite:

| Parte (carpeta en `backend/`) | Etapa | Qué resuelve en Plantaciones |
|---|---|---|
| `registro` | Solicitud | Los tres conceptos de apoyo con su superficie mínima y máxima, el monto y la planta por hectárea |
| `aprobacion` | Dictámenes, Comité y contrato | Visita de campo, dictamen técnico con puntaje, dictamen jurídico, listado, firma y formalización |
| `seguimiento` | Trabajo en campo | Vales de planta, informe final y verificación (porcentaje ejecutado) |
| `finanzas` | Dinero | Ministraciones (70% y 30%), ajuste proporcional y reintegros |
| `cierre` | Cierre | Acta de verificación final, expediente comprobatorio, cierre y Padrón Único (módulo 5 del equipo) |

El portal (`frontend/probosque-registro/src`) tiene una pantalla por tarea:

| Pantalla | Para qué sirve |
|---|---|
| Registro | La persona llena su solicitud y sube su polígono |
| Visitas de campo | La Delegación anota lo que vio en el predio: poligonal, hectáreas aptas, lista de criterios, fotos y desviaciones |
| Dictamen técnico | Califica los criterios y suma el puntaje de priorización |
| Dictámenes (jurídico) | Lista de requisitos legales y causales de inelegibilidad |
| Listados | El Comité prepara el listado con el techo presupuestal y su Capitán lo aprueba; ordena por el puntaje del dictamen técnico y desempata por fecha de registro |
| Contratos y Formalización | Jurídica genera y valida el contrato con las cláusulas de Plantaciones; el beneficiario lo firma con botón y huella (solo en Plantaciones) |
| Entrega de planta | Vales de salida con tope según la tabla de las RO |
| Seguimiento | Informe final y evaluación en campo |
| Nómina | Las ministraciones como una nómina: quién, cuánto y comprobante |
| Reintegros | Requerir la devolución, registrarla y llevar el Listado de Personas Incumplidas |
| Verificación final, Cierre y Padrón Único | La Delegación firma el acta final; el Comité revisa el expediente comprobatorio, lo cierra y envía los datos al padrón |
| Expedientes | Todo lo generado, en carpetas numeradas (01 Solicitud … 13 Historial); cada rol ve las de su área |

---

## 4. Cómo está hecho el código, en ideas sencillas

**Idea 1. Las reglas están en un solo lugar.**
Los montos, las superficies y la planta viven en una tabla dentro de `backend/registro/apoyos.py`. Si las RO
cambian el próximo año, se cambia esa tabla y nada más.

**Idea 2. El dinero no se guarda, se calcula.**
El monto, la planta y el ajuste se calculan cada vez con los datos de la solicitud. Así nunca hay un número
guardado que ya no coincida. Ejemplo: 3 ha del concepto I → $30,000; la primera ministración es el 70%
($21,000) y la segunda el 30% ($9,000).

**Idea 3. Lo que vale es lo que se verificó en campo.**
Si la persona pidió 3 ha y el técnico solo encontró 2.5 ha aptas, el apoyo y la planta se calculan con 2.5.

**Idea 4. Una lista de criterios por programa.**
`backend/aprobacion/criterios_ps.py` tiene los criterios de Plantaciones, cada uno con su numeral de las RO y
quién lo contesta (el técnico en campo, el sistema o el área en gabinete). Tiene la misma forma que el de
Restauración, por eso las dos usan las mismas pantallas.

**Idea 5. El puntaje es un porcentaje.**
Las RO dicen qué criterios dan prioridad, pero no cuántos puntos vale cada uno. Aquí todos pesan igual: el
puntaje es el porcentaje de criterios cumplidos (4 de 6 = 66.67).

**Idea 6. El sistema dice "no" con el motivo.**
Cada regla revisa antes de guardar. Si no se cumple, el servidor contesta con el texto del motivo y el portal lo
muestra. Ejemplos: aprobar un monto distinto a la tarifa, poner una fecha límite después de septiembre, turnar
la segunda ministración sin la verificación final.

**Idea 7. El pago final depende de lo ejecutado.**

| Lo que se encuentra en campo | Qué pasa |
|---|---|
| 100% | Se paga la segunda ministración completa |
| 70% a 99% | Se paga solo la parte proporcional (85% → $4,500 en lugar de $9,000) |
| Menos de 70% | No hay segunda ministración y se pide el reintegro |

**Idea 8. Todo deja huella.**
Cada paso se anota en el historial del expediente; la firma del contrato guarda una huella (SHA-256) del
documento firmado; lo que llega fuera de plazo queda anotado como tardío.

**Idea 9. Las pruebas son la evidencia.**
`backend/finanzas/tests_plantaciones.py` tiene las pruebas de Plantaciones; cada una cita la regla de las RO que
revisa. El escenario completo también se corre dentro de las pruebas.

---

## 5. Qué falta

| Falta | Por qué |
|---|---|
| Reasignar recursos a la lista de espera | Hoy solo se logra reabriendo el listado |
| Concepto II sin presupuesto ("solo planta") | Falta definirlo con PROBOSQUE; hoy siempre calcula $5,000/ha |
| Inventario de planta por especie en el vivero | No hay historia de usuario que lo pida |
| Inicio de sesión real en el servidor | Hoy la cuenta se valida en el navegador y la API no pide sesión; sirve para la demostración, no para uso real |
| Dar de baja a quien no firma en 10 días hábiles | Solo se anota la firma tardía; la baja no está definida |
| Peso de cada criterio de priorización | Todos pesan igual hasta que el Comité diga otra cosa |

## 6. Qué sobra o conviene limpiar

| Sobra | Qué hacer |
|---|---|
| Reglas escritas dos veces | Están en el servidor (`apoyos.py`) y en el portal (`utilidades/plantaciones.js`) para avisar antes de enviar. Si las RO cambian hay que cambiar los dos; lo ideal es que el portal las pida al servidor |
| Convocatorias del escenario | Cada corrida crea una convocatoria (ya se cierra sola), pero se acumulan en la base local. Se pueden borrar desde el admin |
| Datos de campo heredados de Restauración | La visita pide zona climática y cobertura arbórea, que el formato de Plantaciones quizá no usa |
| Rama `respaldo-plantaciones-sobre-main` | Es un respaldo local; se puede borrar cuando el PR #15 se fusione |

---

## 7. Dónde está cada documento

| Documento | Qué tiene |
|---|---|
| `docs/plantaciones/GUIA.md` | Esta guía |
| `docs/plantaciones/RECORRIDO.md` | Cómo encender el sistema y recorrerlo cuenta por cuenta |
| `docs/plantaciones/Guia_de_usuario_Plantaciones.docx` | Guía de usuario con capturas de cada pantalla (PR #16) |
| `docs/plantaciones/README.md` | El detalle de cada regla, las decisiones por confirmar y las observaciones del profesor |
| `docs/plantaciones/HISTORIAS_PS.md` | Las 38 necesidades del programa frente a las historias de usuario |
| `README.md` (raíz) | Cómo se instala y se usa el proyecto completo |
