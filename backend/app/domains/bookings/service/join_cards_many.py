from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.errors import AppError, fail
from app.domains.bookings.repo import requests as repo
from app.domains.bookings.service import request_versions as versions
from app.domains.bookings.service.eligibility import player_level_text, range_text
from app.domains.bookings.service.records import as_dt
from app.domains.bookings.service.request_versions import mint_join_version
from app.domains.schedule.repo import sessions as session_repo
from app.domains.schedule.service.series_status import with_started
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, JoinCard, JoinCardPlayer, JoinChange, RequestExtra
    from app.domains.schedule.types import SessionView

Viewer = Literal["coach", "family"]


def seen_changes(extra: RequestExtra, session: SessionView) -> list[JoinChange] | None:
    if extra["seenPriceCents"] is None and extra["seenStartsAt"] is None and extra["seenPlace"] is None:
        return None
    out: list[JoinChange] = []
    if extra["seenPriceCents"] is not None and extra["seenPriceCents"] != session["priceCents"]:
        out.append({"field": "price", "old": extra["seenPriceCents"], "new": session["priceCents"]})
    if extra["seenStartsAt"] is not None and versions.iso(extra["seenStartsAt"]) != versions.iso(session["startsAt"]):
        out.append({"field": "time", "old": versions.iso(extra["seenStartsAt"]), "new": versions.iso(session["startsAt"])})
    if (
        extra["seenPlace"] != session["locationName"]
        and (extra["seenPlace"] is not None or session["locationName"] is not None)
        and not (extra["seenPlace"] is None and extra["seenPriceCents"] is None)
    ):
        out.append({"field": "place", "old": extra["seenPlace"], "new": session["locationName"]})
    if extra["seenCancelWindowHours"] is not None and extra["seenCancelWindowHours"] != session["cancelWindowHours"]:
        out.append({"field": "terms", "old": extra["seenCancelWindowHours"], "new": session["cancelWindowHours"]})
    return out or None


def changed_note(changed: list[JoinChange] | None, session: SessionView) -> str | None:
    if not changed:
        return None
    parts: list[str] = []
    for change in changed:
        if change["field"] == "price":
            parts.append(f"It now costs {format_money(change['new'])}, not {format_money(change['old'])}.")
        elif change["field"] == "time":
            new_when = format_date_time(as_dt(change["new"]), session["timezone"])
            old_when = format_date_time(as_dt(change["old"]), session["timezone"])
            parts.append(f"It now starts {new_when}, not {old_when}.")
        elif change["field"] == "place":
            parts.append(f"It is now at {change['new'] or 'no place set'}, not {change['old'] or 'no place set'}.")
        else:
            parts.append("The cancellation terms changed.")
    return " ".join(parts)


def _blocked_closed(blocked_at: Any, updated_at: Any) -> bool:
    if blocked_at is None or updated_at is None:
        return False
    return clock.ms(as_dt(blocked_at)) <= clock.ms(as_dt(updated_at)) + 60_000


def _request_state_of(
    booking: Booking, session: SessionView, end: str | None, blocked_at: Any, updated_at: Any, superseded_by_id: str | None, has_invite: bool
) -> tuple[str, str | None, str | None]:
    superseded_by: str | None = None
    state: str
    end_reason: str | None = None
    if booking["status"] == "requested":
        if session["status"] != "scheduled":
            state, end_reason = "ended", "cancelled"
        elif session["started"]:
            state, end_reason = "ended", "started"
        else:
            state = "open"
    elif (booking["status"] == "confirmed" and end == "accepted") or (booking["status"] == "offered" and end == "accepted"):
        state = "accepted"
    elif booking["status"] == "waitlisted":
        state = "waitlisted"
    elif booking["status"] == "declined":
        state = "declined"
        if end is None and _blocked_closed(blocked_at, updated_at):
            end_reason = "blocked"
    elif booking["status"] == "withdrawn":
        state = "withdrawn"
        end_reason = "taken_back" if end == "taken_back" else ("removed" if end == "removed" else None)
    elif booking["status"] == "expired":
        state = "ended"
        if session["started"]:
            end_reason = "started"
        elif session["status"] != "scheduled":
            end_reason = "cancelled"
        elif end is None and _blocked_closed(blocked_at, updated_at):
            end_reason = "blocked"
        else:
            end_reason = "expired"
    elif booking["status"] == "superseded":
        state = "superseded"
        superseded_by = superseded_by_id
        end_reason = "invite_sent" if end == "invite_sent" or has_invite else "changed"
    elif booking["status"] == "cancelled":
        state = "ended"
        end_reason = "cancelled" if session["status"] != "scheduled" else None
    else:
        raise fail.not_found("Request")
    return state, end_reason, superseded_by


