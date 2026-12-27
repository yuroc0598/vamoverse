from __future__ import annotations

import asyncio
from typing import Any

from app.core import clock
from app.core.db import Db
from app.core.errors import AppError
from app.domains.bookings.repo import invite_facts as repo
from app.domains.bookings.service.records import as_dt, assert_not_started, invite_expiry
from app.domains.events.repo import events as events_repo
from app.domains.events.repo import views as views_repo
from app.domains.events.service.eligibility import eligibility_for
from app.domains.events.service.events import event_spans
from app.domains.events.service.views import limits_for, option_views, signup_state
from app.domains.schedule.repo import sessions as sessions_repo
from app.shared.time import format_date_time

BOOKING_ACCEPTED = {"held", "confirmed", "waitlisted", "offered", "attended", "no_show"}

REG_ACCEPTED = {"held", "confirmed", "waitlisted", "offered"}

SESSION_KIND = {"private": "lesson", "semi_private": "group", "group": "group", "hitting": "hitting"}


def _place(name: str | None, note: str | None) -> str | None:
    return " · ".join([x for x in [name, note] if x]) or None


def _started(value: Any) -> bool:
    return clock.ms(as_dt(value)) <= clock.ms(clock.business_now())


def _booking_state(status: str, session: Any) -> str:
    if status == "invited":
        if session["status"] != "scheduled":
            return "cancelled"
        try:
            assert_not_started(session)
        except AppError:
            return "expired"
        return "waiting"
    if status in BOOKING_ACCEPTED:
        return "accepted"
    if status == "declined":
        return "declined"
    if status == "expired":
        return "expired"
    return "cancelled"


def _booking_card(reader: str, row: Any, session: Any, blocked: bool) -> Any:
    coach_side = reader == session["providerUserId"]
    family = reader == row["bookedBy"] or reader == row["playerUserId"] or reader == row["playerGuardianId"]
    if not coach_side and not family:
        return None
    state = _booking_state(row["status"], session)
    live = row["status"] == "invited" and session["status"] == "scheduled" and not _started(session["startsAt"]) and not blocked
    if coach_side and not family:
        allowed = ["cancel"] if live else []
    elif live and session["offeringStatus"] == "active":
        allowed = ["accept", "decline"]
    elif live:
        allowed = ["decline"]
    else:
        allowed = []
    other = row["bookedBy"] if coach_side and not family else session["providerUserId"]
    if state == "waiting" and blocked and reader != other:
        return {
            "inviteId": row["id"],
            "kind": SESSION_KIND[session["kind"]],
            "title": session["title"],
            "startsAt": session["startsAt"],
            "endsAt": session["endsAt"],
            "timezone": session["timezone"],
            "place": _place(session["locationName"], session["locationNote"]),
            "priceCents": row["priceCents"],
            "invitedBy": session["providerName"],
            "forPlayer": None if row["playerUserId"] == reader else {"playerId": row["playerId"], "name": row["playerName"]},
            "answerBy": None,
            "state": "blocked",
            "allowed": [],
            "bookingId": row["id"],
            "registrationId": None,
            "endReason": "unavailable" if row.get("endReason") == "block" else row.get("endReason"),
        }
    return {
        "inviteId": row["id"],
        "kind": SESSION_KIND[session["kind"]],
        "title": session["title"],
        "startsAt": session["startsAt"],
        "endsAt": session["endsAt"],
        "timezone": session["timezone"],
        "place": _place(session["locationName"], session["locationNote"]),
        "priceCents": row["priceCents"],
        "invitedBy": session["providerName"],
        "forPlayer": None if row["playerUserId"] == reader else {"playerId": row["playerId"], "name": row["playerName"]},
        "answerBy": (row["offerExpiresAt"] or invite_expiry(session)) if state == "waiting" else None,
        "state": state,
        "allowed": allowed,
        "bookingId": row["id"],
        "registrationId": None,
        "endReason": "unavailable" if row.get("endReason") == "block" else row.get("endReason"),
    }


