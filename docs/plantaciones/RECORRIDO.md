# Recorrido por el sistema: Plantaciones Sustentables

**En una idea:** son tres partes: ponerse en la rama con Git, encender el sistema y recorrerlo entrando con la
cuenta de cada rol. Todo se hace desde una terminal en `C:\proyectos\probosque`.

---

## 1. En Git: ponerse en la rama y ver lo hecho

```bash
cd C:\proyectos\probosque
git checkout plantaciones-sustentables
git pull origin plantaciones-sustentables
git log --oneline -8
```

| Comando | Para qué sirve |
|---|---|
| `git checkout plantaciones-sustentables` | Te pone en la rama de Plantaciones |
| `git pull origin plantaciones-sustentables` | Baja lo último que se subió |
| `git log --oneline -8` | Enseña los últimos cambios, uno por línea |

Para ver los cambios con detalle es más cómodo el pull request:
https://github.com/nicolas090705/probosque/pull/15, pestaña **Files changed**.

---

## 2. Encender el sistema

Primero abre **Docker Desktop** y espera a que diga que está corriendo. Luego, en la carpeta del proyecto:

```bash
docker compose up -d
docker compose exec backend python manage.py migrate
```

| Comando | Para qué sirve |
|---|---|
| `docker compose up -d` | Enciende la base de datos y el servidor (`http://localhost:8000`) |
| `migrate` | Crea o actualiza las tablas de la base de datos |

En **otra terminal** (se queda abierta mientras uses el portal):

```bash
cd C:\proyectos\probosque\frontend\probosque-registro
npm install      # solo la primera vez
npm run dev
```

Abre **http://localhost:5173** en el navegador.

Si la base está vacía (computadora nueva), carga los datos de ejemplo:

```bash
docker compose exec backend python manage.py datos_prueba
```

---

## 3. Cómo navegar

- Se entra en `http://localhost:5173/#/ingresar`.
- Todas las cuentas de demostración usan la contraseña `probosque2026`.
- Cada cuenta ve en la barra de arriba **solo las secciones de su rol**. Para cambiar de pantalla se cierra
  sesión y se entra con otra cuenta.

### Recorrido sugerido, en el orden del trámite

| Paso | Entra como | Pantalla | Qué ver |
|---|---|---|---|
| 1 | sin cuenta | Inicio | La convocatoria de Plantaciones y el botón "Registrarme" |
| 2 | `delegacion.toluca@probosque.test` | Recepción y Visitas de campo | El cotejo de documentos y la visita de un predio: mapa, hectáreas aptas, criterios, fotos y desviaciones |
| 3 | `tecnico@probosque.test` | Dictamen técnico | "Evaluar predio": criterios y puntaje de priorización |
| 4 | `juridico@probosque.test` | Dictámenes | La lista de requisitos legales |
| 5 | `coordinador@probosque.test` | Listados | El techo presupuestal, el orden por puntaje y el botón para aprobar el listado |
| 6 | `juridico@probosque.test` | Contratos | "Ver": el contrato con las cláusulas de Plantaciones |
| 7 | la cuenta del beneficiario | Mis solicitudes | Pestaña "Contrato y datos bancarios": la firma con botón y su huella |
| 8 | `finanzas@probosque.test` | Nómina | Las dos ministraciones con su comprobante |
| 9 | `delegacion.toluca@probosque.test` | Verificación final | El acta de verificación final firmada |
| 10 | `comite@probosque.test` | Cierre y Padrón Único | El expediente comprobatorio palomeado y el envío al padrón |
| 11 | `juridico@probosque.test` | Reintegros | El seguimiento del Listado de Incumplidas (sale vacío si nadie debe) |
| 12 | `comite@probosque.test` | Expedientes | Busca el folio y haz clic en "Abrir" |

El paso 12 es el mejor para enseñar el sistema: el expediente está ordenado en carpetas numeradas (01 Solicitud y
documentos … 13 Historial) donde queda todo el trámite. Cada cuenta ve solo las carpetas de su área; el Comité, su
Coordinador y la Dirección General ven todas.

La cuenta del beneficiario del paso 7 es el correo que imprime el comando de la sección 4 (por ejemplo
`escenario-plantaciones-6@datos-prueba.mx`), con la misma contraseña.

---

## 4. Crear un expediente para recorrer

```bash
docker compose exec backend python manage.py escenario_plantaciones
```

Crea una solicitud y la lleva sola hasta el cierre del expediente y el Padrón Único. En la terminal se ve cada paso
y las reglas que el sistema detuvo; al final da el folio (por ejemplo `PS-2026-0018`, con folio de proyecto
`PS-2026-P001`) para abrirlo en el expediente del paso 12.

Variantes:

```bash
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 100  # se paga completo
docker compose exec backend python manage.py escenario_plantaciones --ejecutado 55   # sin segunda: reintegro
docker compose exec backend python manage.py estadisticas_plantaciones               # sumas y conteos
```

Para tener un expediente esperando en cada etapa (y poder trabajar con cada cuenta):

```bash
docker compose exec backend python manage.py datos_ps            # los crea
docker compose exec backend python manage.py datos_ps --borrar   # quita solo esos
```

---

## 5. Para apagar

En la terminal del portal presiona `Ctrl + C`, y en la otra:

```bash
docker compose down
```

---

## 6. Si algo no abre

| Lo que pasa | Qué revisar |
|---|---|
| El portal abre pero no carga datos | Que Docker Desktop esté corriendo y se haya hecho `docker compose up -d` |
| "Sin acceso" en una pantalla | Esa pantalla es de otro rol: cierra sesión y entra con la cuenta de la tabla |
| El puerto 5173 está ocupado | Ya hay otro `npm run dev` abierto; ciérralo con `Ctrl + C` |
| Error de tablas o columnas | Falta correr `migrate` |

Más detalle de cada parte y de las reglas: [`GUIA.md`](GUIA.md) y [`README.md`](README.md). La guía de usuario con
capturas de cada pantalla es `Guia_de_usuario_Plantaciones.docx` (PR #16).
