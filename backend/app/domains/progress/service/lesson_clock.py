from datetime import datetime

from app.core import clock


def lesson_now() -> datetime:
    return clock.business_now()