def _player_of(row: Any) -> Any:
    return {
        "id": row["playerId"],
        "guardianUserId": row["playerGuardianId"],
        "displayName": row["playerDisplayName"] or row["playerName"],
        "gender": row["gender"],
        "birthDate": row["birthDate"],
        "birthYear": row["birthYear"],
        "utrSingles": float(row["utrSingles"]) if row["utrSingles"] is not None else None,
        "utrDoubles": float(row["utrDoubles"]) if row["utrDoubles"] is not None else None,
        "ntrp": float(row["ntrp"]) if row["ntrp"] is not None else None,
        "wtn": float(row["wtn"]) if row["wtn"] is not None else None,
        "utrProfileId": row["utrProfileId"],
        "tier": row["tier"],
    }


def _reg_card(reader: str, row: Any, event: Any, option: Any, days: list[Any], span: Any, consented: bool, blocked: bool) -> Any:
    coach_side = reader == row["providerUserId"]
    family = reader == row["bookedBy"] or reader == row["playerUserId"] or reader == row["playerGuardianId"]
    if not coach_side and not family:
        return None
    covered = row["regDayIds"] or option["dayIds"]
    remaining = [d for d in days if d["id"] in covered and d["status"] == "scheduled"]
    first = span["firstStartsAt"] if span else None
    over = event["status"] == "cancelled" or not remaining
    started = first is not None and _started(first) and not row["letInLate"]
    if event["status"] == "cancelled" or row.get("endReason") == "event_cancelled":
        state = "event_cancelled"
    elif row["status"] == "invited":
        state = "cancelled" if over else ("expired" if started else "waiting")
    elif row["status"] in REG_ACCEPTED:
        state = "accepted"
    elif row["status"] == "declined":
        state = "declined"
    elif row["status"] == "expired":
        state = "expired"
    else:
        state = "cancelled"
    live = row["status"] == "invited" and not over and not started and not blocked
    timed = event.get("kind") == "camp" or row["waited"]
    offer_open = live and timed and row.get("offerExpiresAt") is not None and clock.ms(row["offerExpiresAt"]) > clock.ms(clock.business_now())
    open_now = (signup_state(event, first)["open"] or offer_open) if live else False
    can_sign = False
    if open_now and row["playerRowId"] is not None:
        player = _player_of(row)
        junior_ok = player["guardianUserId"] is None or consented
        age_date = f"{span['startDate'][:4]}-12-31" if event["kind"] == "match" and span else (span["startDate"] if span else None)
        found = eligibility_for(
            limits_for(event, option),
            player,
            options={
                "age_on_date": age_date,
                "seats_left": option["seatsLeft"] + 1,
                "is_open": True,
                "already_registered": False,
                "what": "division" if event["kind"] == "match" else "camp",
            },
        )
        can_sign = junior_ok and found["eligible"]
    if coach_side and not family:
        allowed = ["cancel"] if live and reader == event["creatorUserId"] else []
        other = row["bookedBy"]
    else:
        allowed = ["sign_up", "decline"] if can_sign else (["decline"] if live else [])
        other = row["providerUserId"]
    pool = remaining or [d for d in days if d["id"] in covered] or ([{"startsAt": first, "endsAt": span["lastEndsAt"]}] if span else [])
    if not pool:
        return None
    card = {
        "inviteId": row["id"],
        "kind": "camp" if event["kind"] == "camp" else "tournament",
        "title": event["title"],
        "startsAt": min(d["startsAt"] for d in pool),
        "endsAt": max(d["endsAt"] for d in pool),
        "timezone": event["timezone"],
        "place": _place(event["locationName"], event["locationNote"]),
        "priceCents": row["priceCents"],
        "invitedBy": row["providerName"],
        "forPlayer": None if row["playerUserId"] == reader else {"playerId": row["playerId"], "name": row["playerName"]},
        "answerBy": row["offerExpiresAt"] if state == "waiting" else None,
        "state": "blocked" if state == "waiting" and blocked and reader != other else state,
        "allowed": [] if state == "waiting" and blocked and reader != other else allowed,
        "bookingId": None,
        "registrationId": row["id"],
        "endReason": "unavailable" if row.get("endReason") == "block" else row.get("endReason"),
    }
    if state == "waiting" and blocked and reader != other:
        card["answerBy"] = None
    if event["kind"] == "camp":
        card["days"] = [{"date": d["date"], "label": format_date_time(d["startsAt"], event["timezone"], {"hour": None, "minute": None})} for d in remaining]
    return card


