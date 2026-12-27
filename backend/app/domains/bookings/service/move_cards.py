from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.move_loader import CardLoader, latest_booking, load_cards, still_booked
from app.domains.bookings.service.move_money import back_for_booking, if_accepts_for, if_moves_for
from app.domains.bookings.service.move_roster import _session_of, frozen_players, hashes_for, roster_players
from app.domains.calendar.service.calendar_text import offering_kind
from app.domains.chat.service.moves import post_change
from app.domains.events.repo import day_move as day_repo
from app.domains.events.repo import events as events_repo

if TYPE_CHECKING:
    from typing import Literal

    from app.domains.bookings.types import (
        MoveAnswerRow,
        MoveCard,
        MoveChangeRow,
        MoveClash,
        MoveCounts,
        MoveDate,
        MoveDateBooking,
        MoveDateRow,
        MoveFamily,
        MoveIfMoves,
        MovePlayer,
        MoveReason,
        MoveReasonKey,
    )
    from app.domains.events.types import RefundBasis, RegistrationRow
    from app.domains.payments.service.orders import MoneyBack
    from app.domains.schedule.types import SessionView

MOVE_REASONS: dict[str, str] = {
    "court_availability": "Court availability",
    "weather": "Weather",
    "sick": "Sick",
    "injury": "Injury",
    "work_school": "Work or school",
    "other": "Other",
    "new_time_doesnt_work": "New time doesn’t work",
    "new_place_doesnt_work": "New place doesn’t work",
}


def reason_label(key: MoveReasonKey | None) -> MoveReason | None:
    if key is None:
        return None
    return {"key": key, "label": MOVE_REASONS[key]}


def version_of(seq: int, roster_hash: str, price_hash: str) -> str:
    return f"{seq}.{roster_hash[:12]}.{price_hash[:12]}"


def parse_version(version: str) -> tuple[int, str, str] | None:
    try:
        seq, roster, price = version.split(".")
        return int(seq), roster, price
    except (ValueError, AttributeError):
        return None


def is_expired(change: MoveChangeRow, now: datetime) -> bool:
    return change["state"] == "open" and clock.ms(change["answerBy"]) <= clock.ms(now)


async def _clashes(t: Db, booked_by: str, session_id: str, starts: datetime | None, ends: datetime | None, loader: CardLoader | None = None) -> list[MoveClash]:
    if starts is None or ends is None:
        return []
    if loader is not None:
        hits = [
            r
            for r in loader.spans.get(booked_by, [])
            if r["sessionId"] != session_id and clock.ms(r["startsAt"]) < clock.ms(ends) and clock.ms(r["endsAt"]) > clock.ms(starts)
        ]
        hits.sort(key=lambda r: clock.ms(r["startsAt"]))
        return [_titled_clash(r) for r in hits[:5]]
    return [_titled_clash(r) for r in await t.query(repo.FAMILY_SPANS, [booked_by, list(OPEN_STATUSES), session_id, starts, ends])]


def _titled_clash(r: dict[str, Any]) -> MoveClash:
    from app.domains.bookings.service.move_clashes import clash_title

    names = [n for n in (r.get("names") or "").split(chr(31)) if n]
    return {"title": clash_title(r["title"], r.get("capacity"), names), "startsAt": r["startsAt"], "endsAt": r["endsAt"]}


async def _back_snapshot(answer: MoveAnswerRow | None, date_id: str) -> MoneyBack | None:
    if answer is None or not answer["backJson"]:
        return None
    saved = json.loads(answer["backJson"])
    if "dates" in saved:
        return saved["dates"].get(date_id)
    return saved


async def store_back_for_date(t: Db, change_id: str, player_id: str, date_id: str, back: MoneyBack) -> None:
    row = await maybe_one(t, repo.ANSWER_ONE, [change_id, player_id])
    saved = json.loads(row["backJson"]) if row is not None and row["backJson"] else {}
    dates = saved.get("dates", {})
    dates[date_id] = back
    total = sum(line["priceCents"] + line["cardFeeCents"] for one in dates.values() for line in one["lines"])
    await t.query(repo.BACK_ONLY, [change_id, player_id, total, json.dumps({"totalCents": total, "dates": dates})])


