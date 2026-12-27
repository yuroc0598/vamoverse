from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal, cast

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.accounts.service.players import get_player, junior_for_price, require_managed_player
from app.domains.availability.service.open import provider_terms, terms_for
from app.domains.bookings.repo import lesson_requests as repo
from app.domains.bookings.repo import requests as shared_repo
from app.domains.bookings.service import lesson_availability as availability_svc
from app.domains.bookings.service import request_versions as versions
from app.domains.bookings.service.records import get_booking, notify_booker, notify_provider
from app.domains.chat.service.lessons import post_lesson_request
from app.domains.schedule.service.sessions import require_session
from app.domains.schedule.types import SessionView
from app.domains.students.service.blocks import either_blocked
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import today_in

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import LessonCard, LessonRequestRow, WaitingRow

Viewer = Literal["coach", "family"]


def mint_lesson_version(request_id: str, status: str) -> str:
    return versions.mint({"rid": request_id, "status": status})


async def _names(t: Db, row: LessonRequestRow) -> dict[str, Any]:
    coach = await maybe_one(t, shared_repo.USER_NAME, [(await _provider_user(t, row["coachProviderId"])) or ""])
    asked = await maybe_one(t, shared_repo.USER_NAME, [row["bookedByUserId"]])
    player = await get_player(t, row["playerId"])
    return {
        "coach": coach["name"] if coach else "",
        "askedBy": asked["name"] if asked else "",
        "player": player["displayName"] if player else "",
        "child": player is not None and player["guardianUserId"] is not None,
        "level": _player_level(player),
    }


async def _provider_user(t: Db, provider_id: str) -> str | None:
    row = await maybe_one(t, repo.PROVIDER_USER_ID, [provider_id])
    return row["userId"] if row else None


def _player_level(player: Any | None) -> str | None:
    if player is None:
        return None
    for system, value in (("UTR", player["utrSingles"]), ("NTRP", player["ntrp"]), ("WTN", player["wtn"])):
        if value is not None:
            text = str(value)
            return f"{system} {text}"
    return None


async def _invite_ref(t: Db, booking_id: str | None) -> dict[str, Any] | None:
    if not booking_id:
        return None
    booking = await get_booking(t, booking_id)
    if booking is None:
        return None
    session = await require_session(t, booking["sessionId"])
    return {"bookingId": booking["id"], "startsAt": session["startsAt"], "endsAt": session["endsAt"], "place": session["locationName"]}


async def _lesson_answer_state(
    t: Db, row: LessonRequestRow, invite: dict[str, Any] | None, other_invite: dict[str, Any] | None, answered_booking: dict[str, Any] | None
) -> tuple[str, str | None, str | None, str | None, dict[str, Any] | None, dict[str, Any] | None]:
    invite_booking = await get_booking(t, row["inviteBookingId"]) if row["inviteBookingId"] else None
    state: str = row["status"]
    end_reason: str | None = None
    answered_by: str | None = None
    answered_ref: str | None = None
    answered: dict[str, Any] | None = None
    if row["status"] in ("requested", "waitlisted"):
        if other_invite is not None:
            state = "invited"
            answered_by, answered_ref = "invite", other_invite["id"]
            invite = await _invite_ref(t, other_invite["id"])
        elif answered_booking is not None:
            state = "answered"
            answered_by, answered_ref = "booking", answered_booking["id"]
            answered = {"bookingId": answered_booking["id"], "startsAt": answered_booking["startsAt"], "endsAt": answered_booking["endsAt"]}
        elif row["status"] == "requested":
            state = "open"
    elif row["status"] == "invited":
        answered_by, answered_ref = "invite", row["inviteBookingId"]
        if invite_booking is None:
            state, end_reason = "declined", "invite_declined"
        elif invite_booking["status"] in ("declined", "expired", "withdrawn", "cancelled"):
            state = "invited"
        elif invite_booking["status"] not in ("invited", "held"):
            state = "accepted"
    elif row["status"] == "accepted":
        if row["inviteBookingId"]:
            answered_by, answered_ref = "invite", row["inviteBookingId"]
        else:
            state = "answered"
            answered_by = "booking"
            if answered_booking is not None:
                answered_ref = answered_booking["id"]
                answered = {"bookingId": answered_booking["id"], "startsAt": answered_booking["startsAt"], "endsAt": answered_booking["endsAt"]}
    elif row["status"] == "declined":
        end_reason = "invite_declined" if row["inviteBookingId"] else "coach_declined"
    elif row["status"] == "ended":
        state = "invited"
        answered_by, answered_ref = "invite", row["inviteBookingId"]
    elif row["status"] == "withdrawn":
        end_reason = "taken_back"
    elif row["status"] == "expired":
        end_reason = "invite_expired" if row["inviteBookingId"] else "blocked"
    return state, end_reason, answered_by, answered_ref, answered, invite


