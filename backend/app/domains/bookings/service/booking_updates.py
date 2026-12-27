from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal
from zoneinfo import ZoneInfo

from app.core.db import Db, maybe_one
from app.domains.bookings.repo import booking_updates as repo
from app.domains.bookings.service.booking_updates_waitlist import _parties, _update, several_item
from app.domains.chat.service import group_events as events_svc
from app.domains.chat.service import system as system_svc
from app.domains.chat.service.invite_lines import plain_title
from app.shared import format, time
from app.shared.events_format import short_time
from app.shared.names import first_name
from app.shared.wording import CANCEL_REASON_LABELS, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import BookingLite
    from app.domains.chat.types import PostUpdateInput, PostUpdateResult
    from app.shared.types import SentMethod

SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
FULL_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _short_day(at: datetime, timezone: str) -> str:
    return SHORT_DAYS[at.astimezone(ZoneInfo(timezone)).weekday()]


def _full_weekday(at: datetime, timezone: str) -> str:
    return FULL_DAYS[at.astimezone(ZoneInfo(timezone)).weekday()]


KIND_NOUN: dict[str, str] = {"private": "private lesson", "hitting": "paid hitting"}


def _lesson_item(kind: str | None, title: str, kid: str, is_junior: bool) -> str:
    if kind == "private":
        return f"{kid}’s private lesson" if is_junior else "a private lesson"
    if kind == "hitting":
        return f"{kid}’s paid hitting" if is_junior else "paid hitting"
    if is_junior:
        return f"{kid}’s spot in {title}"
    return f"a spot in {title}"


def _owe_item(kind: str | None, title: str, starts_at: datetime, timezone: str) -> str:
    if kind == "private":
        return f"{_short_day(starts_at, timezone)}’s private lesson"
    if kind == "hitting":
        return "paid hitting"
    return title


def _when(starts_at: datetime, timezone: str) -> str:
    at = starts_at if isinstance(starts_at, datetime) else datetime.fromisoformat(str(starts_at))
    return f"{events_svc.dated(at, timezone)} at {events_svc.clock(at, timezone)}"


async def _dated_item(t: Db, session_id: str | None, base: str, starts_at: datetime | str, timezone: str) -> str:
    at = starts_at if isinstance(starts_at, datetime) else datetime.fromisoformat(str(starts_at))
    day = time.format_date_time(at, timezone, {"weekday": None, "hour": None, "minute": None})
    item = f"{base}, {_short_day(at, timezone)}, {day}"
    if session_id:
        [same_date] = await t.query(repo.SIBLING_SESSION_COUNT_SQL, [session_id])
        if same_date["n"] > 1:
            item += f" at {short_time(at, timezone)}"
    return item


async def post_booking_confirmed_update(t: Db, booking: BookingLite, session: Mapping[str, Any], actor: Literal["coach", "family"]) -> PostUpdateResult:
    info = await _parties(t, booking)
    params: dict[str, str] = {
        "family": info["familyName"],
        "item": _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]),
        "coach": first_name(session.get("providerName", "")),
        "when": _when(session["startsAt"], session.get("timezone", "")),
    }
    if session.get("kind") == "group":
        params["title"] = plain_title(session.get("title", ""))
        if info["isJunior"]:
            params["spotKid"] = "1"
    payload: PostUpdateInput = {
        "kind": "booking_confirmed",
        "eventKey": f"booking_confirmed:{booking.get('id')}:confirmed",
        "actor": actor,
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": booking["id"]},
    }
    return await _update(t, payload)


def _invite_item(session: Mapping[str, Any], title: str, is_junior: bool) -> str:
    named = is_junior and session.get("kind") != "private" and session.get("kind") != "hitting"
    if named:
        return title
    base = _lesson_item(session.get("kind"), title, "", False)
    day = _short_day(session["startsAt"], session.get("timezone", ""))
    at = events_svc.clock(session["startsAt"], session.get("timezone", ""))
    return f"{base} {day} at {at}"


