from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, dry_run, tx
from app.core.errors import fail
from app.core.text import fill, trim
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.service.events import require_event_row
from app.domains.events.service.registration_records import refuse_selected_day_cancellation
from app.domains.events.service.withdrawals import cancel_event_day
from app.domains.schedule.repo import day_cancel as repo
from app.domains.settlement.service.settlement import run_effects
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import DAY_CANCEL_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.schedule.types import DayCancel, DayCancelDone, DayCancelPreview
    from app.domains.settlement.types import Effects


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _preview_text(told: int, card: int, card_kind: str, direct: list[dict[str, Any]]) -> str:
    methods = list(dict.fromkeys(PAY_METHOD_LABELS[d["method"]] if d["method"] in PAY_METHOD_LABELS else d["method"] for d in direct))
    key = "cardFull" if card_kind == "full" else "cardDay" if card_kind == "day" else "cardMixed"
    return " ".join(
        [
            x
            for x in [
                fill(DAY_CANCEL_COPY["told"], count=_count(told, "family", "families")) if told else DAY_CANCEL_COPY["noOneTold"],
                fill(DAY_CANCEL_COPY[key], count=_count(card, "family", "families"), get="gets" if card == 1 else "get") if card else None,
                fill(
                    DAY_CANCEL_COPY["direct"],
                    count=_count(len({d["payer"] for d in direct}), "family", "families"),
                    methods=fmt.name_list(methods),
                )
                if direct
                else None,
            ]
            if x
        ]
    )


def day_cancel_done_text(d: Mapping[str, Any]) -> str:
    what = " and ".join(
        [
            x
            for x in [
                _count(d["lessons"], "lesson", "lessons") if d["lessons"] else None,
                _count(d["campDays"], "camp day", "camp days") if d["campDays"] else None,
            ]
            if x
        ]
    )
    return trim(
        fill(
            DAY_CANCEL_COPY["done"],
            what=what,
            told=fill(
                DAY_CANCEL_COPY["toldDone"],
                count=_count(d["told"], "family", "families"),
                was="was" if d["told"] == 1 else "were",
            )
            if d["told"]
            else "",
        )
    )


async def preview_day_cancel(provider_id: str, user_id: str, date: str) -> DayCancelPreview:
    preview = await dry_run(lambda t: cancel_day(t, provider_id, user_id, date, None))
    return {
        "dayText": preview["dayText"],
        "lessons": preview["lessons"],
        "campDays": preview["campDays"],
        "told": preview["told"],
        "names": preview["names"],
        "items": preview["items"],
        "cardRefunds": preview["cardRefunds"],
        "directRefunds": preview["directRefunds"],
        "text": preview["text"],
    }


async def cancel_provider_day(db: Db, provider_id: str, user_id: str, date: str, reason: str | None) -> DayCancelDone:
    async with tx() as t:
        done = await cancel_day(t, provider_id, user_id, date, reason)
    await run_effects(db, done["effects"])
    return {"lessons": done["lessons"], "campDays": done["campDays"], "notified": done["told"], "message": day_cancel_done_text(done)}


async def cancel_day(t: Db, provider_id: str, user_id: str, date: str, reason: str | None) -> DayCancel:
    time_zone = await provider_time_zone(t, provider_id)
    start = ttime.zoned_to_utc(date, "00:00", time_zone)
    end = ttime.zoned_to_utc(ttime.add_days(date, 1), "00:00", time_zone)
    await t.query(repo.ADVISORY_LOCK, [provider_id])
    now = clock.business_now()
    sessions = await t.query(repo.DAY_SESSIONS_SQL, [provider_id, start, end, now])
    days = await t.query(repo.DAY_EVENT_DAYS_SQL, [user_id, start, end, now])
    if not sessions and not days:
        raise fail.bad_request(DAY_CANCEL_COPY["nothing"], {"reason": "nothing_to_cancel"})
    session_ids = [s["id"] for s in sessions]
    day_ids = [d["id"] for d in days]
    await refuse_selected_day_cancellation(t, day_ids)
    people = await t.query(repo.people_sql(reg_days_sql("r", "o")), [session_ids, day_ids, list(OPEN_STATUSES), now])

    def _item(kind: str, title: str, at: Any, who: list[dict[str, Any]]) -> dict[str, Any]:
        time_text = ttime.format_time(at, time_zone).replace(" ", " ")
        names_text = ", ".join(dict.fromkeys(first_name(p["name"]) for p in who)) if who else DAY_CANCEL_COPY["noOne"]
        return {"kind": kind, "title": title, "timeText": time_text, "namesText": names_text, "text": f"{title} {time_text} · {names_text}"}

    items = sorted(
        [{"at": x["startsAt"], "item": _item("lesson", x["title"], x["startsAt"], [p for p in people if p["sessionId"] == x["id"]])} for x in sessions]
        + [
            {"at": d["startsAt"], "item": _item("camp_day", d["title"], d["startsAt"], [p for p in people if p["dayIds"] and d["id"] in p["dayIds"]])}
            for d in days
        ],
        key=lambda x: x["at"],
    )
    effects: Effects = no_effects()
    for id in session_ids:
        add_effects(
            effects, (await cancel_session(t, provider_id, id, reason if reason is not None else DAY_CANCEL_COPY["defaultReason"], announce=True))["effects"]
        )
    for d in days:
        add_effects(effects, (await cancel_event_day(t, await require_event_row(t, d["eventId"], for_update=True), d["id"], reason))["effects"])
    booking_ids = [p["bookingId"] for p in people if p["bookingId"]]
    registration_ids = [p["registrationId"] for p in people if p["registrationId"]]
    card = await t.query(repo.CARD_REFUNDS_SQL, [effects["refunds"]])
    direct = await t.query(repo.DIRECT_REFUNDS_SQL, [provider_id, booking_ids, registration_ids])
    told = len({p["payer"] for p in people})
    card_people = len({c["payer"] for c in card})
    card_kind = "full" if all(not c["camp"] for c in card) else "day" if all(c["camp"] for c in card) else "mixed"
    return {
        "dayText": ttime.format_date_time(ttime.zoned_to_utc(date, "12:00", time_zone), time_zone, {"hour": None, "minute": None}),
        "lessons": len(sessions),
        "campDays": len(days),
        "told": told,
        "names": list(dict.fromkeys(p["name"] for p in people)),
        "items": [x["item"] for x in items],
        "cardRefunds": {"count": card_people, "totalText": fmt.format_money(sum(c["cents"] for c in card))},
        "directRefunds": [{"name": d["name"], "method": d["method"], "amountText": fmt.format_money(d["cents"])} for d in direct],
        "text": _preview_text(told, card_people, card_kind, direct),
        "effects": effects,
    }