async def read_lesson_card(t: Db, request_id: str, viewer: Viewer) -> LessonCard:
    row = await maybe_one(t, repo.GET, [request_id])
    if row is None:
        raise fail.not_found("Request")
    terms = await provider_terms(t, row["coachProviderId"])
    asked = await get_player(t, row["playerId"])
    picked = terms_for(terms, row["kind"], junior=asked is not None and junior_for_price(asked, today_in(terms["timezone"])))
    names = await _names(t, row)
    asked_photo = None
    if viewer == "coach":
        asked_photo = await maybe_one(t, shared_repo.ASKED_BY_PHOTO, [row["coachProviderId"], row["playerId"], row["bookedByUserId"]])
    invite = await _invite_ref(t, row["inviteBookingId"])
    other_invite = await maybe_one(t, repo.OPEN_INVITE_FOR, [row["coachProviderId"], row["playerId"], row["createdAt"]])
    answered_booking = await maybe_one(t, repo.ANSWERED_BOOKING, [row["coachProviderId"], row["playerId"], row["createdAt"]])
    waiting = (await t.query(repo.WAITING_COUNT, [row["coachProviderId"]]))[0]["n"]
    position = (await t.query(repo.WAIT_POS, [row["coachProviderId"], request_id]))[0]["pos"] if row["status"] == "waitlisted" else None
    state, end_reason, answered_by, answered_ref, answered, invite = await _lesson_answer_state(t, row, invite, other_invite, answered_booking)
    if viewer == "coach":
        if state == "open":
            allowed = ["pick_time", "add_to_waitlist", "decline"]
        elif state == "waitlisted":
            allowed = ["pick_time", "remove"]
        else:
            allowed = []
    else:
        allowed = ["take_back"] if state in ("open", "waitlisted") else []
    return {
        "requestId": row["id"],
        "version": mint_lesson_version(row["id"], row["status"]),
        "requestedAt": row["createdAt"],
        "state": state,  # type: ignore[typeddict-item]
        "endReason": end_reason,  # type: ignore[typeddict-item]
        "answeredBy": answered_by,  # type: ignore[typeddict-item]
        "answeredRef": answered_ref,
        "coach": {"providerId": row["coachProviderId"], "name": names["coach"]},
        "askedBy": {"userId": row["bookedByUserId"], "name": names["askedBy"], "photoUrl": (asked_photo or {}).get("photoUrl")},
        "player": {
            "playerId": row["playerId"],
            "name": names["player"],
            "level": names["level"],
            "photoUrl": (await maybe_one(t, shared_repo.PLAYER_PHOTO, [row["playerId"]]) or {}).get("photoUrl"),
            "forChild": names["player"] if names["child"] else None,
        },
        "kind": row["kind"],  # type: ignore[typeddict-item]
        "lengthMinutes": picked["minutes"] or 0,
        "priceCents": (picked["priceCents"] or 0) if state in ("open", "waitlisted") else None,
        "position": position,
        "waitingCount": waiting,
        "invite": invite,  # type: ignore[typeddict-item]
        "answeredBooking": answered,  # type: ignore[typeddict-item]
        "allowed": allowed,
    }