async def post_invite_update(t: Db, booking: BookingLite, session: Mapping[str, Any]) -> bool:
    info = await _parties(t, booking)
    item = _invite_item(session, session.get("title", ""), info["isJunior"])
    payload: PostUpdateInput = {
        "kind": "invite",
        "eventKey": f"invite:{booking.get('id')}:invited",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["kid"] if info["isJunior"] else info["familyName"],
            "item": item,
            "coach": first_name(session.get("providerName", "")),
            "who": info["kid"] if info["isJunior"] else "you",
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_weekly_payment_sent(
    t: Db, booking: BookingLite, session: Mapping[str, Any], event_key: str, amount_cents: int, method: SentMethod, dates_text: str
) -> bool:
    info = await _parties(t, booking)
    title = session.get("title", "")
    item = f"{several_item(session.get('kind'), title, info['kid'], info['isJunior'])}, {dates_text}"
    payload: PostUpdateInput = {
        "kind": "payment_sent",
        "eventKey": event_key,
        "actor": "family",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": item,
            "amount": format.format_money(amount_cents),
            "method": PAY_METHOD_LABELS[method],
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def _cancel_detail(t: Db, booking_id: str) -> str | None:
    row: Any = await maybe_one(t, repo.CANCEL_DETAIL, [booking_id])
    if not row:
        return None
    key, note = row["key"] or row["skey"], (row["note"] or row["snote"] or "").strip()
    label = CANCEL_REASON_LABELS.get(key or "")
    if not label:
        return None
    return f"{label} · {note}" if note else label


async def post_booking_cancelled_update(t: Db, booking: BookingLite, session: Mapping[str, Any]) -> bool:
    info = await _parties(t, booking)
    item = _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"])
    one_on_one = session.get("kind") in ("private", "hitting")
    mine = (item if info["isJunior"] else f"your {KIND_NOUN.get(session.get('kind', ''), 'lesson')}") if one_on_one else item
    params = {
        "item": item,
        "coach": first_name(session.get("providerName", "")),
        "when": _when(session["startsAt"], session.get("timezone", "")),
        "mine": mine,
    }
    detail = await _cancel_detail(t, booking["id"])
    if detail:
        params["detail"] = detail
    payload: PostUpdateInput = {
        "kind": "booking_cancelled",
        "eventKey": f"booking_cancelled:{booking.get('id')}:cancelled",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": params,
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_booking_moved_update(t: Db, booking: BookingLite, session: Mapping[str, Any], from_: datetime) -> bool:
    info = await _parties(t, booking)
    words = events_svc.moved_wording(
        from_ if isinstance(from_, datetime) else datetime.fromisoformat(str(from_)), session["startsAt"], session.get("timezone", "")
    )
    one_on_one = session.get("kind") in ("private", "hitting")
    new_start = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    date = f" {events_svc.dated(new_start, session.get('timezone', ''))}" if one_on_one else ""
    if one_on_one:
        noun = "session" if session.get("kind") == "hitting" else "lesson"
        mine = f"{info['kid']}’s {noun}" if info["isJunior"] else f"your {noun}"
    elif info["isJunior"]:
        mine = f"{info['kid']}’s {_full_weekday(new_start, session.get('timezone', ''))} group"
    else:
        mine = f"your {_full_weekday(new_start, session.get('timezone', ''))} group"
    payload: PostUpdateInput = {
        "kind": "booking_moved",
        "eventKey": f"booking_moved:{booking.get('id')}:to{int(new_start.timestamp() * 1000)}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "item": _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]),
            "coach": first_name(session.get("providerName", "")),
            "from": words["from"],
            "to": events_svc.clock(new_start, session.get("timezone", "")),
            "date": date,
            "day": events_svc.dated(session["startsAt"] if isinstance(session["startsAt"], datetime) else new_start, session.get("timezone", "")),
            "mine": mine,
            "headline": "Hitting moved"
            if session.get("kind") == "hitting"
            else f"{_short_day(from_ if isinstance(from_, datetime) else new_start, session.get('timezone', ''))} lesson moved",
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_confirm_update_or_system(t: Db, bookings: list[BookingLite], session: Mapping[str, Any], actor: Literal["family", "coach"]) -> None:
    missing: list[str] = []
    for b in bookings:
        r = await post_booking_confirmed_update(t, b, session, actor)
        if not r.get("posted") and r.get("skipped") == "no_thread":
            missing.append(b.get("id", ""))
    if missing:
        await system_svc.post_system_message(t, {"kind": "booked", "bookingIds": missing})


async def post_confirm_update_or_system_for_ids(t: Db, booking_ids: list[str], actor: Literal["family", "coach"]) -> None:
    if not booking_ids:
        return
    rows = await t.query(repo.CONFIRM_ROWS, [booking_ids])
    missing: list[str] = []
    for r in rows:
        session = {
            "providerId": r.get("sProvider"),
            "providerName": r.get("sProviderName"),
            "kind": r.get("sKind"),
            "title": r.get("sTitle"),
            "startsAt": r.get("sStartsAt"),
            "timezone": r.get("sTimezone"),
        }
        posted = await post_booking_confirmed_update(t, r, session, actor)
        if not posted.get("posted") and posted.get("skipped") == "no_thread":
            missing.append(r.get("id", ""))
    for bid in booking_ids:
        if not any(r.get("id") == bid for r in rows):
            missing.append(bid)
    if missing:
        await system_svc.post_system_message(t, {"kind": "booked", "bookingIds": missing})


async def post_payment_received_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, receipt_id: str) -> bool:
    info = await _parties(t, booking)
    base = _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]) if info["isJunior"] else session.get("title", "")
    payload: PostUpdateInput = {
        "kind": "payment_received",
        "eventKey": f"payment_received:{booking['id']}:{receipt_id}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": await _dated_item(t, session.get("id"), base, session["startsAt"], session.get("timezone", "")),
            "amount": format.format_money(amount_cents),
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_refund_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, key_suffix: str) -> bool:
    info = await _parties(t, booking)
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    item = (
        _owe_item(session.get("kind"), session.get("title", ""), starts, session.get("timezone", ""))
        if session.get("kind") == "hitting"
        else f"{time.format_date_time(session['startsAt'], session.get('timezone', ''), {'weekday': None, 'hour': None, 'minute': None})}’s lesson"
    )
    payload: PostUpdateInput = {
        "kind": "refund",
        "eventKey": f"refund:{booking.get('id')}:{key_suffix}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": item,
            "amount": format.format_money(amount_cents),
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_payment_remind_update(
    t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, key_suffix: str, family_name: str, dates_text: str | None = None
) -> bool:
    info = await _parties(t, booking)
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    owe = _owe_item(session.get("kind"), session.get("title", ""), starts, session.get("timezone", ""))
    payload: PostUpdateInput = {
        "kind": "payment_remind",
        "eventKey": f"payment_remind:{booking.get('id')}:{key_suffix}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": first_name(family_name),
            "item": f"{several_item(session.get('kind'), session.get('title', ''), '', False)}, {dates_text}"
            if dates_text
            else (owe if session.get("kind") == "private" else await _dated_item(t, session.get("id"), owe, starts, session.get("timezone", ""))),
            "coach": first_name(session.get("providerName", "")),
            "amount": format.format_money(amount_cents),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_invite_reminder_update(
    t: Db, booking: BookingLite, session: Mapping[str, Any], answer_by: datetime | str, key_suffix: str, family_name: str
) -> bool:
    info = await _parties(t, booking)
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    due = answer_by if isinstance(answer_by, datetime) else datetime.fromisoformat(str(answer_by))
    zone = session.get("timezone", "")
    payload: PostUpdateInput = {
        "kind": "invite_reminder",
        "eventKey": f"invite_reminder:{booking.get('id')}:{key_suffix}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "coach": first_name(session.get("providerName", "")),
            "family": first_name(family_name),
            "item": session.get("title", ""),
            "day": time.format_date_time(starts, zone),
            "answerBy": time.format_date_time(due, zone),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_dispute_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, key_suffix: str, family_name: str) -> bool:
    info = await _parties(t, booking)
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    payload: PostUpdateInput = {
        "kind": "dispute",
        "eventKey": f"dispute:{booking.get('id')}:{key_suffix}",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": first_name(family_name),
            "item": _owe_item(session.get("kind"), session.get("title", ""), starts, session.get("timezone", "")),
            "coach": first_name(session.get("providerName", "")),
            "amount": format.format_money(amount_cents),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_payment_sent_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, method: SentMethod, stamp_ms: int) -> bool:
    info = await _parties(t, booking)
    payload: PostUpdateInput = {
        "kind": "payment_sent",
        "eventKey": f"payment_sent:{booking['id']}:{stamp_ms}",
        "actor": "family",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": await _dated_item(
                t,
                session.get("id"),
                _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]),
                session["startsAt"],
                session.get("timezone", ""),
            ),
            "amount": format.format_money(amount_cents),
            "method": PAY_METHOD_LABELS[method],
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0
