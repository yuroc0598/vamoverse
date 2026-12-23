from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal
from zoneinfo import ZoneInfo

from app.core.db import Db
from app.domains.bookings.repo import booking_updates as repo
from app.domains.chat.service import group_events as events_svc
from app.domains.chat.service import system as system_svc
from app.domains.chat.service import updates as updates_svc
from app.shared import format, time
from app.shared.names import first_name
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import BookingLite, PartiesInfo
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
    return title


def _owe_item(kind: str | None, title: str, starts_at: datetime, timezone: str) -> str:
    if kind == "private":
        return f"{_short_day(starts_at, timezone)}’s private lesson"
    if kind == "hitting":
        return "paid hitting"
    return title


def _when(starts_at: datetime, timezone: str) -> str:
    at = starts_at if isinstance(starts_at, datetime) else datetime.fromisoformat(str(starts_at))
    return f"{events_svc.dated(at, timezone)} at {events_svc.clock(at, timezone)}"


async def _parties(t: Db, booking: BookingLite) -> PartiesInfo:
    rows = await t.query(repo.PARTIES_PLAYER, [booking.get("playerId")]) if booking.get("playerId") else []
    p = rows[0] if rows else None
    family_user_id = (p or {}).get("guardian") or (p or {}).get("user") or booking.get("bookedByUserId")
    users = await t.query(repo.PARTIES_USER, [family_user_id])
    u = users[0] if users else None
    player_name = booking.get("playerName", "")
    return {
        "familyUserId": family_user_id,
        "familyName": first_name((u or {}).get("name") or player_name),
        "kid": first_name(player_name),
        "isJunior": bool((p or {}).get("guardian")),
    }


async def _update(t: Db, payload: PostUpdateInput) -> PostUpdateResult:
    return await updates_svc.post_update(t, payload)


async def post_booking_confirmed_update(t: Db, booking: BookingLite, session: Mapping[str, Any], actor: Literal["coach", "family"]) -> PostUpdateResult:
    info = await _parties(t, booking)
    payload: PostUpdateInput = {
        "kind": "booking_confirmed",
        "eventKey": f"booking_confirmed:{booking.get('id')}:confirmed",
        "actor": actor,
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]),
            "coach": first_name(session.get("providerName", "")),
            "when": _when(session["startsAt"], session.get("timezone", "")),
        },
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


async def post_invite_cancelled_update(t: Db, booking: BookingLite, session: Mapping[str, Any]) -> bool:
    info = await _parties(t, booking)
    item = _invite_item(session, session.get("title", ""), False)
    payload: PostUpdateInput = {
        "kind": "invite",
        "eventKey": f"invite:{booking.get('id')}:cancelled",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": item,
            "coach": first_name(session.get("providerName", "")),
            "state": "cancelled",
            "who": "you",
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_booking_cancelled_update(t: Db, booking: BookingLite, session: Mapping[str, Any]) -> bool:
    info = await _parties(t, booking)
    item = _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"])
    one_on_one = session.get("kind") in ("private", "hitting")
    mine = (item if info["isJunior"] else f"your {KIND_NOUN.get(session.get('kind', ''), 'lesson')}") if one_on_one else item
    payload: PostUpdateInput = {
        "kind": "booking_cancelled",
        "eventKey": f"booking_cancelled:{booking.get('id')}:cancelled",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "item": item,
            "coach": first_name(session.get("providerName", "")),
            "when": _when(session["startsAt"], session.get("timezone", "")),
            "mine": mine,
        },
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
        mine = f"{info['kid']}’s lesson" if info["isJunior"] else "your lesson"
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


async def post_payment_received_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int) -> bool:
    info = await _parties(t, booking)
    payload: PostUpdateInput = {
        "kind": "payment_received",
        "eventKey": f"payment_received:{booking.get('id')}:received",
        "actor": "coach",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": session.get("title", ""),
            "amount": format.format_money(amount_cents),
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_refund_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, key_suffix: str) -> bool:
    info = await _parties(t, booking)
    item = f"{time.format_date_time(session['startsAt'], session.get('timezone', ''), {'weekday': None, 'hour': None, 'minute': None})}’s lesson"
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


async def post_waitlist_update(t: Db, booking: BookingLite, session: Mapping[str, Any], position: int) -> bool:
    info = await _parties(t, booking)
    payload: PostUpdateInput = {
        "kind": "waitlist",
        "eventKey": f"waitlist:{booking.get('id')}:spot",
        "actor": "system",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {"family": info["familyName"], "position": str(position), "item": session.get("title", "")},
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0


async def post_payment_remind_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, key_suffix: str, family_name: str) -> bool:
    info = await _parties(t, booking)
    starts = session["startsAt"] if isinstance(session["startsAt"], datetime) else datetime.fromisoformat(str(session["startsAt"]))
    payload: PostUpdateInput = {
        "kind": "payment_remind",
        "eventKey": f"payment_remind:{booking.get('id')}:{key_suffix}",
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


async def post_payment_sent_update(t: Db, booking: BookingLite, session: Mapping[str, Any], amount_cents: int, method: SentMethod) -> bool:
    info = await _parties(t, booking)
    payload: PostUpdateInput = {
        "kind": "payment_sent",
        "eventKey": f"payment_sent:{booking.get('id')}:sent",
        "actor": "family",
        "target": {"direct": {"providerId": session["providerId"], "familyUserId": info["familyUserId"]}},
        "params": {
            "family": info["familyName"],
            "item": _lesson_item(session.get("kind"), session.get("title", ""), info["kid"], info["isJunior"]),
            "amount": format.format_money(amount_cents),
            "method": PAY_METHOD_LABELS[method],
            "coach": first_name(session.get("providerName", "")),
        },
        "subject": {"type": "booking", "id": booking["id"]},
    }
    r = await _update(t, payload)
    return len(r.get("posted", [])) > 0
