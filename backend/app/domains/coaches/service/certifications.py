from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.coaches.repo import certifications as repo
from app.domains.notifications.service.outbox import enqueue
from app.shared.time import format_date_time, today_in, zoned_to_utc
from app.shared.wording import CERTIFICATION_COPY

if TYPE_CHECKING:
    from app.domains.coaches.schemas import CertificationChanges, NewCertification
    from app.domains.coaches.types import Certification, PublicCertification

MAX_CERTIFICATIONS = 20

REMINDER_DAYS = 30


async def list_certifications(db: Db, provider_id: str) -> list[Certification]:
    return await repo.list_all(db, provider_id)


async def list_public_certifications(db: Db, provider_id: str) -> list[PublicCertification]:
    return [
        {"name": c["name"], "level": c["level"], "yearEarned": c["yearEarned"], "expiresOn": c["expiresOn"], "proofUrl": c["proofUrl"]}
        for c in await list_certifications(db, provider_id)
        if not c["expired"]
    ]


def _refuse_incoherent(year_earned: int | None, expires_on: str | None) -> None:
    if year_earned is not None and expires_on and int(expires_on[:4]) < year_earned:
        raise AppError("invalid_input", "The expiry date is before the year earned", {"field": "expiresOn"})


async def add_certification(db: Db, provider_id: str, cert: NewCertification) -> Certification:
    _refuse_incoherent(cert.year_earned, cert.expires_on)
    await repo.lock_provider(db, provider_id)
    if await repo.count(db, provider_id) >= MAX_CERTIFICATIONS:
        raise fail.conflict(f"You can list up to {MAX_CERTIFICATIONS} certifications.")
    cert_id = new_id("cer")
    await repo.insert(db, cert_id, provider_id, [cert.name, cert.level, cert.year_earned, cert.expires_on, cert.proof_url])
    return next(c for c in await list_certifications(db, provider_id) if c["id"] == cert_id)


async def change_certification(provider_id: str, certification_id: str, changes: CertificationChanges) -> Certification:
    async with tx() as t:
        await repo.lock_provider(t, provider_id)
        current = next((c for c in await list_certifications(t, provider_id) if c["id"] == certification_id), None)
        if current is None:
            raise fail.not_found("Certification")
        merged = {**current, **changes.given()}
        _refuse_incoherent(merged["yearEarned"], merged["expiresOn"])
        await repo.update(t, certification_id, provider_id, [merged["name"], merged["level"], merged["yearEarned"], merged["expiresOn"], merged["proofUrl"]])
        return next(c for c in await list_certifications(t, provider_id) if c["id"] == certification_id)


async def remove_certification(db: Db, provider_id: str, certification_id: str) -> None:
    if not await repo.delete(db, provider_id, certification_id):
        raise fail.not_found("Certification")


async def enqueue_certification_reminders(db: Db) -> int:
    due = await repo.expiring(db, REMINDER_DAYS)
    for c in due:
        days = (date.fromisoformat(c["expiresOn"]) - date.fromisoformat(today_in(c["timezone"]))).days
        when = "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"
        await enqueue(
            db,
            {
                "userId": c["userId"],
                "kind": "certification.expiring",
                "title": CERTIFICATION_COPY["reminderTitle"],
                "body": fill(
                    "{name} expires {when} ({date}). Update it in Settings once you've renewed.",
                    name=c["name"],
                    when=when,
                    date=format_date_time(zoned_to_utc(c["expiresOn"], "12:00", c["timezone"]), c["timezone"], {"hour": None, "minute": None}),
                ),
                "link": "/settings/business",
                "dedupeKey": f"cert:{c['id']}:{c['expiresOn']}",
            },
        )
    return len(due)