async def _date_booking(
    t: Db,
    change: MoveChangeRow,
    date: MoveDateRow,
    session: SessionView,
    player: dict[str, Any],
    answers: dict[str, MoveAnswerRow],
    loader: CardLoader | None = None,
) -> MoveDateBooking:
    if loader is not None:
        latest = latest_booking(loader.bookings.get(session["id"], []), player["playerId"])
    else:
        latest = await maybe_one(t, repo.BOOKING_ON_SESSION, [session["id"], player["playerId"]])
    answer = answers.get(player["playerId"])
    if latest is not None and latest["moveOffChangeId"] == change["id"]:
        state = "off"
        back = await _back_snapshot(answer, date["id"])
    elif latest is not None and latest["status"] not in OPEN_STATUSES:
        state = "cancelled"
        back = await _back_snapshot(answer, date["id"])
    else:
        state = "booked"
        back = None
    booking = latest if state == "booked" and latest is not None else player
    if back is None:
        back = await back_for_booking(t, booking, loader)
    new_starts = date["newStartsAt"] or session["startsAt"]
    terms = await if_moves_for(t, booking, session, new_starts, loader)
    accepts = await if_accepts_for(t, booking, session, terms, date["changes"], change["kind"], loader)
    return {
        "bookingId": booking["id"],
        "playerId": player["playerId"],
        "state": state,
        "ifMoves": terms,
        "ifAccepts": accepts,
        "back": back,
        "clashes": await _clashes(t, player["bookedByUserId"], session["id"], date["newStartsAt"], date["newEndsAt"], loader),
    }


async def _day_terms(t: Db, day: dict[str, Any], reg: dict[str, Any], to: datetime | None = None) -> MoveIfMoves:
    from app.domains.events.service.events import require_event_row
    from app.domains.events.service.refunds import refund_first_starts_at, refund_settings_for

    event = await require_event_row(t, day["eventId"])
    first = await refund_first_starts_at(t, event, cast("RegistrationRow", reg), (day["id"], to) if to is not None else None)
    if first is None:
        return {"freeCancelUntil": day["startsAt"], "chargeAt": None, "chargedAtOnce": False}
    full_days, late_pct = refund_settings_for(event, cast("RefundBasis", reg))
    if late_pct >= 100:
        return {"freeCancelUntil": first, "chargeAt": None, "chargedAtOnce": False}
    free_until = first - timedelta(days=full_days)
    return {"freeCancelUntil": free_until, "chargeAt": None, "chargedAtOnce": False}


async def _day_booking(
    t: Db, change: MoveChangeRow, date: MoveDateRow, day: dict[str, Any], player: dict[str, Any], answers: dict[str, MoveAnswerRow]
) -> MoveDateBooking:
    latest = await maybe_one(t, day_repo.REG_BY_PLAYER, [day["eventId"], player["playerId"]])
    answer = answers.get(player["playerId"])
    if latest is not None and latest["moveOffChangeId"] == change["id"]:
        state = "off"
    elif latest is None or day["id"] not in (latest.get("dayIds") or []) or latest["status"] not in ("held", "confirmed", "offered"):
        state = "cancelled"
    else:
        state = "booked"
    back: MoneyBack | None = await _back_snapshot(answer, date["id"])
    if back is None:
        back = {"totalCents": 0, "lines": [{"way": "nothing", "method": None, "priceCents": 0, "cardFeeCents": 0, "lessons": 0}]}
    terms = await _day_terms(t, day, latest or player, date["newStartsAt"] if date["state"] == "open" else None)
    return {
        "registrationId": (latest or player)["id"],
        "playerId": player["playerId"],
        "state": state,
        "ifMoves": terms,
        "ifAccepts": None,
        "back": back,
        "clashes": [],
    }


async def _event_place(t: Db, day: dict[str, Any]) -> str | None:
    if day.get("eventCourtId"):
        row = await maybe_one(t, events_repo.COURT_NAME, [day["eventCourtId"]])
        if row and row.get("name"):
            return row["name"]
    return day.get("eventPlace")


async def _card_date(
    t: Db, change: MoveChangeRow, date: MoveDateRow, players: list[dict[str, Any]], answers: dict[str, MoveAnswerRow], loader: CardLoader | None = None
) -> MoveDate:
    assert date["oldStartsAt"] is not None and date["oldEndsAt"] is not None
    assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
    if date["dayId"] is not None:
        day = await maybe_one(t, day_repo.DAY_WITH_EVENT, [date["dayId"]])
        assert day is not None
        mine = [p for p in players if day["id"] in p.get("dayIds", [])]
        bookings = [await _day_booking(t, change, date, day, player, answers) for player in mine]
        place = date["oldPlace"] or date["newPlace"] or await _event_place(t, day)
        return {
            "dayId": day["id"],
            "title": day["eventTitle"],
            "timezone": day["timezone"],
            "kind": "tournament" if day["eventKind"] == "match" else "camp",
            "changes": date["changes"],
            "old": {"startsAt": date["oldStartsAt"], "endsAt": date["oldEndsAt"], "place": date["oldPlace"] or place},
            "new": {"startsAt": date["newStartsAt"], "endsAt": date["newEndsAt"], "place": date["newPlace"] or place},
            "state": date["state"],
            "bookings": bookings,
        }
    session = await _session_of(t, date["sessionId"] or "", loader)
    mine = [p for p in players if session["id"] in p["sessionIds"]]
    bookings = [await _date_booking(t, change, date, session, player, answers, loader) for player in mine]
    return {
        "sessionId": session["id"],
        "title": session["title"],
        "timezone": session["timezone"],
        "kind": offering_kind(session["kind"]),
        "changes": date["changes"],
        "old": {"startsAt": date["oldStartsAt"], "endsAt": date["oldEndsAt"], "place": date["oldPlace"]},
        "new": {"startsAt": date["newStartsAt"], "endsAt": date["newEndsAt"], "place": date["newPlace"]},
        "state": date["state"],
        "bookings": bookings,
    }


