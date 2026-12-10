# HU-2.2-01 · Carga una capa del SIG (áreas elegibles, Bosque de Agua, ANP, zonas críticas) a ZonaEspecial.
# Uso (desde probosque/):
#   docker compose exec backend python manage.py cargar_zonas /docs/pruebas/zonas_ficticias.geojson
#   docker compose exec backend python manage.py cargar_zonas capa.zip --tipo ANP --campo-nombre NOMBRE
# Cada elemento (feature) del archivo es una zona. El tipo sale de --tipo o de la propiedad "tipo" del elemento.
import os

from django.contrib.gis.gdal import DataSource, GDALException
from django.contrib.gis.geos import MultiPolygon, Polygon
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from aprobacion.models import ZonaEspecial


class Command(BaseCommand):
    help = 'Carga zonas especiales (GeoJSON, KML o Shapefile en .zip) para cruzarlas con los predios.'

    def add_arguments(self, parser):
        parser.add_argument('archivo')
        parser.add_argument('--tipo', choices=ZonaEspecial.Tipo.values,
                            help='Tipo de todas las zonas del archivo. Si no se da, se lee la propiedad "tipo".')
        parser.add_argument('--campo-nombre', default='nombre', help='Propiedad con el nombre de la zona.')
        parser.add_argument('--reemplazar', action='store_true',
                            help='Borra antes las zonas que vinieron de este mismo archivo (no toca las demás).')

    def handle(self, archivo, tipo, campo_nombre, reemplazar, **opciones):
        ruta = f'/vsizip/{archivo}' if archivo.lower().endswith('.zip') else archivo
        try:
            fuente = DataSource(ruta)
        except GDALException:
            raise CommandError(f'No se pudo leer {archivo}. Revisa la ruta y el formato.')
        nombre_archivo = os.path.basename(archivo)

        zonas = []
        for capa in fuente:
            for n, elemento in enumerate(capa, start=1):
                campos = {c: elemento.get(c) for c in elemento.fields}
                tipo_zona = tipo or campos.get('tipo')
                if tipo_zona not in ZonaEspecial.Tipo.values:
                    raise CommandError(f'Elemento {n}: tipo "{tipo_zona}" no válido. Usa --tipo o la propiedad '
                                       f'"tipo" con uno de: {", ".join(ZonaEspecial.Tipo.values)}.')
                geometria = elemento.geom
                geometria.set_3d(False)
                if geometria.srs is not None and geometria.srs.srid != 4326:
                    geometria.transform(4326)  # por ejemplo, de UTM o EPSG 6372 a coordenadas GPS
                geos = geometria.geos
                if isinstance(geos, Polygon):
                    geos = MultiPolygon(geos)
                if not isinstance(geos, MultiPolygon):
                    continue  # puntos o líneas no son zonas
                geos.srid = 4326
                zonas.append(ZonaEspecial(nombre=campos.get(campo_nombre) or f'{nombre_archivo} #{n}',
                                          tipo=tipo_zona, geometria=geos, fuente=nombre_archivo))
        if not zonas:
            raise CommandError('El archivo no trae polígonos.')

        with transaction.atomic():
            if reemplazar:
                borradas, _ = ZonaEspecial.objects.filter(fuente=nombre_archivo).delete()
                self.stdout.write(f'Se quitaron {borradas} zonas anteriores de {nombre_archivo}.')
            ZonaEspecial.objects.bulk_create(zonas)
        for zona in zonas:
            self.stdout.write(f'  {zona.get_tipo_display()}: {zona.nombre}')
        self.stdout.write(self.style.SUCCESS(f'Listo: {len(zonas)} zonas cargadas.'))
