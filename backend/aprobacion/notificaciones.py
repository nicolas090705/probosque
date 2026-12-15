"""Correos al solicitante: aviso de faltantes de la ventanilla (HU-2.1-01), alta como beneficiario con su
folio para crear la cuenta (HU-2.5-01) y contrato de adhesión (HU-2.7-01)."""
import logging
from urllib.parse import quote

from django.conf import settings
from django.core.mail import EmailMessage, send_mail

logger = logging.getLogger(__name__)


def avisar_faltantes(solicitud, faltantes):
    """Manda al correo del solicitante la lista de documentos faltantes o incorrectos y su plazo.
    Regresa True si se envió. Si el servidor de correo falla, la subsanación ya quedó guardada:
    solo se registra el error y se regresa False para que la ventanilla avise por otro medio."""
    asunto = f'PROBOSQUE · Solicitud {solicitud.folio}: documentación por corregir'
    mensaje = (
        f'Estimada persona solicitante ({solicitud.nombres} {solicitud.primer_apellido}):\n\n'
        f'La Delegación Regional Forestal {solicitud.delegacion} revisó su solicitud {solicitud.folio} '
        f'y encontró los siguientes documentos faltantes o incorrectos:\n\n'
        f'{faltantes}\n\n'
        f'Tiene hasta el {solicitud.limite_subsanacion:%d/%m/%Y} para entregarlos corregidos. '
        f'Para hacerlo entre a {settings.FRONTEND_URL}/#/estatus y escriba su folio ({solicitud.folio}) y este '
        f'mismo correo ({solicitud.correo}); no necesita crear una cuenta.\n\n'
        f'Si no se subsana en el plazo, la solicitud no podrá continuar.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    try:
        send_mail(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [solicitud.correo])
        return True
    except Exception:  # SMTP caído, credenciales mal, sin internet...
        logger.exception('No se pudo enviar el aviso de faltantes de %s', solicitud.folio)
        return False


def avisar_visita(visita):
    """Plantaciones · Avisa a la persona solicitante la fecha de la visita técnica (necesidad 11; RO PS 8.1.7).
    Regresa True si se envió; si el correo falla, la cita ya quedó guardada y se avisa por otro medio."""
    s = visita.solicitud
    asunto = f'PROBOSQUE · Solicitud {s.folio}: visita técnica a su predio'
    mensaje = (
        f'Estimada persona solicitante ({s.nombres} {s.primer_apellido}):\n\n'
        f'La Delegación Regional Forestal {s.delegacion} visitará su predio el {visita.fecha:%d/%m/%Y} a las '
        f'{visita.hora:%H:%M}. Punto de encuentro: {visita.lugar}. Le atenderá: {visita.tecnico}.\n\n'
        f'Su presencia es necesaria para delimitar el polígono y medir la superficie (RO 8.1.7). Si no puede acudir, '
        f'comuníquese con su Delegación para cambiar la fecha.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    try:
        send_mail(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [s.correo])
        return True
    except Exception:
        logger.exception('No se pudo enviar el aviso de visita de %s', s.folio)
        return False


def avisar_no_factible(solicitud, motivo):
    """HU-2.6-01 · Avisa a la persona solicitante que su solicitud no resultó factible y por qué (RO PS 10.1 e:
    se le notifica el resultado de la evaluación). Regresa True si se envió; si el correo falla, el dictamen ya
    quedó guardado y la Delegación avisa por otro medio."""
    asunto = f'PROBOSQUE · Solicitud {solicitud.folio}: resultado de la dictaminación'
    mensaje = (
        f'Estimada persona solicitante ({solicitud.nombres} {solicitud.primer_apellido}):\n\n'
        f'Su solicitud {solicitud.folio} del programa {solicitud.convocatoria.programa.nombre} fue dictaminada y '
        f'resultó NO FACTIBLE por el siguiente motivo:\n\n{motivo}\n\n'
        f'Puede consultar el detalle en {settings.FRONTEND_URL}/#/estatus con su folio y este correo, o acudir a la '
        f'Delegación Regional Forestal {solicitud.delegacion}.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    try:
        send_mail(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [solicitud.correo])
        return True
    except Exception:
        logger.exception('No se pudo enviar el aviso de no factible de %s', solicitud.folio)
        return False


def avisar_alta_beneficiario(solicitud):
    """HU-2.5-01: el Comité aprobó la solicitud en el listado definitivo. Se le avisa a la persona y se le
    manda su folio con el enlace para crear su cuenta (folio + correo + contraseña) e iniciar sesión.
    Igual que el aviso de faltantes: la aprobación ya quedó guardada, así que si el correo falla solo se
    registra el error y se regresa False."""
    programa = solicitud.convocatoria.programa.nombre
    enlace = f'{settings.FRONTEND_URL}/registrar-beneficiario?folio={quote(solicitud.folio)}'
    if solicitud.usuario_id:  # ya tenía cuenta (el Comité reabrió y volvió a aprobar el listado)
        cuenta = (
            f'Ya tiene una cuenta en el sistema con este correo. Inicie sesión en '
            f'{settings.FRONTEND_URL}/ingresar para consultar su estatus.'
        )
    else:
        cuenta = (
            f'Para dar seguimiento a su apoyo, cree su cuenta en el sistema PROBOSQUE:\n\n'
            f'  1. Entre a {enlace}\n'
            f'  2. Escriba su folio de solicitud: {solicitud.folio}\n'
            f'  3. Escriba este mismo correo ({solicitud.correo}) y elija una contraseña de al menos 8 caracteres.\n\n'
            f'Después podrá iniciar sesión con su correo y contraseña en {settings.FRONTEND_URL}/ingresar.'
        )
    asunto = f'PROBOSQUE · Solicitud {solicitud.folio} aprobada: ya es persona beneficiaria'
    mensaje = (
        f'Estimada persona beneficiaria ({solicitud.nombres} {solicitud.primer_apellido}):\n\n'
        f'El Comité de Admisión y Seguimiento aprobó su solicitud en el listado definitivo del programa '
        f'{programa}, ejercicio fiscal {solicitud.convocatoria.ejercicio}.\n\n'
        f'Folio de solicitud: {solicitud.folio}\n'
        f'Folio de proyecto: {solicitud.folio_proyecto}\n'
        f'Monto del apoyo aprobado: ${solicitud.monto_aprobado:,.2f}\n\n'
        f'{cuenta}\n\n'
        f'Al iniciar sesión, en "Mis solicitudes" capture sus datos bancarios (CLABE de 18 dígitos, titular y '
        f'banco) y adjunte la carátula de su estado de cuenta: el apoyo se deposita en esa cuenta.\n\n'
        f'Próximamente recibirá su contrato de adhesión.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    try:
        send_mail(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [solicitud.correo])
        return True
    except Exception:
        logger.exception('No se pudo enviar el aviso de alta de %s', solicitud.folio)
        return False


def compromisos_del_contrato(modelo):
    """Los compromisos que trae el contrato (clave "compromisos" del modelo con el que el portal generó el PDF), para
    repetirlos en el correo con las mismas palabras. Lista vacía si no llegaron."""
    compromisos = modelo.get('compromisos') if isinstance(modelo, dict) else None
    return [str(c) for c in compromisos] if isinstance(compromisos, list) else []


def enviar_contrato(solicitud, contrato_pdf, numero, folio_proyecto, compromisos=()):
    """HU-2.7-01: manda al beneficiario su contrato de adhesión (PDF adjunto) y le notifica que ya
    forma parte del programa. A diferencia del aviso de faltantes, aquí el correo ES la acción:
    si falla, el error sube a la vista y no se anota nada en el historial."""
    programa = solicitud.convocatoria.programa.nombre
    ejercicio = solicitud.convocatoria.ejercicio
    asunto = f'PROBOSQUE · Ya forma parte del programa {programa} · Contrato {numero}'
    lista = ''.join(f'  {i}. {c}\n' for i, c in enumerate(compromisos, start=1))
    lista = f'Al firmar, usted se compromete a:\n{lista}\n' if lista else ''
    mensaje = (
        f'Estimada persona beneficiaria ({solicitud.nombres} {solicitud.primer_apellido}):\n\n'
        f'Le informamos que su solicitud {solicitud.folio} fue aprobada por el Comité en el listado definitivo, '
        f'por lo que a partir de ahora forma parte del programa {programa}, ejercicio fiscal {ejercicio}, '
        f'como persona beneficiaria.\n\n'
        f'Folio de proyecto: {folio_proyecto}\n'
        f'Número de contrato: {numero}\n\n'
        f'Adjuntamos su Contrato de Adhesión. Conforme al numeral 8.1.7 de las Reglas de Operación, debe '
        f'suscribirlo en tiempo y forma, dentro de los plazos que establece la Convocatoria. Puede firmarlo en '
        f'línea desde su cuenta (Mis solicitudes → Contrato de adhesión) o acudir con una identificación oficial '
        f'a la Delegación Regional Forestal {solicitud.delegacion}.\n\n'
        f'{lista}'
        f'El apoyo se entrega en ministraciones después de la firma del contrato y conforme a la '
        f'disponibilidad presupuestal de PROBOSQUE.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    correo = EmailMessage(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [solicitud.correo])
    correo.attach(f'Contrato_{numero}.pdf', contrato_pdf.read(), 'application/pdf')
    correo.send()  # si el servidor de correo falla, lanza la excepción
