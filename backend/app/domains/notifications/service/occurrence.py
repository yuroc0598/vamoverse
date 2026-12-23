from datetime import datetime

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.notifications.repo import occurrence as repo
from app.domains.notifications.types import DueNotification

HOUR_MS = 3_600_000

REFERENCES = {
    "reminder.24h": {"prefix": "reminder24h:", "window": 24 * HOUR_MS},
    "reminder.2h": {"prefix": "reminder2h:", "window": 2 * HOUR_MS},
    "event.starting": {"prefix": "event.starting:", "window": 24 * HOUR_MS},
}


def is_timed_kind(kind: str) -> bool:
    return kind in REFERENCES


async def current_start(db: Db, n: DueNotification) -> datetime | None:
    spec = REFERENCES.get(n["kind"])
    dedupe = n.get("dedupeKey")
    if spec is None or not dedupe or not dedupe.startswith(spec["prefix"]):
        return None
    target_id = dedupe[len(spec["prefix"]) :].partition(":")[0]
    if not target_id:
        return None
    if n["kind"] == "event.starting":
        row = await maybe_one(db, repo.START_BY_REGISTRATION, [target_id, n["userId"]])
    else:
        row = await maybe_one(db, repo.START_BY_BOOKING, [target_id, n["userId"]])
    if not row:
        return None
    start = row["startsAt"]
    start_ms = clock.ms(start if isinstance(start, datetime) else datetime.fromisoformat(str(start)))
    created = n["createdAt"]
    queued = clock.ms(created if isinstance(created, datetime) else datetime.fromisoformat(str(created)))
    return clock.from_ms(start_ms) if start_ms > queued and start_ms <= queued + spec["window"] else None


def timely(start: datetime | None, send_at: datetime) -> bool:
    return start is not None and clock.ms(send_at) < clock.ms(start)