async def create_request(db: Db, actor: Actor, provider_id: str, player_id: str, kind: str | None, version: str | None) -> LessonCard:
    player = await require_managed_player(db, actor, player_id)
    terms, resolved = await availability_svc.terms_or_complain(db, provider_id, kind, player)
    if await either_blocked(db, actor["userId"], terms["userId"]):
        raise fail.forbidden("You can’t reach this coach right now.", {"reason": "blocked"})
    async with tx() as t:
        now = clock.business_now()
        existing = await maybe_one(t, repo.OPEN_FOR, [provider_id, player_id, now])
        if existing is not None:
            card = await read_lesson_card(t, existing["id"], "family")
            raise fail.conflict("You already asked.", {"reason": "already_open", "card": card})
        stale = await maybe_one(t, repo.STALE_INVITED_FOR, [provider_id, player_id, now])
        if stale is not None:
            await t.query(repo.SET_STATUS, [stale["id"], "ended"])
        if await availability_svc.has_open_times(t, actor, provider_id, resolved):
            availability = await availability_svc.read_availability(t, actor, provider_id, None)
            raise fail.conflict("This coach has open times now.", {"reason": "has_open_times", "availability": availability})
        request_id = new_id("lrq")
        await t.query(repo.INSERT, [request_id, provider_id, player_id, actor["userId"], resolved])
        await post_lesson_request(t, request_id)
    async with tx() as t:
        row = await maybe_one(t, repo.GET, [request_id])
        assert row is not None
        picked = terms_for(terms, resolved, junior=junior_for_price(player, today_in(terms["timezone"])))  # type: ignore[arg-type]
        level = _player_level(player)
        title = "asks for a private lesson" if resolved == "private" else "asks to hit"
        who = player["displayName"] if player["guardianUserId"] is None else first_name(actor.get("displayName") or player["displayName"])
        await notify_provider(
            t,
            cast(SessionView, {"providerUserId": terms["userId"], "id": "", "providerId": provider_id}),
            "lesson.requested",
            f"{who} {title}",
            f"{picked['minutes']} min · you pick the time · {level or ''} · {format_money(picked['priceCents'] or 0)}".strip(),
            f"lesson.requested:{request_id}",
        )
    async with tx() as t:
        return await read_lesson_card(t, request_id, "family")


async def _transition(t: Db, request_id: str, version: str | None, viewer: Viewer, allowed_from: tuple[str, ...]) -> LessonRequestRow:
    row = await maybe_one(t, repo.GET_FOR_UPDATE, [request_id])
    if row is None:
        raise fail.not_found("Request")
    parsed = versions.parse(version)
    if parsed is None or parsed.get("rid") != request_id:
        card = await read_lesson_card(t, request_id, viewer)
        raise fail.conflict("This card changed. Look at it again.", {"reason": "version_changed", "card": card})
    if row["status"] not in allowed_from:
        card = await read_lesson_card(t, request_id, viewer)
        raise fail.conflict("This request was already handled.", {"reason": "already_answered", "card": card})
    return row


async def add_to_waitlist(db: Db, request_id: str, version: str | None) -> LessonCard:
    async with tx() as t:
        row = await _transition(t, request_id, version, "coach", ("requested",))
        await t.query(repo.SET_STATUS, [request_id, "waitlisted"])
        await post_lesson_request(t, request_id)
        pos = (await t.query(repo.WAIT_POS, [row["coachProviderId"], request_id]))[0]["pos"]
        player = await get_player(t, row["playerId"])
        name = player["displayName"] if player else ""
        await notify_booker(
            t,
            {"id": request_id, "bookedByUserId": row["bookedByUserId"]},
            "lesson.waitlisted",
            "On the waitlist",
            f"You’re #{pos} on the waitlist. When there’s a time, you get an invite.",
            f"lesson.waitlisted:{request_id}",
        )
        _ = name
        return await read_lesson_card(t, request_id, "coach")


async def decline_request(db: Db, request_id: str, version: str | None) -> LessonCard:
    async with tx() as t:
        await _transition(t, request_id, version, "coach", ("requested", "waitlisted"))
        await t.query(repo.SET_STATUS, [request_id, "declined"])
        await post_lesson_request(t, request_id)
        row = await maybe_one(t, repo.GET, [request_id])
        assert row is not None
        await notify_booker(
            t, {"id": request_id, "bookedByUserId": row["bookedByUserId"]}, "lesson.declined", "Not this time", "Nothing was booked or charged."
        )
        return await read_lesson_card(t, request_id, "coach")


async def remove_from_waitlist(db: Db, request_id: str, version: str | None) -> LessonCard:
    async with tx() as t:
        await _transition(t, request_id, version, "coach", ("waitlisted",))
        await t.query(repo.SET_STATUS, [request_id, "removed"])
        await post_lesson_request(t, request_id)
        row = await maybe_one(t, repo.GET, [request_id])
        assert row is not None
        await notify_booker(
            t,
            {"id": request_id, "bookedByUserId": row["bookedByUserId"]},
            "lesson.removed",
            "Taken off the waitlist",
            "Nothing was booked or charged.",
        )
        return await read_lesson_card(t, request_id, "coach")


async def take_back_request(db: Db, request_id: str, version: str | None) -> LessonCard:
    async with tx() as t:
        await _transition(t, request_id, version, "family", ("requested", "waitlisted"))
        await t.query(repo.SET_STATUS, [request_id, "withdrawn"])
        await post_lesson_request(t, request_id)
        await emit_taken_back_line(t, request_id)
        return await read_lesson_card(t, request_id, "family")


