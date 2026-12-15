from django.contrib import admin

from .models import (
    FirmaContrato,
    Contrato, DiagnosticoTecnico, Dictamen, EvidenciaDiagnostico, Listado, Priorizacion, SuperficieConcepto,
    ZonaEspecial,
)


@admin.register(ZonaEspecial)
class ZonaEspecialAdmin(admin.ModelAdmin):
    """HU-2.2-01: capas del SIG. Se cargan con el comando cargar_zonas; aquí solo se consultan o se borran."""
    list_display = ['nombre', 'tipo', 'fuente']
    list_filter = ['tipo']
    search_fields = ['nombre']


@admin.register(Dictamen)
class DictamenAdmin(admin.ModelAdmin):
    list_display = ['solicitud', 'tipo', 'resultado', 'fecha']
    list_filter = ['tipo', 'resultado']
    search_fields = ['solicitud__folio']


@admin.register(Listado)
class ListadoAdmin(admin.ModelAdmin):
    list_display = ['convocatoria', 'techo', 'comprometido', 'disponible', 'aprobado_el']


@admin.register(Contrato)
class ContratoAdmin(admin.ModelAdmin):
    list_display = ['solicitud', 'superficie', 'generado_el', 'validado_el']


class SuperficieConceptoInline(admin.TabularInline):
    model = SuperficieConcepto
    extra = 0


class EvidenciaDiagnosticoInline(admin.TabularInline):
    model = EvidenciaDiagnostico
    extra = 0


@admin.register(DiagnosticoTecnico)
class DiagnosticoTecnicoAdmin(admin.ModelAdmin):
    """HU-2.2-01. Se registra desde la pantalla de la Delegación; aquí solo se consulta."""
    list_display = ['solicitud', 'fecha_visita', 'tecnico', 'cobertura_arborea', 'resultado']
    list_filter = ['resultado', 'zona_climatica']
    readonly_fields = ['superficie_poligono', 'resultado', 'motivos']
    inlines = [SuperficieConceptoInline, EvidenciaDiagnosticoInline]


@admin.register(Priorizacion)
class PriorizacionAdmin(admin.ModelAdmin):
    list_display = ['solicitud', 'puntaje', 'evaluada_el']


@admin.register(FirmaContrato)
class FirmaContratoAdmin(admin.ModelAdmin):
    list_display = ('solicitud', 'numero', 'enviado_el', 'firmado_el', 'firmado_segunda_el')
    readonly_fields = ('firmado_el', 'huella', 'firmado_segunda_el', 'huella_segunda')
