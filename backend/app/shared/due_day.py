from datetime import datetime, timedelta

from app.core import clock
from app.shared.time import add_days, zoned_parts, zoned_to_utc


def due_day(deadline: datetime, owed_since: datetime, time_zone: str, cash_on: datetime | None = None) -> datetime:
    if clock.ms(owed_since) <= clock.ms(deadline):
        return deadline
    if cash_on is not None:
        return cash_on
    first_day = str(zoned_parts(owed_since, time_zone)["date"])
    return zoned_to_utc(add_days(first_day, 1), "00:00", time_zone) - timedelta(seconds=1)