async def _user_name(t: Db, user_id: str | None, loader: CardLoader | None = None) -> str:
    if not user_id:
        return ""
    if loader is not None:
        return loader.names.get(user_id) or ""
    row = await maybe_one(t, repo.USER_NAME, [user_id])
    return (row or {}).get("name") or ""


async def _is_live(t: Db, session_id: str, loader: CardLoader | None) -> bool:
    session = await _session_of(t, session_id, loader)
    return clock.ms(session["startsAt"]) > clock.ms(clock.business_now())


async def _live_dates(t: Db, change: MoveChangeRow, shown: list[MoveDateRow], loader: CardLoader | None = None) -> list[MoveDateRow]:
    if change["state"] != "open" or is_expired(change, clock.business_now()):
        return shown
    live = [d for d in shown if d["state"] not in ("open", "stayed") or d["sessionId"] is None or await _is_live(t, cast("str", d["sessionId"]), loader)]
    return live or shown


async def build_card(t: Db, change: MoveChangeRow, viewer: dict[str, Any], loader: CardLoader | None = None, family_user_id: str | None = None) -> MoveCard:
    dates: list[MoveDateRow] = (
        cast("list[MoveDateRow]", loader.dates.get(change["id"], [])) if loader is not None else await t.query(repo.DATES_OF, [change["id"]])
    )
    answer_rows = loader.answers.get(change["id"], []) if loader is not None else await t.query(repo.ANSWERS_OF, [change["id"]])
    answers = cast("dict[str, MoveAnswerRow]", {a["playerId"]: a for a in answer_rows})
    current = await roster_players(t, dates, loader)
    everyone = await frozen_players(t, change["id"], dates, loader) if change["state"] != "open" else current
    scoped = viewer["kind"] == "coach" and family_user_id is not None
    if viewer["kind"] == "coach" and not scoped:
        players = everyone
        shown_dates = [d for d in dates if d["sessionId"] or d["dayId"] is not None]
    else:
        key = family_user_id if scoped else viewer["userId"]
        mine = {p["playerId"] for p in everyone if p["bookedByUserId"] == key}
        players = [p for p in everyone if p["playerId"] in mine]
        keep = {sid for p in players for sid in p["sessionIds"]} | {did for p in players for did in p.get("dayIds", [])}
        shown_dates = [d for d in dates if d["sessionId"] in keep or (d["dayId"] is not None and d["dayId"] in keep)]
        if not players:
            shown_dates = [d for d in dates if d["sessionId"] or d["dayId"] is not None]
    shown_dates = await _live_dates(t, change, shown_dates, loader)
    roster_hash, price_hash = await hashes_for(t, shown_dates, players, loader)
    now = clock.business_now()
    expired = is_expired(change, now)
    state = "ended" if expired else change["state"]
    end_reason = "expired" if expired else change["endReason"]
    card_dates = [await _card_date(t, change, date, players, answers, loader) for date in shown_dates]
    still = loader.still if loader is not None else await still_booked(t, [change] if viewer["kind"] != "coach" else [])
    card_players = _card_players(viewer, players, answers, expired, change, still.get(change["id"], set()))
    counts = _counts(players if scoped else everyone, answers)
    ended_name = await _user_name(t, change["endedByUserId"], loader) if change["endedByUserId"] else ""
    return {
        "changeId": change["id"],
        "version": version_of(change["seq"], roster_hash, price_hash),
        "kind": change["kind"],
        "askedBy": change["askedBy"],
        "askedByName": await _user_name(t, change["askedByUserId"], loader),
        "state": state,
        "appliedBy": change["appliedBy"],
        "endReason": end_reason,
        "endedBy": {"name": ended_name, "isYou": change["endedByUserId"] == viewer["userId"]} if change["endedByUserId"] else None,
        "replacedBy": change["replacedBy"],
        "reason": reason_label(change["reasonKey"]),
        "note": change["note"],
        "ifDeclined": change["ifDeclined"],
        "answerBy": change["answerBy"],
        "coachAnswer": change["coachAnswer"],
        "dates": card_dates,
        "players": card_players,
        "counts": counts,
        "allowed": _card_allowed(viewer, change, expired, card_players),
    }


