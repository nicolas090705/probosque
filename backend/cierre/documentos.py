"""HU-5.1-01 · Todos los documentos asociados a una persona beneficiaria, de la solicitud al cierre.

Cada módulo guarda sus archivos en su propio modelo; aquí se juntan en una sola lista, en el orden del trámite,
para que la Instancia Ejecutora vea el expediente completo. Como un endpoint de Express que hace varios
"SELECT" y regresa un solo arreglo.

Cada documento: {'etapa', 'documento', 'tipo', 'nombre', 'url', 'fecha'}
  tipo: id del campo del formulario en los documentos de la solicitud (React lo traduce a su requisito);
        vacío en los demás.
"""
import os

from aprobacion.models import CuentaBancaria, FirmaContrato, Formalizacion
from cierre.models import Certificado, VerificacionFinal
from seguimiento.models import ValePlanta

ETAPAS = ['Solicitud', 'Contrato', 'Datos bancarios', 'Seguimiento', 'Finanzas', 'Sanciones', 'Cierre']


def _uno(modelo, solicitud):
    """El registro uno a uno de la solicitud, o None (como solicitud.formalizacion?. en JavaScript)."""
    return modelo.objects.filter(solicitud=solicitud).first()


def documentos_de(solicitud, url_completa=lambda url: url):
    """url_completa: convierte '/media/...' en 'http://.../media/...' (request.build_absolute_uri en la vista)."""
    lista = []

    def agregar(etapa, documento, archivo, fecha=None, tipo=''):
        if not archivo:  # FileField vacío (los opcionales)
            return
        lista.append({
            'etapa': etapa, 'documento': documento, 'tipo': tipo,
            'nombre': os.path.basename(archivo.name), 'url': url_completa(archivo.url),
            'fecha': fecha.isoformat() if fecha else None,
        })

    # 1. Solicitud: requisitos y polígono que subió la persona (HU-1.2-01 y HU-1.3-01)
    for d in solicitud.documentos.order_by('id'):
        agregar('Solicitud', d.tipo, d.archivo, d.fecha_carga.date(), tipo=d.tipo)

    # 2. Contrato de adhesión: el enviado/firmado en línea y el que registró la Instancia Ejecutora (HU-2.7 y 2.8)
    firma = _uno(FirmaContrato, solicitud)
    formalizacion = _uno(Formalizacion, solicitud)
    if firma:
        agregar('Contrato', f'Contrato de adhesión {firma.numero} (enviado, firmado por el Comité)', firma.contrato,
                firma.enviado_el.date())
        if firma.contrato_firmado:  # con el sello electrónico de la persona (y de la segunda persona)
            ultima = max(f for f in (firma.firmado_el, firma.firmado_segunda_el) if f)
            agregar('Contrato', f'Contrato de adhesión {firma.numero} (firmado en línea)', firma.contrato_firmado,
                    ultima.date())
    ya_listados = {firma.contrato.name, firma.contrato_firmado.name} if firma else set()
    if formalizacion and formalizacion.contrato_firmado.name not in ya_listados:
        agregar('Contrato', 'Contrato de adhesión firmado', formalizacion.contrato_firmado, formalizacion.firmado_el)

    # 3. Datos bancarios (HU-2.9-01)
    cuenta = _uno(CuentaBancaria, solicitud)
    if cuenta:
        agregar('Datos bancarios', 'Estado de cuenta', cuenta.estado_cuenta, cuenta.fecha_registro)
        agregar('Datos bancarios', 'Contrato de la cuenta mancomunada', cuenta.contrato_mancomunado, cuenta.fecha_registro)

    # 4. Seguimiento: reportes con sus soportes, evaluaciones y vales de planta (módulo 3)
    for r in solicitud.reportes.prefetch_related('soportes').order_by('enviado_el', 'id'):
        nombre = f'Reporte de {r.periodo}' if r.periodo else r.get_tipo_display()
        agregar('Seguimiento', nombre, r.archivo, r.enviado_el)
        for i, s in enumerate(r.soportes.all(), start=1):
            agregar('Seguimiento', f'{nombre} · soporte {i}', s.archivo, r.enviado_el)
    for i in solicitud.inspecciones.order_by('fecha', 'id'):
        agregar('Seguimiento', f'Evaluación {i.get_modalidad_display().lower()} ({i.get_obligacion_display().lower()})',
                i.formato, i.fecha)
    for v in ValePlanta.objects.filter(solicitud=solicitud).order_by('emitido_el'):
        agregar('Seguimiento', f'Carta compromiso del vale {v.numero}', v.carta_compromiso, v.emitido_el)

    # 5. Finanzas: soportes y comprobantes de cada ministración, reintegros (módulo 4)
    for m in solicitud.ministraciones.prefetch_related('soportes').order_by('numero'):
        for s in m.soportes.all():
            agregar('Finanzas', f'Ministración {m.numero} · {s.get_tipo_display()}', s.archivo, m.turnada_el)
        agregar('Finanzas', f'Ministración {m.numero} · comprobante de pago', m.comprobante, m.pagada_el)
    for r in solicitud.reintegros.prefetch_related('soportes').order_by('id'):
        agregar('Finanzas', 'Reintegro · determinación del bloqueo', r.determinacion)
        for i, s in enumerate(r.soportes.all(), start=1):
            agregar('Finanzas', f'Reintegro · soporte {i}', s.archivo)

    # 6. Suspensiones, bajas y sustituciones (N9 y N21)
    for s in solicitud.sanciones.order_by('fecha'):
        agregar('Sanciones', f'Acuerdo del Comité: {s.get_tipo_display().lower()}', s.determinacion, s.fecha)
    for s in solicitud.sustituciones.order_by('fecha'):
        agregar('Sanciones', f'Sustitución: {s.get_tipo_display()}', s.acuerdo, s.fecha)
    # Si esta persona entró en lugar de otra (RO 10.2 b). hasattr da False si no existe el uno a uno
    entrada = solicitud.sustituye if hasattr(solicitud, 'sustituye') else None
    if entrada:
        agregar('Sanciones', f'Acuerdo de sustitución (entra en lugar de {entrada.sale.folio})', entrada.acuerdo, entrada.fecha)

    # 7. Cierre: verificación final y certificado firmado (módulo 5)
    verificacion = _uno(VerificacionFinal, solicitud)
    if verificacion:
        agregar('Cierre', 'Acta de la verificación técnica final', verificacion.acta, verificacion.fecha)
    certificado = _uno(Certificado, solicitud)
    if certificado:
        agregar('Cierre', 'Certificado de graduación firmado', certificado.archivo_firmado, certificado.firmado_el)
    return lista
