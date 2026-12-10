# PROBOSQUE · Portal de programas forestales

Proyecto escolar de **Formulación y Evaluación de Proyectos de Investigación**. Es un solo sistema para los 6 programas de PROBOSQUE (Guardabosques, Procarbono, Manejo Forestal Sustentable, PSAHEM, Plantaciones Sustentables y Restauración Hidrológico-Forestal).

| Parte | Tecnología | Carpeta |
|---|---|---|
| Backend / API | Django 5.2 + Django REST Framework + GeoDjango | `backend/` |
| Base de datos | PostgreSQL 16 + PostGIS (en Docker) | `docker-compose.yml` |
| Frontend | React 18 + Vite | `frontend/probosque-registro/` |
| Documentos | Reglas de operación, historias de usuario, arquitectura | `docs/` |

## Requisitos

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [Node.js](https://nodejs.org/) 18 o más reciente
- Git

## Cómo levantarlo la primera vez

> Guía completa para el equipo (acceso, datos de prueba, base de datos, ramas y problemas comunes): [docs/GUIA_EQUIPO.md](docs/GUIA_EQUIPO.md)

```bash
git clone https://github.com/nicolas090705/probosque.git
cd probosque

# 1. Base de datos y backend (la primera vez tarda: descarga PostGIS y GDAL)
docker compose up -d --build

# 2. Crear las tablas y cargar el catálogo de programas
docker compose exec backend python manage.py migrate

# 3. Usuario para el admin de Django (opcional)
docker compose exec backend python manage.py createsuperuser

# 4. Datos de prueba: 6 convocatorias abiertas y 6 solicitudes en distintos estados
docker compose exec backend python manage.py datos_prueba

# 5. Frontend
cd frontend/probosque-registro
npm install
npm run dev
```

| Qué | Dirección |
|---|---|
| Portal (React) | http://localhost:5173 |
| API | http://localhost:8000/api/ |
| Documentación de la API (Swagger) | http://localhost:8000/api/docs/ |
| Admin de Django | http://localhost:8000/admin/ |

En Windows los mismos comandos funcionan en PowerShell; el frontend se levanta en una segunda ventana para dejar libre la primera.

## Pantallas del portal

Cada usuario ve solo las pantallas de su rol. El personal de PROBOSQUE entra con cuentas de demostración (contraseña `probosque2026`); la persona solicitante crea su cuenta con el folio de su solicitud.

| Rol | Cuenta de demostración | Pantallas |
|---|---|---|
| Persona solicitante | La que crea con su folio | Mis solicitudes (estatus, acuse y subsanación) |
| Dirección General | `direccion@probosque.test` | Publicar convocatorias |
| Delegación Regional | `delegacion.toluca@probosque.test` (una por delegación) | Recepción, cotejo y visitas de campo (Restauración) |
| Unidad Jurídica | `juridico@probosque.test` | Dictámenes, Resultados y Contratos |
| Instancia Ejecutora / Comité | `comite@probosque.test` | Listados y Resultados |

### Módulo 2 · Resultados y contratos

| Historia | Pantalla | Qué hace |
|---|---|---|
| HU-2.5-01 | Listados (`/listados`) | El Comité captura el techo presupuestal y aprueba el listado definitivo; cada solicitud aprobada recibe su folio de proyecto |
| HU-2.5-01 | Resultados (`/resultados`) | Consulta de solicitudes aprobadas, en espera y rechazadas, con filtros por resultado, programa y folio o nombre |
| HU-2.7-01 | Contratos (`/contratos`) | La Unidad Jurídica captura la superficie aprobada y el fundamento legal, genera el contrato de adhesión con la plantilla, lo valida para formalización y lo descarga en PDF |

Para verlas con datos: entra como Comité, aprueba el listado de una convocatoria en **Listados** y después entra como Unidad Jurídica a **Resultados** y **Contratos**.

Los listados (`/api/listados/`) y los contratos de Jurídico (`/api/contratos/`) se guardan en la base de datos. Si un navegador todavía tenía listados o contratos en `localStorage` de versiones anteriores, el sistema los sube a la base la primera vez que se abre.

## Comandos frecuentes

| Comando | Qué hace |
|---|---|
| `docker compose up -d` | Levanta la base y el backend |
| `docker compose logs backend` | Muestra los errores del backend |
| `docker compose exec backend python manage.py makemigrations` | Crea migraciones después de cambiar un modelo |
| `docker compose exec backend python manage.py migrate` | Aplica las migraciones |
| `docker compose exec backend python manage.py datos_prueba` | Carga datos de prueba (no duplica si ya estaban) |
| `docker compose exec backend python manage.py test registro aprobacion` | Corre las pruebas del backend |
| `npm test` (en `frontend/probosque-registro`) | Corre las pruebas del frontend |
| `docker compose down` | Apaga todo y **conserva** los datos |
| `docker compose down -v` | Apaga todo y **borra** la base de datos |

## Cómo trabajar en equipo

1. Antes de empezar: `git pull` para traer lo último.
2. Crea una rama para tu trabajo: `git switch -c nombre-de-tu-cambio`.
3. Haz commits pequeños con mensajes claros.
4. Sube tu rama (`git push -u origin nombre-de-tu-cambio`) y abre un Pull Request en GitHub.

Los archivos que suben los usuarios (`backend/media/`), `node_modules/` y `.venv/` no se guardan en Git: cada quien los genera en su computadora.

### Restauración Hidrológico-Forestal

Las reglas de RHF (visita de campo con Diagnóstico Técnico, listas de criterios de los dictámenes, monto por superficie verificada, verificación final con ajuste de superficie y segunda ministración) están explicadas en [`docs/restauracion/README.md`](docs/restauracion/README.md).

## Organización del backend

Un backend Django con una app por módulo:

| App | Módulo | Servicios |
|---|---|---|
| `registro` | 1 · Convocatoria y registro | 1.1 a 1.3 |
| `aprobacion` | 2 · Aprobación | 2.1 a 2.9 |
| `seguimiento` | 3 · Seguimiento | 3.1 a 3.3 (pendiente) |
| `finanzas` | 4 · Finanzas | 4.1 y 4.2 (pendiente) |
| `cierre` | 5 · Cierre | 5.2 verificación técnica final de Restauración; 5.1, 5.3 a 5.5 pendientes |
