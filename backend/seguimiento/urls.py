# SimpleRouter (y no DefaultRouter) para no duplicar la página raíz /api/, que ya la pone registro.
from rest_framework.routers import SimpleRouter

from .views import ExistenciaPlantaViewSet, InspeccionViewSet, ReporteViewSet, ValePlantaViewSet

router = SimpleRouter()
router.register('reportes', ReporteViewSet)            # HU-3.1-01 /api/reportes/ y /api/reportes/mios/
router.register('inspecciones', InspeccionViewSet)     # HU-3.2-01
router.register('vales-planta', ValePlantaViewSet)     # HU-3.3-01 (+ /<id>/entregar/)
router.register('existencias-planta', ExistenciaPlantaViewSet)  # Plantaciones: inventario del vivero

urlpatterns = router.urls
