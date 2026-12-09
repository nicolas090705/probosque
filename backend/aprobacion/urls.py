# SimpleRouter (y no DefaultRouter) para no duplicar la página raíz /api/, que ya la pone registro.
from rest_framework.routers import SimpleRouter

from .views import (
    FirmaContratoViewSet,
    ContratoViewSet, CuentaBancariaViewSet, DiagnosticoViewSet, DictamenViewSet, ExpedienteViewSet, FormalizacionViewSet,
    ListadoViewSet, PriorizacionViewSet, PublicoViewSet, SustitucionViewSet,
)

router = SimpleRouter()
router.register('expedientes', ExpedienteViewSet)   # /api/expedientes/<id>/aceptar/ y /rechazar/
router.register('diagnosticos', DiagnosticoViewSet, basename='diagnosticos')  # HU-2.2-01 (Restauración)
router.register('dictamenes', DictamenViewSet)      # /api/dictamenes/
router.register('listados', ListadoViewSet, basename='listados')  # /api/listados/aprobar/ y /reabrir/
router.register('contratos', ContratoViewSet, basename='contratos')  # /api/contratos/generar/ y /validar/
router.register('cuentas-bancarias', CuentaBancariaViewSet, basename='cuentas-bancarias')  # HU-2.9-01 /mia/
router.register('firmas-contrato', FirmaContratoViewSet, basename='firmas-contrato')  # Plantaciones: firma con botón
router.register('formalizaciones', FormalizacionViewSet, basename='formalizaciones')  # HU-2.8-01
router.register('publico', PublicoViewSet, basename='publico')  # HU-2.6-01 lista oficial

router.register('priorizaciones', PriorizacionViewSet, basename='priorizaciones')  # HU-2.5-01 RO 8.1.2

router.register('sustituciones', SustitucionViewSet, basename='sustituciones')  # N21 · RO 10.2

urlpatterns = router.urls
