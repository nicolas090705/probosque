from datetime import timedelta


def sumar_dias_habiles(fecha, dias):
    """Suma días hábiles (lunes a viernes) a una fecha.
    No descuenta días festivos: el calendario oficial queda por definir."""
    while dias > 0:
        fecha += timedelta(days=1)
        if fecha.weekday() < 5:  # 0 = lunes ... 4 = viernes
            dias -= 1
    return fecha


def ultimo_dia_habil(anio, mes):
    """Último día hábil (lunes a viernes) de un mes. RO RHF 10.1 t): fecha límite para concluir actividades."""
    from datetime import date
    siguiente = date(anio + (mes == 12), mes % 12 + 1, 1)
    fecha = siguiente - timedelta(days=1)
    while fecha.weekday() >= 5:
        fecha -= timedelta(days=1)
    return fecha