def _card_players(
    viewer: dict[str, Any], players: list[dict[str, Any]], answers: dict[str, MoveAnswerRow], expired: bool, change: MoveChangeRow, still: set[str]
) -> list[MovePlayer]:
    out: list[MovePlayer] = []
    for player in players:
        answer = answers.get(player["playerId"])
        state = answer["answer"] if answer else "pending"
        allowed: list[Literal["answer", "ok", "cant_make_it"]] = []
        if viewer["kind"] != "coach" and change["askedBy"] == "coach" and change["state"] == "open" and not expired and state == "pending":
            allowed.append("answer")
        if viewer["kind"] != "coach" and state == "told" and player["playerId"] in still:
            allowed.extend(["ok", "cant_make_it"])
        family: MoveFamily | None = None
        if viewer["kind"] == "coach":
            family = {"userId": player["bookedByUserId"], "name": player.get("bookedByName") or ""}
        out.append({"playerId": player["playerId"], "name": player["playerName"], "family": family, "answer": state, "allowed": allowed})
    return out


def _counts(everyone: list[dict[str, Any]], answers: dict[str, MoveAnswerRow]) -> MoveCounts:
    states = [answers[p["playerId"]]["answer"] if p["playerId"] in answers else "pending" for p in everyone]
    return {
        "accepted": sum(1 for s in states if s == "yes"),
        "declined": sum(1 for s in states if s == "no"),
        "pending": sum(1 for s in states if s == "pending"),
        "total": len(states),
    }


def _card_allowed(
    viewer: dict[str, Any], change: MoveChangeRow, expired: bool, players: list[MovePlayer]
) -> list[Literal["answer", "retract", "change", "move_now"]]:
    if change["state"] != "open" or expired:
        return []
    if viewer["kind"] == "coach":
        if change["askedBy"] != "coach":
            return ["answer"]
        allowed: list[Literal["answer", "retract", "change", "move_now"]] = ["change", "retract"]
        if change["kind"] == "class":
            allowed.insert(0, "move_now")
        return allowed
    return ["answer"] if any("answer" in p["allowed"] for p in players) else []


async def viewer_slice(t: Db, change: MoveChangeRow, viewer: dict[str, Any]) -> tuple[list[MoveDateRow], list[dict[str, Any]]]:
    dates = await t.query(repo.DATES_OF, [change["id"]])
    current = await roster_players(t, dates)
    everyone = await frozen_players(t, change["id"], dates) if change["state"] != "open" else current
    if viewer["kind"] == "coach":
        shown, players = dates, everyone
    else:
        mine = {p["playerId"] for p in everyone if p["bookedByUserId"] == viewer["userId"]}
        players = [p for p in everyone if p["playerId"] in mine]
        keep = {sid for p in players for sid in p["sessionIds"]} | {did for p in players for did in p.get("dayIds", [])}
        shown = [d for d in dates if d["sessionId"] in keep or (d["dayId"] is not None and d["dayId"] in keep)]
    return await _live_dates(t, change, shown), players


async def viewer_hashes(t: Db, change: MoveChangeRow, viewer: dict[str, Any]) -> tuple[str, str]:
    dates, players = await viewer_slice(t, change, viewer)
    return await hashes_for(t, dates, players)


async def post_move_update(t: Db, change_id: str) -> None:
    await post_change(t, change_id)


async def get_move_cards(t: Db, change_ids: list[str], reader_user_id: str, family_user_id: str | None = None) -> dict[str, MoveCard]:
    ids = list(dict.fromkeys(change_ids))
    if not ids:
        return {}
    loader = await load_cards(t, ids)
    provider = await maybe_one(t, repo.PROVIDER_OF_USER, [reader_user_id])
    out: dict[str, MoveCard] = {}
    for change_id in ids:
        row = loader.changes.get(change_id)
        if row is None:
            continue
        change = cast("MoveChangeRow", row)
        kind = "coach" if provider is not None and provider["id"] == change["providerId"] else "family"
        out[change_id] = await build_card(t, change, {"kind": kind, "userId": reader_user_id}, loader, family_user_id)
    return out