async def emit_taken_back_line(t: Db, request_id: str) -> bool:
    row = await maybe_one(t, repo.GET, [request_id])
    if row is None:
        return False
    player = await get_player(t, row["playerId"])
    asker = await maybe_one(t, repo.ASKER_NAME, [request_id])
    name = first_name(asker["name"]) if asker else (first_name(player["displayName"]) if player else "The player")
    await notify_provider(
        t,
        cast(SessionView, {"providerUserId": (await _provider_user(t, row["coachProviderId"])) or "", "id": "", "providerId": row["coachProviderId"]}),
        "lesson.taken_back",
        f"{name} took this request back",
        "Nothing was booked or charged.",
        f"lesson.taken_back:{request_id}",
    )
    return True


async def close_lesson_request_as_taken_back(t: Db, request_id: str) -> bool:
    row = await maybe_one(t, repo.GET_FOR_UPDATE, [request_id])
    if row is None or row["status"] not in ("requested", "waitlisted"):
        return False
    await t.query(repo.SET_STATUS, [request_id, "withdrawn"])
    await post_lesson_request(t, request_id)
    await emit_taken_back_line(t, request_id)
    return True


def _not_open_any_more() -> AppError:
    return fail.bad_request("That lesson request isn't open for this player any more.", {"reason": "lesson_request_mismatch"})


async def require_open_request(db: Db, request_id: str, coach_provider_id: str, player_id: str) -> None:
    row = await maybe_one(db, repo.GET, [request_id])
    if row is None or row["status"] not in ("requested", "waitlisted"):
        raise _not_open_any_more()
    if row["coachProviderId"] != coach_provider_id or row["playerId"] != player_id:
        raise _not_open_any_more()


async def link_invite(t: Db, request_id: str, invite_booking_id: str) -> LessonRequestRow:
    row = await maybe_one(t, repo.GET_FOR_UPDATE, [request_id])
    sides = await maybe_one(t, repo.INVITE_SIDES, [invite_booking_id])
    if (
        row is None
        or row["status"] not in ("requested", "waitlisted")
        or sides is None
        or row["coachProviderId"] != sides["providerId"]
        or row["playerId"] != sides["playerId"]
    ):
        raise _not_open_any_more()
    await t.query(repo.SET_INVITED, [request_id, invite_booking_id])
    updated = await maybe_one(t, repo.GET, [request_id])
    assert updated is not None
    return updated


async def answer_on_booking(t: Db, coach_provider_id: str, player_id: str, booking_id: str) -> str | None:
    row = await maybe_one(t, repo.OPEN_FOR, [coach_provider_id, player_id, clock.business_now()])
    if row is None or row["status"] not in ("requested", "waitlisted"):
        return None
    booking = await get_booking(t, booking_id)
    if booking is None or booking.get("status") != "confirmed":
        return None
    session = await require_session(t, booking["sessionId"])
    if session.get("kind") not in ("private", "hitting"):
        return None
    await t.query(repo.SET_STATUS, [row["id"], "accepted"])
    await post_lesson_request(t, row["id"])
    return row["id"]


async def answer_on_invite(t: Db, coach_provider_id: str, player_id: str, invite_booking_id: str) -> str | None:
    row = await maybe_one(t, repo.OPEN_FOR, [coach_provider_id, player_id, clock.business_now()])
    if row is None or row["status"] not in ("requested", "waitlisted"):
        return None
    await t.query(repo.SET_INVITED, [row["id"], invite_booking_id])
    return row["id"]


async def waiting_for_coach(t: Db, provider_id: str) -> list[WaitingRow]:
    rows = await t.query(repo.WAITING_FOR_COACH, [provider_id])
    out: list[WaitingRow] = []
    for index, row in enumerate(rows, start=1):
        player = await get_player(t, row["playerId"])
        name = player["displayName"] if player else ""
        child = player is not None and player["guardianUserId"] is not None
        if child:
            asked = await maybe_one(t, shared_repo.USER_NAME, [row["bookedByUserId"]])
            sub = f"{asked['name'].split(' ')[0] if asked else ''} asked".strip()
        else:
            sub = _player_level(player) or ""
        photo = await maybe_one(t, shared_repo.PLAYER_PHOTO, [row["playerId"]])
        out.append(
            {
                "requestId": row["id"],
                "playerId": row["playerId"],
                "name": name,
                "photoUrl": (photo or {}).get("photoUrl"),
                "sub": sub,
                "position": index,
                "allowed": ["pick_time", "remove"],
            }
        )
    return out