async def load_invite_facts(db: Db, reader_user_id: str, refs: list[str]) -> dict[str, dict]:
    if not refs:
        return {}
    bookings, regs = await asyncio.gather(db.query(repo.BOOKINGS_BATCH, [refs]), db.query(repo.REGS_BATCH, [refs]))
    sessions: dict[str, Any] = {}
    events: dict[str, Any] = {}
    options: dict[str, Any] = {}
    days_by_event: dict[str, list[Any]] = {}
    spans: dict[str, Any] = {}
    if bookings:
        rows = await db.query(f"{sessions_repo.SESSION_SELECT} WHERE s.id = ANY($1)", [[b["sessionId"] for b in bookings]])
        sessions = {r["id"]: r for r in rows}
    if regs:
        event_ids = list({r["eventId"] for r in regs})
        event_rows, option_rows, day_rows, span_map = await asyncio.gather(
            db.query(events_repo.EVENTS_BY_IDS, [event_ids]),
            db.query(views_repo.LIST_OPTIONS_MANY_SQL, [event_ids]),
            db.query(repo.DAYS_BATCH, [event_ids]),
            event_spans(db, event_ids),
        )
        events = {r["id"]: r for r in event_rows}
        spans = span_map
        for d in day_rows:
            days_by_event.setdefault(d["eventId"], []).append(d)
        by_event: dict[str, list[Any]] = {}
        for o in option_rows:
            by_event.setdefault(o["eventId"], []).append(o)
        for event_id, event in events.items():
            for view in option_views(event, days_by_event.get(event_id, []), by_event.get(event_id, [])):
                options[view["id"]] = view
    people = {b["bookedBy"] for b in bookings} | {r["bookedBy"] for r in regs}
    people |= {sessions[b["sessionId"]]["providerUserId"] for b in bookings if b["sessionId"] in sessions}
    people |= {r["providerUserId"] for r in regs}
    juniors = [r["playerId"] for r in regs if r["playerGuardianId"] is not None and r["playerId"] is not None]
    blocked_rows, consent_rows = await asyncio.gather(
        db.query(repo.BLOCKED_BATCH, [reader_user_id, sorted(people - {reader_user_id})]) if people - {reader_user_id} else asyncio.sleep(0, result=[]),
        db.query(repo.CONSENT_BATCH, [juniors]) if juniors else asyncio.sleep(0, result=[]),
    )
    blocked_with = {r["blocked"] for r in blocked_rows}
    consented = {r["player_id"] for r in consent_rows}
    out: dict[str, dict] = {}
    for b in bookings:
        session = sessions.get(b["sessionId"])
        if session is None:
            continue
        other = b["bookedBy"] if reader_user_id == session["providerUserId"] else session["providerUserId"]
        card = _booking_card(reader_user_id, b, session, other in blocked_with)
        if card is not None:
            out[b["id"]] = card
    for r in regs:
        event = events.get(r["eventId"])
        option = options.get(r["optionId"])
        if event is None or option is None:
            continue
        family = reader_user_id == r["bookedBy"] or reader_user_id == r["playerUserId"] or reader_user_id == r["playerGuardianId"]
        coach_only = reader_user_id == r["providerUserId"] and not family
        other = r["bookedBy"] if coach_only else r["providerUserId"]
        card = _reg_card(
            reader_user_id, r, event, option, days_by_event.get(r["eventId"], []), spans.get(r["eventId"]), r["playerId"] in consented, other in blocked_with
        )
        if card is not None:
            out[r["id"]] = card
    return out
