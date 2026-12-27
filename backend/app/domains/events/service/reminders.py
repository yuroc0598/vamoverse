from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.chat.service import payment_remind
from app.domains.chat.service.threads import direct_thread
from app.domains.events.repo import signups as repo
from app.domains.events.service import links as links_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.notifications.service import outbox
from app.domains.notifications.service import reminders as reminders_svc
from app.domains.payments.service.reminder_rule import already_reminded, manual_reminder_open
from app.shared import format as money
from app.shared import time as time_lib
from app.shared.wording import PAYMENT_REMINDER_COPY

MANUAL_GAP_MS = 24 * 3_600_000


if TYPE_CHECKING:
    from app.domains.events.types import OwedCandidate, RegistrationReminder, ReminderNotice


def reminder_text(o: OwedCandidate) -> ReminderNotice:
    first_starts_at = o["firstStartsAt"]
    assert first_starts_at is not None
    when = time_lib.format_date_time(first_starts_at, o["timezone"], {"hour": None, "minute": None})
    if o["sentAt"]:
        how = text.fill(PAYMENT_REMINDER_COPY["checkPayment"], coach=o["organizer"])
    elif o["canPayByCard"]:
        how = text.fill(PAYMENT_REMINDER_COPY["payByCard"], coach=o["organizer"])
    else:
        how = text.fill(PAYMENT_REMINDER_COPY["payDirectly"], coach=o["organizer"])
    return {
        "title": text.fill(PAYMENT_REMINDER_COPY["title"], title=o["title"], date=time_lib.format_date_time(first_starts_at, o["timezone"])),
        "body": f"{o['playerName']} · {when} · {money.format_money(o['amountCents'])}. {how}",
    }


async def post_camp_reminder_line(t: Db, event_id: str, payer_user_id: str, registration_id: str, reminder_id: str, amount_cents: int) -> None:
    from app.domains.events.service import camp_money_lines as camp_lines
    from app.domains.events.service.events import get_event_row

    event = await get_event_row(t, event_id)
    reg = await records_svc.get_registration(t, registration_id)
    assert event is not None and reg is not None
    regs = await camp_lines.order_regs(t, event_id, reg)
    await direct_thread(t, event["creatorProviderId"], payer_user_id)
    await payment_remind.post_registration_reminder_line(
        t,
        {
            "providerId": event["creatorProviderId"],
            "payerUserId": payer_user_id,
            "registrationId": registration_id,
            "reminderId": reminder_id,
            "title": await camp_lines.bill_item(t, event, regs),
            "amountCents": amount_cents,
        },
    )


async def remind_registration(db: Db, provider_id: str, registration_id: str, by_user_id: str) -> RegistrationReminder:
    reg = await records_svc.get_registration(db, registration_id, for_update=True)
    if reg is None or reg["providerId"] != provider_id:
        raise fail.not_found("Sign-up")
    o = await maybe_one(db, repo.OWED_CANDIDATE_SQL, [registration_id])
    if o is None:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    blocked = await payment_remind.reminder_blocked_text(db, provider_id, by_user_id, o["bookedByUserId"])
    if blocked is not None:
        raise fail.forbidden(blocked, {"reason": "blocked"})
    if not manual_reminder_open(o["lastManualAt"]):
        raise already_reminded([o["payerName"]])
    reminder_id = new_id("prm")
    rows = await db.query(repo.INSERT_REMINDER_SQL, [reminder_id, registration_id, by_user_id])
    notice = reminder_text(o)
    await outbox.enqueue(
        db,
        {
            "userId": o["bookedByUserId"],
            "kind": "payment.reminder",
            "title": notice["title"],
            "body": notice["body"],
            "link": links_svc.registration_path(registration_id),
            "dedupeKey": f"unpaid-manual:{reminder_id}",
        },
    )
    if o["eventKind"] in ("camp", "match"):
        await post_camp_reminder_line(db, reg["eventId"], o["bookedByUserId"], registration_id, reminder_id, o["amountCents"])
    return {"remindedAt": rows[0]["sentAt"], "nextAllowedAt": None}


async def enqueue_registration_reminders(db: Db, now: datetime | None = None) -> int:
    base = now if now is not None else clock.business_now()
    candidates = await db.query(repo.OWED_CANDIDATES_SQL, [base])

    def due(o: OwedCandidate, n: int) -> datetime:
        last_ends_at = o["lastEndsAt"]
        assert last_ends_at is not None
        day = str(time_lib.zoned_parts(last_ends_at, o["timezone"])["date"])
        return time_lib.zoned_to_utc(time_lib.add_days(day, n), "09:00", o["timezone"])

    sent = 0
    for o in candidates:
        steps = [1, 3, 7]
        index = next(
            (
                i
                for i, n in enumerate(steps)
                if base >= due(o, n) and base < (due(o, steps[i + 1]) if i + 1 < len(steps) else due(o, n) + timedelta(milliseconds=86_400_000))
            ),
            -1,
        )
        if index < 0:
            continue
        step = index + 1
        if o["sentAt"] is not None:
            continue
        if await maybe_one(db, repo.AUTO_REMINDED_SQL, [o["registrationId"], step]):
            continue
        recent_manual = await maybe_one(db, repo.RECENT_MANUAL_SQL, [o["registrationId"], base - timedelta(milliseconds=MANUAL_GAP_MS)])
        inserted = await db.query(repo.INSERT_AUTO_REMINDER_SQL, [new_id("prm"), o["registrationId"], step, bool(recent_manual)])
        if not inserted or recent_manual:
            continue
        notice = reminder_text(o)
        await outbox.enqueue(
            db,
            {
                "userId": o["bookedByUserId"],
                "kind": "payment.reminder",
                "title": notice["title"],
                "body": notice["body"],
                "link": links_svc.registration_path(o["registrationId"]),
                "dedupeKey": f"unpaid:{o['registrationId']}:{step}",
            },
        )
        sent += 1
    return sent


async def enqueue_event_starting_reminders(db: Db) -> int:
    rows = await db.query(repo.STARTING_REMINDERS_SQL, [clock.business_now()])
    for r in rows:
        await outbox.enqueue(
            db,
            {
                "userId": r["userId"],
                "kind": "event.starting",
                "title": f"{reminders_svc.starts_day_word(r['startsAt'], r['timezone'])}: {r['title']}",
                "body": f"{r['playerName']} · {time_lib.format_date_time(r['startsAt'], r['timezone'])}{f' at {r["location"]}' if r['location'] else ''}.",
                "link": links_svc.registration_path(r["id"]),
                "dedupeKey": f"event.starting:{r['id']}",
            },
        )
    return len(rows)
