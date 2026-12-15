"""Correos del módulo 4: pago disponible (HU-4.1-04) y requerimiento de reintegro (HU-4.2-01).
Sin EMAIL_HOST se imprimen en la consola (docker compose logs backend), igual que los del módulo 2."""
import logging

from django.conf import settings
from django.core.mail import send_mail

logger = logging.getLogger(__name__)


def _enviar(asunto, mensaje, solicitud, que):
    try:
        send_mail(asunto, mensaje, settings.DEFAULT_FROM_EMAIL, [solicitud.correo])
        return True
    except Exception:  # SMTP caído, credenciales mal, sin internet...
        logger.exception('No se pudo enviar el aviso de %s de %s', que, solicitud.folio)
        return False


def avisar_pago_disponible(ministracion):
    """HU-4.1-04: la Ventanilla avisa que el pago ya está disponible. Aquí el correo ES la acción:
    regresa False si no salió, y la vista no marca la ministración como notificada."""
    s = ministracion.solicitud
    if ministracion.forma_pago == ministracion.FormaPago.CHEQUE:
        como = (
            f'Su cheque número {ministracion.referencia} ya está disponible. Recójalo con una identificación oficial '
            f'en la Delegación Regional Forestal {s.delegacion}.'
        )
    else:
        clabe = getattr(getattr(s, 'cuenta_bancaria', None), 'clabe', '')
        como = (
            f'El depósito se hizo por transferencia a su cuenta con CLABE terminada en {clabe[-4:]} '
            f'(clave de rastreo {ministracion.referencia}).'
        )
    mensaje = (
        f'Estimada persona beneficiaria ({s.nombres} {s.primer_apellido}):\n\n'
        f'Le informamos que la ministración {ministracion.numero} de {ministracion.de_total} de su apoyo del programa '
        f'{s.convocatoria.programa.nombre} (folio de proyecto {s.folio_proyecto}) está disponible.\n\n'
        f'Importe: ${ministracion.importe:,.2f}\n'
        f'Fecha del pago: {ministracion.pagada_el:%d/%m/%Y}\n\n'
        f'{como}\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    return _enviar(f'PROBOSQUE · Pago disponible · {s.folio_proyecto}', mensaje, s, 'pago disponible')


def avisar_pago_realizado(ministracion):
    """Aviso automático en cuanto Finanzas registra el pago (HU-4.1-03). Es un aviso, no la acción: si el correo
    falla el pago queda registrado igual y la respuesta lo dice (correo_enviado). Para el cheque, la Delegación
    sigue avisando cuando ya se puede recoger (HU-4.1-04)."""
    s = ministracion.solicitud
    if ministracion.forma_pago == ministracion.FormaPago.CHEQUE:
        como = (f'Se emitió el cheque número {ministracion.referencia}. La Delegación Regional Forestal {s.delegacion} '
                f'le avisará cuando pueda recogerlo.')
    else:
        clabe = getattr(getattr(s, 'cuenta_bancaria', None), 'clabe', '')
        como = (f'Se depositó por transferencia a su cuenta con CLABE terminada en {clabe[-4:]} '
                f'(clave de rastreo {ministracion.referencia}).')
    mensaje = (
        f'Estimada persona beneficiaria ({s.nombres} {s.primer_apellido}):\n\n'
        f'La Dirección de Administración, Finanzas y de Gestión Documental registró el pago de la ministración '
        f'{ministracion.numero} de {ministracion.de_total} de su apoyo del programa {s.convocatoria.programa.nombre} '
        f'(folio de proyecto {s.folio_proyecto}).\n\n'
        f'Importe: ${ministracion.importe:,.2f}\n'
        f'Fecha del pago: {ministracion.pagada_el:%d/%m/%Y}\n\n'
        f'{como}\n\n'
        f'Consulte sus pagos y sus comprobantes al iniciar sesión en {settings.FRONTEND_URL}/#/estatus?pestana=pagos.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    return _enviar(f'PROBOSQUE · Pago realizado · {s.folio_proyecto}', mensaje, s, 'pago realizado')


def avisar_reintegro(reintegro):
    """HU-4.2-01: requerimiento de reintegro con el importe y la cuenta de PROBOSQUE. El reintegro ya quedó
    guardado y la persona lo ve en "Mis solicitudes" (HU-4.2-02): si el correo falla solo se regresa False."""
    s = reintegro.solicitud
    bloqueo = (
        'Además, por determinación de la instancia normativa, no podrá presentar nuevas solicitudes en los programas '
        'de PROBOSQUE mientras el reintegro esté pendiente.\n\n' if reintegro.bloqueo else ''
    )
    mensaje = (
        f'Estimada persona beneficiaria ({s.nombres} {s.primer_apellido}):\n\n'
        f'La Unidad Jurídica, de Igualdad de Género y Erradicación de la Violencia de PROBOSQUE le requiere el '
        f'reintegro del apoyo del programa {s.convocatoria.programa.nombre} (folio de proyecto {s.folio_proyecto}).\n\n'
        f'Causa: {reintegro.get_causa_display()}\n'
        f'Motivo: {reintegro.motivo}\n'
        f'Importe a reintegrar: ${reintegro.importe:,.2f}\n\n'
        f'Deposite el importe de manera inmediata en la cuenta de PROBOSQUE:\n'
        f'  Banco: {reintegro.banco}\n'
        f'  CLABE: {reintegro.clabe}\n'
        f'  Titular: {reintegro.titular}\n'
        f'  Referencia: {s.folio_proyecto}\n\n'
        f'{bloqueo}'
        f'Puede consultar este requerimiento al iniciar sesión en {settings.FRONTEND_URL}/#/estatus.\n\n'
        f'Este correo se generó automáticamente; no lo responda.'
    )
    return _enviar(f'PROBOSQUE · Requerimiento de reintegro · {s.folio_proyecto}', mensaje, s, 'reintegro')
