# Estadísticas de Plantaciones Sustentables: en qué va cada solicitud, cómo se suman los montos (solicitado,
# aprobado, pagado, ajustado y reintegrado) y cuánta planta se entregó.
# Solo lee la base de datos; no cambia nada.
#
#   docker compose exec backend python manage.py estadisticas_plantaciones
#   docker compose exec backend python manage.py estadisticas_plantaciones --ejercicio 2026
#
# Para tener datos que sumar, antes se puede correr `escenario_plantaciones` (una o varias veces).
from collections import Counter
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db.models import Sum

from aprobacion.models import Dictamen
from finanzas.models import Ministracion, Reintegro, total_pagado
from registro.apoyos import CONCEPTOS_PS, PROGRAMA_PS, ajuste_ps
from registro.models import Solicitud
from seguimiento.models import Inspeccion


def pesos(monto):
    return f'${Decimal(monto or 0):,.2f}'


class Command(BaseCommand):
    help = 'Muestra las estadísticas de Plantaciones Sustentables: estados, montos y planta.'

    def add_arguments(self, parser):
        parser.add_argument('--ejercicio', type=int, help='Solo las convocatorias de ese ejercicio fiscal.')

    def titulo(self, texto):
        self.stdout.write(self.style.MIGRATE_HEADING(f'\n{texto}'))

    def fila(self, etiqueta, valor):
        self.stdout.write(f'  {etiqueta:<52}{valor:>16}')

    def handle(self, *args, **opciones):
        solicitudes = Solicitud.objects.filter(convocatoria__programa__clave=PROGRAMA_PS).select_related('convocatoria__programa')
        if opciones['ejercicio']:
            solicitudes = solicitudes.filter(convocatoria__ejercicio=opciones['ejercicio'])
        solicitudes = list(solicitudes.prefetch_related('dictamenes', 'ministraciones', 'inspecciones', 'vales_planta'))
        self.stdout.write(self.style.MIGRATE_HEADING(
            f'=== Plantaciones Sustentables · {len(solicitudes)} solicitudes'
            + (f' del ejercicio {opciones["ejercicio"]}' if opciones['ejercicio'] else '') + ' ==='))
        if not solicitudes:
            self.stdout.write('  No hay solicitudes. Corre primero: python manage.py escenario_plantaciones')
            return

        self.titulo('1. En qué va cada solicitud')
        estados = Counter(s.estado for s in solicitudes)
        for estado, etiqueta in Solicitud.Estado.choices:
            if estados[estado]:
                self.fila(etiqueta, estados[estado])

        self.titulo('2. Por concepto de apoyo (RO 7.2)')
        for clave, (numero, nombre, tarifa, _, _) in CONCEPTOS_PS.items():
            del_concepto = [s for s in solicitudes if (s.datos_programa or {}).get('concepto') == clave]
            hectareas = sum((Decimal(str(s.datos_ps().get('superficie') or 0)) for s in del_concepto), Decimal(0))
            self.fila(f'{numero}. {nombre[:44]}', f'{len(del_concepto)} sol · {float(hectareas):g} ha')

        self.titulo('3. Cómo se suman los montos')
        solicitado = sum((Decimal(str(s.apoyo['total'])) for s in solicitudes if s.apoyo), Decimal(0))
        beneficiarias = [s for s in solicitudes if s.monto_aprobado is not None]
        aprobado = sum((s.monto_aprobado for s in beneficiarias), Decimal(0))
        pagado = sum((total_pagado(s) for s in beneficiarias), Decimal(0))
        # Apoyo final: lo aprobado por el porcentaje que la Delegación verificó en campo (RO 7.2)
        final, ajustadas, incumplidas = Decimal(0), 0, 0
        for s in beneficiarias:
            verificacion = next((i for i in s.inspecciones.all() if i.obligacion == Inspeccion.Obligacion.FINAL), None)
            if verificacion is None or verificacion.porcentaje_ejecutado is None:
                continue
            ajuste = ajuste_ps(s.monto_aprobado, verificacion.porcentaje_ejecutado)
            if ajuste is None or verificacion.resultado != Inspeccion.Resultado.CUMPLE:
                incumplidas += 1
                final += total_pagado(s)
            else:
                final += ajuste
                ajustadas += ajuste < s.monto_aprobado
        reintegros = Reintegro.objects.filter(solicitud__in=beneficiarias)
        self.fila('Solicitado (tarifa × superficie de cada solicitud)', pesos(solicitado))
        self.fila(f'Aprobado por el Comité ({len(beneficiarias)} beneficiarias)', pesos(aprobado))
        self.fila('Pagado en ministraciones', pesos(pagado))
        self.fila('Aprobado sin pagar (pendiente o ya ajustado)', pesos(aprobado - pagado))
        self.fila('Apoyo final de las que ya tienen verificación', pesos(final))
        self.fila('  con ajuste proporcional (70% a 99% ejecutado)', ajustadas)
        self.fila('  con menos del 70%: sin segunda y con reintegro', incumplidas)
        self.fila('Reintegros requeridos', pesos(reintegros.aggregate(s=Sum('importe'))['s']))
        self.fila('  ya devueltos', pesos(reintegros.filter(devuelto_el__isnull=False).aggregate(s=Sum('importe'))['s']))
        self.fila('  personas en el Listado de Incumplidas', reintegros.filter(bloqueo=True).count())

        self.titulo('4. Ministraciones (nómina)')
        ministraciones = Ministracion.objects.filter(solicitud__in=beneficiarias)
        for estado, etiqueta in Ministracion.Estado.choices:
            del_estado = ministraciones.filter(estado=estado)
            if del_estado.exists():
                self.fila(etiqueta, f"{del_estado.count()} · {pesos(del_estado.aggregate(s=Sum('monto'))['s'])}")

        self.titulo('5. Planta (RO 7.2, apoyos por hectárea)')
        maximo = sum((s.planta['maximo'] for s in beneficiarias if s.planta), 0)
        vales = [v for s in beneficiarias for v in s.vales_planta.all()]
        self.fila('Planta que corresponde a las beneficiarias (máximo)', f'{maximo:,}')
        self.fila('Amparada en vales', f'{sum(v.cantidad for v in vales if v.estado != "VENCIDO"):,}')
        self.fila('Entregada en vivero', f'{sum(v.cantidad for v in vales if v.estado == "ENTREGADO"):,}')

        self.titulo('6. Priorización')
        puntajes = [d.puntaje for s in solicitudes for d in s.dictamenes.all()
                    if d.tipo == Dictamen.Tipo.TECNICO and d.puntaje is not None]
        if puntajes:
            self.fila('Puntaje de priorización (mínimo · promedio · máximo)',
                      f'{min(puntajes):.0f} · {sum(puntajes) / len(puntajes):.1f} · {max(puntajes):.0f}')
        self.stdout.write('')