class JoinParts(TypedDict):
    counts: dict[str, int]
    player: Any
    photoUrl: str | None
    payerName: str | None
    askerName: str | None
    askerPhoto: str | None
    position: int | None
    waiting: int
    state: str
    endReason: str | None
    supersededBy: str | None


def assemble_join_card(booking: Booking, session: SessionView, extra: RequestExtra, viewer: Viewer, parts: JoinParts) -> JoinCard:
    counts = parts["counts"]
    player = parts["player"]
    state = parts["state"]
    changed = seen_changes(extra, session)
    note = changed_note(changed, session)
    line = player_level_text(session, player) if player else {"level": None, "note": None}
    verified = extra["seenPriceCents"] is not None
    accept_allowed = state == "open" and changed is None and verified
    if state == "open" and not verified:
        first = first_name(booking["playerName"])
        note = f"Ask {first} to ask again — we didn’t record what they saw." if viewer == "coach" else "Please ask again — we didn’t record what you saw."
    if viewer == "coach":
        allowed = (["accept", "add_to_waitlist", "decline"] if accept_allowed else ["add_to_waitlist", "decline"]) if state == "open" else []
    else:
        if state == "open":
            allowed = ["take_back", "review"] if changed else ["take_back"]
        elif state in ("declined", "withdrawn", "ended", "superseded", "expired"):
            allowed = ["ask_again"] if session["status"] == "scheduled" and not session["started"] else []
        else:
            allowed = []
    person: JoinCardPlayer = {
        "playerId": booking["playerId"],
        "name": booking["playerName"],
        "level": line["level"],
        "levelNote": line["note"],
        "photoUrl": parts["photoUrl"],
    }
    if viewer == "coach":
        person["payerName"] = first_name(parts["payerName"] or "")
        person["payerIsOther"] = player is None or player.get("userId") != booking["bookedByUserId"]
        person["askerName"] = parts["askerName"] or ""
        person["askerPhotoUrl"] = parts["askerPhoto"]
    return {
        "requestId": booking["id"],
        "version": mint_join_version(booking["id"], booking["status"], extra, session, counts["booked"], counts["offeredHeld"]),
        "requestedAt": booking["createdAt"],
        "state": state,  # type: ignore[typeddict-item]
        "endReason": parts["endReason"],  # type: ignore[typeddict-item]
        "supersededBy": parts["supersededBy"],
        "player": person,
        "coachName": session["providerName"],
        "providerId": booking["providerId"],
        "klass": {
            "sessionId": session["id"],
            "title": session["title"],
            "startsAt": session["startsAt"],
            "endsAt": session["endsAt"],
            "place": session["locationName"],
            "priceCents": session["priceCents"],
            "spotsLeft": counts["spotsLeft"],
            "capacity": session["capacity"],
            "booked": counts["booked"],
            "offeredHeld": counts["offeredHeld"],
        },
        "position": parts["position"],
        "waitingCount": parts["waiting"],
        "seen": {
            "startsAt": extra["seenStartsAt"],
            "place": extra["seenPlace"],
            "priceCents": extra["seenPriceCents"],
            "cancelWindowHours": extra["seenCancelWindowHours"],
        },
        "changed": changed,
        "changedNote": note,
        "acceptAllowed": accept_allowed,
        "verified": verified,
        "overLimitWouldMake": counts["booked"] + 1 if counts["booked"] >= session["capacity"] else None,
        "allowed": allowed,
        "levelNeeds": range_text(session),
    }


