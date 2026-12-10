# Pruebas de la lista oficial pública (HU-2.6-01) y el escenario completo,
# todo con Restauración Hidrológico-Forestal. El escenario termina con la verificación final, el cierre y el Padrón.
# Correr con: docker compose exec backend python manage.py test aprobacion
from io import StringIO

from django.core.management import call_command

from registro.models import Solicitud

from .tests_restauracion import BaseRestauracion


class EscenarioYListaOficialTests(BaseRestauracion):
    """HU-2.6-01 sobre un expediente de Restauración que recorrió el trámite hasta la segunda ministración."""

    def test_escenario_completo_paga_todo_y_publica_sin_datos_personales(self):
        salida = StringIO()
        call_command('escenario_completo', stdout=salida)
        self.assertIn('terminado: sí', salida.getvalue(), salida.getvalue())
        s = Solicitud.objects.get(correo__startswith='escenario-restauracion')  # el expediente del escenario
        pagado = sum(m.importe for m in s.ministraciones.filter(estado='PAGADA'))
        self.assertEqual(pagado, s.monto_aprobado)  # se pagó todo
        # HU-2.6-01: la lista pública no trae datos personales
        fila = next(f for f in self.client.get('/api/publico/resultados/').data if f['folio_proyecto'] == s.folio_proyecto)
        for privado in ('nombre', 'nombres', 'correo', 'telefono', 'curp', 'clabe'):
            self.assertNotIn(privado, fila)
