"""Los documentos se guardan con el nombre que les pone React: requisito + folio."""
import os
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Convocatoria, Programa, Solicitud


class NombreDeDocumentosTests(APITestCase):
    def test_conserva_acentos_y_folio_aunque_el_nombre_sea_largo(self):
        hoy = timezone.localdate()
        convocatoria = Convocatoria.objects.create(programa=Programa.objects.get(clave='guardabosques'), texto='Prueba',
                                                   fecha_apertura=hoy - timedelta(days=1), fecha_clausura=hoy + timedelta(days=30))
        solicitud = Solicitud.objects.create(convocatoria=convocatoria, tipo_persona='Núcleo Agrario', nombres='Ejido',
                                             primer_apellido='Prueba', telefono='7221234567', correo='e@correo.mx', delegacion='Toluca')
        nombre = f'Documento que acredite la legal constitución, protocolizado ante Notario Público {solicitud.folio}.pdf'
        r = self.client.post('/api/documentos/', {'solicitud': solicitud.id, 'tipo': 'constitucion',
                                                  'archivo': SimpleUploadedFile(nombre, b'%PDF prueba')}, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data['nombre'].startswith('Documento_que_acredite_la_legal_constitución'))
        self.assertTrue(r.data['nombre'].endswith(f'{solicitud.folio}.pdf'))
        os.remove(solicitud.documentos.get().archivo.path)  # no dejar el archivo de prueba en media/