async def read_join_cards_many(t: Db, booking_ids: list[str], viewer: Viewer) -> dict[str, JoinCard]:
    ids = list(dict.fromkeys(booking_ids))
    if not ids:
        return {}
    rows = await t.query(repo.JOIN_BOOKINGS_MANY, [ids])
    bookings: dict[str, Booking] = {b["id"]: b for b in rows}
    session_ids = sorted({b["sessionId"] for b in bookings.values()})
    sessions: dict[str, SessionView] = (
        {s["id"]: with_started(s) for s in await t.query(f"{session_repo.SESSION_SELECT} WHERE s.id = ANY($1)", [session_ids])} if session_ids else {}
    )
    extras: dict[str, RequestExtra] = {r["id"]: r for r in rows}
    payers: dict[str, str | None] = {r["id"]: r["payerName"] for r in rows}
    asker_photos: dict[str, str | None] = {r["id"]: r["askerPhoto"] for r in rows}
    look = await _preload_join_lookups(t, ids, bookings, sessions, extras)
    out: dict[str, JoinCard] = {}
    for bid in ids:
        booking = bookings.get(bid)
        if booking is None:
            continue
        session = sessions.get(booking["sessionId"])
        if session is None:
            continue
        extra = extras[bid]
        seat = look["counts"].get(session["id"], {"booked": 0, "held": 0, "waiting": 0})
        booked = seat["booked"]
        counts = {"booked": booked, "spotsLeft": max(0, session["capacity"] - booked), "offeredHeld": seat["held"]}
        player = look["players"].get(booking["playerId"]) if booking["playerId"] else None
        position = look["positions"].get(bid) if booking["status"] == "waitlisted" else None
        waiting = seat["waiting"]
        try:
            state, end_reason, sup_id = _request_state_of(
                booking,
                session,
                extra["requestEndReason"],
                look["blocks"].get((booking["providerId"], booking["bookedByUserId"])),
                look["updated"].get(bid),
                look["supBy"].get(bid),
                any(i != bid for i in look["invites"].get((session["id"], booking["playerId"]), [])) if booking["playerId"] else False,
            )
        except AppError as error:
            if error.code != "not_found":
                raise
            continue
        parts: JoinParts = {
            "counts": counts,
            "player": player,
            "photoUrl": look["photos"].get(booking["playerId"]) if booking["playerId"] else None,
            "payerName": payers.get(bid),
            "askerName": payers.get(bid),
            "askerPhoto": asker_photos.get(bid),
            "position": position,
            "waiting": waiting,
            "state": state,
            "endReason": end_reason,
            "supersededBy": sup_id,
        }
        out[bid] = assemble_join_card(booking, session, extra, viewer, parts)
    return out


class _JoinLookups(TypedDict):
    counts: dict[str, dict[str, int]]
    players: dict[str, Any]
    photos: dict[str, str | None]
    positions: dict[str, int]
    blocks: dict[tuple[str, str], Any]
    updated: dict[str, Any]
    supBy: dict[str, str]
    invites: dict[tuple[str, str], list[str]]


async def _preload_join_lookups(
    t: Db, ids: list[str], bookings: dict[str, Booking], sessions: dict[str, SessionView], extras: dict[str, RequestExtra]
) -> _JoinLookups:
    session_ids = sorted({b["sessionId"] for b in bookings.values() if b["sessionId"] in sessions})
    counts_by_session = {r["id"]: r for r in await t.query(repo.SEAT_COUNTS_MANY, [session_ids, clock.business_now()])} if session_ids else {}
    player_ids = sorted({b["playerId"] for b in bookings.values() if b["playerId"]})
    player_rows = await t.query(repo.PLAYERS_WITH_PHOTO_MANY, [player_ids]) if player_ids else []
    players = {p["id"]: p for p in player_rows}
    photos = {p["id"]: p["photoUrl"] for p in player_rows}
    waitlisted = [b for b in bookings.values() if b["status"] == "waitlisted" and b["sessionId"] in sessions]
    positions = (
        {r["id"]: r["pos"] for r in await t.query(repo.WAIT_POS_MANY, [sorted({b["sessionId"] for b in waitlisted}), [b["id"] for b in waitlisted]])}
        if waitlisted
        else {}
    )
    need_block = [b for b in bookings.values() if b["status"] in ("declined", "expired") and b["id"] in extras and extras[b["id"]]["requestEndReason"] is None]
    blocks = (
        {
            (r["provider_id"], r["user_id"]): r["created_at"]
            for r in await t.query(repo.BLOCKS_MANY, [[b["providerId"] for b in need_block], [b["bookedByUserId"] for b in need_block]])
        }
        if need_block
        else {}
    )
    updated = {r["id"]: r["updated_at"] for r in await t.query(repo.UPDATED_MANY, [[b["id"] for b in need_block]])} if need_block else {}
    superseded = [b for b in bookings.values() if b["status"] == "superseded"]
    sup_by: dict[str, str] = {}
    for r in await t.query(repo.SUPERSEDED_MANY, [[b["id"] for b in superseded]]) if superseded else []:
        sup_by.setdefault(r["rid"], r["id"])
    invite_rows = (
        await t.query(
            repo.INVITES_MANY, [sorted({b["sessionId"] for b in superseded if b["playerId"]}), sorted({b["playerId"] for b in superseded if b["playerId"]})]
        )
        if [b for b in superseded if b["playerId"]]
        else []
    )
    invites: dict[tuple[str, str], list[str]] = {}
    for r in invite_rows:
        invites.setdefault((r["session_id"], r["player_id"]), []).append(r["id"])
    return {
        "counts": counts_by_session,
        "players": players,
        "photos": photos,
        "positions": positions,
        "blocks": blocks,
        "updated": updated,
        "supBy": sup_by,
        "invites": invites,
    }
