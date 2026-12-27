from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, dry_run, tx
from app.core.errors import AppError, fail
from app.core.text import fill, trim
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.cancel_preview import build_day_preview
from app.domains.bookings.service.cancel_quote import quote_version
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.service.events import require_event_row
from app.domains.events.service.host_access import dry_run_day_outcome
from app.domains.events.service.reasons import resolve_reason
from app.domains.events.service.withdrawals import cancel_event_day
from app.domains.schedule.repo import day_cancel as repo
from app.domains.settlement.service.settlement import run_effects
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import DAY_CANCEL_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.service.cancel_preview import CampDayPreview
    from app.domains.schedule.types import DayCancel, DayCancelDone, DayCancelPreview, DayCancelWhy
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
    if d["told"]:
        return DAY_CANCEL_COPY["allTold"]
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
            told="",
        )
    )


async def _camp_days_for_question(t: Db, provider_id: str, user_id: str, date: str) -> list[CampDayPreview]:
    time_zone = await provider_time_zone(t, provider_id)
    start = ttime.zoned_to_utc(date, "00:00", time_zone)
    end = ttime.zoned_to_utc(ttime.add_days(date, 1), "00:00", time_zone)
    days = await t.query(repo.DAY_EVENT_DAYS_SQL, [user_id, start, end, clock.business_now()])
    out: list[CampDayPreview] = []
    for d in days:
        outcome = await dry_run_day_outcome(d["eventId"], d["id"])
        out.append(
            {
                "session": {"id": d["id"], "title": f"{d['title']} day {d['dayNumber']}", "startsAt": d["startsAt"]},
                "rows": outcome["rows"],
                "waitlisted": outcome["waitlisted"],
                "invitesClosed": outcome["invitesClosed"],
                "invitesStay": outcome["invitesStay"],
            }
        )
    return out


async def _cancel_and_see(t: Db, provider_id: str, user_id: str, date: str, reason: str | None, why: DayCancelWhy) -> tuple[DayCancel, DayCancelPreview]:
    await t.query(repo.ADVISORY_LOCK, [provider_id])
    question = await build_day_preview(t, provider_id, date, await _camp_days_for_question(t, provider_id, user_id, date))
    done = await cancel_day(t, provider_id, user_id, date, reason, why)
    shown = codec.text([question["version"], done["items"], done["names"], done["cardRefunds"], done["directRefunds"]])
    preview: DayCancelPreview = {
        "dayText": done["dayText"],
        "lessons": done["lessons"],
        "campDays": done["campDays"],
        "told": done["told"],
        "names": done["names"],
        "items": done["items"],
        "sessionsText": done["sessionsText"],
        "cardRefunds": done["cardRefunds"],
        "directRefunds": done["directRefunds"],
        "text": done["text"],
        "version": quote_version(question["cardCents"], question["coachCents"], shown, None),
        "question": question,
    }
    return done, preview


async def preview_day_cancel(provider_id: str, user_id: str, date: str) -> DayCancelPreview:
    _, preview = await dry_run(lambda t: _cancel_and_see(t, provider_id, user_id, date, None, {}))
    return preview


async def cancel_provider_day(db: Db, provider_id: str, user_id: str, date: str, reason: str | None, why: DayCancelWhy | None = None) -> DayCancelDone:
    asked = why or {}
    seen = asked.get("version")
    if not seen:
        raise fail.bad_request("Show the preview first, then send its version.", {"reason": "version_missing"})
    async with tx() as t:
        done, preview = await _cancel_and_see(t, provider_id, user_id, date, reason, asked)
        if seen != preview["version"]:
            raise fail.conflict("Something changed. Check the list again.", {"reason": "version_changed", "preview": preview})
        if done["told"] and not asked.get("reasonKey") and not reason:
            raise AppError(
                "invalid_input",
                "Choose a reason first.",
                {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
            )
    await run_effects(db, done["effects"])
    return {"lessons": done["lessons"], "campDays": done["campDays"], "notified": done["told"], "message": day_cancel_done_text(done)}


async def cancel_day(t: Db, provider_id: str, user_id: str, date: str, reason: str | None, why: DayCancelWhy | None = None) -> DayCancel:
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
    people = await t.query(repo.people_sql(reg_days_sql("r", "o")), [session_ids, day_ids, list(OPEN_STATUSES), now])
    booking_ids = [p["bookingId"] for p in people if p["bookingId"]]
    registration_ids = [p["registrationId"] for p in people if p["registrationId"]]
    refunded_before = {r["id"]: r["cents"] for r in await t.query(repo.PAY_REFUNDS_BEFORE_SQL, [booking_ids, registration_ids])}

    def _item(kind: str, title: str, at: Any, who: list[dict[str, Any]]) -> dict[str, Any]:
        time_text = ttime.format_time(at, time_zone).replace(" ", " ")
        names_text = ", ".join(dict.fromkeys(first_name(p["name"]) for p in who)) if who else DAY_CANCEL_COPY["noOne"]
        return {"kind": kind, "title": title, "timeText": time_text, "namesText": names_text, "text": f"{title} {time_text} · {names_text}"}

    items = sorted(
        [{"at": x["startsAt"], "item": _item("lesson", x["title"], x["startsAt"], [p for p in people if p["sessionId"] == x["id"]])} for x in sessions]
        + [
            {
                "at": d["startsAt"],
                "item": _item("camp_day", f"{d['title']} day {d['dayNumber']}", d["startsAt"], [p for p in people if p["dayIds"] and d["id"] in p["dayIds"]]),
            }
            for d in days
        ],
        key=lambda x: x["at"],
    )
    effects: Effects = no_effects()
    reason_key = (why or {}).get("reasonKey")
    note = (why or {}).get("note")
    lesson_reason = reason if reason is not None or reason_key else DAY_CANCEL_COPY["defaultReason"]
    for id in session_ids:
        done = await cancel_session(t, provider_id, id, lesson_reason, announce=True, why={"reasonKey": reason_key, "note": note})
        add_effects(effects, done["effects"])
    for d in days:
        event = await require_event_row(t, d["eventId"], for_update=True)
        add_effects(effects, (await cancel_event_day(t, event, d["id"], resolve_reason(reason_key, note, reason)))["effects"])
    card = [{**c, "cents": c["cents"] - refunded_before.get(c["paymentId"], 0)} for c in await t.query(repo.CARD_REFUNDS_SQL, [effects["refunds"]])]
    card = [c for c in card if c["cents"] > 0]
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
        "sessionsText": fmt.name_list([f"{x['item']['title']} at {x['item']['timeText'].replace(':00 ', ' ')}" for x in items]),
        "cardRefunds": {"count": card_people, "totalText": fmt.format_money(sum(c["cents"] for c in card))},
        "directRefunds": [{"name": d["name"], "method": d["method"], "amountText": fmt.format_money(d["cents"])} for d in direct],
        "text": _preview_text(told, card_people, card_kind, direct),
        "effects": effects,
    }
