from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.players import get_player
from app.domains.bookings.coach_schemas import InvitePlayer
from app.domains.bookings.service.coach_sessions import invite_to_session
from app.domains.events.repo.pairing import DRAW_EXISTS
from app.domains.events.service.eligibility import eligibility_for
from app.domains.events.service.event_invites import invite_to_event
from app.domains.events.service.events import event_span, get_event_row
from app.domains.events.service.views import limits_for, list_options
from app.domains.students.repo import invites as repo
from app.domains.students.service.blocks import provider_user_id
from app.shared.wording import INVITE_TO_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.students.schemas import SendInvites
    from app.domains.students.types import InviteResult, InviteRow, InviteTarget

_ALREADY = ("already_booked", "already_invited", "already_registered")


async def send_invites(db: Db, provider_id: str, wish: SendInvites) -> InviteResult:
    target: InviteTarget = {"offeringId": wish.offering_id} if wish.offering_id else {"eventId": wish.event_id}
    return await invite_to(db, provider_id, wish.player_ids, target)


async def _cheapest_option_id(db: Db, event_id: str) -> str | None:
    row = await get_event_row(db, event_id)
    if row is None:
        return None
    options = await list_options(db, row)
    if not options:
        return None
    return min(options, key=lambda o: o["currentPriceCents"])["id"]


async def _coach_actor(db: Db, provider_id: str) -> Actor:
    actor = await load_actor(db, await provider_user_id(db, provider_id))
    assert actor is not None
    return actor


async def _match_option_id(db: Db, event_id: str, player_id: str) -> str | None:
    event = await get_event_row(db, event_id)
    if event is None:
        return None
    player = await get_player(db, player_id)
    if player is None:
        return None
    span = await event_span(db, event_id)
    options = sorted(await list_options(db, event), key=lambda o: o["currentPriceCents"])
    for o in options:
        if o["seatsLeft"] <= 0:
            continue
        if await maybe_one(db, DRAW_EXISTS, [o["id"]]):
            continue
        ok = eligibility_for(
            limits_for(event, o),
            player,
            options={
                "age_on_date": span["startDate"] if span else None,
                "seats_left": o["seatsLeft"],
                "is_open": True,
                "already_registered": False,
                "what": "division",
            },
        )
        if ok["eligible"] and not ok["waitlist"]:
            return o["id"]
    return None


async def invite_to(db: Db, provider_id: str, player_ids: list[str], target: InviteTarget) -> InviteResult:
    session_id: str | None = None
    option_id: str | None = None
    camp = False
    if "offeringId" in target:
        session = await maybe_one(db, repo.NEXT_SESSION_SQL, [target["offeringId"], provider_id, clock.business_now()])
        if session is None:
            raise fail.not_found("Lesson")
        session_id = session["id"]
    else:
        event_id = target["eventId"]
        assert event_id is not None
        what = await maybe_one(db, repo.INVITE_EVENT_SQL, [event_id, provider_id])
        if what is None or not what["link"]:
            raise fail.not_found("Tournament" if what is not None and what["kind"] == "match" else "Camp")
        camp = what["kind"] == "camp"
        if camp:
            option_id = await _cheapest_option_id(db, event_id)
            if option_id is None:
                raise fail.not_found("Camp")
    rows: list[InviteRow] = await db.query(
        repo.INVITE_ROWS_SQL,
        [provider_id, list(dict.fromkeys(player_ids)), target.get("offeringId"), target.get("eventId"), clock.business_now()],
    )
    if not rows:
        raise fail.not_found("Student")
    result: InviteResult = {"sent": 0, "skipped": []}
    actor: Actor | None = None
    for r in rows:
        if r["already"]:
            result["skipped"].append({"name": r["name"], "reason": INVITE_TO_COPY["already"]})
            continue
        if r["blocked"]:
            continue
        try:
            if session_id is not None:
                await invite_to_session(db, provider_id, session_id, InvitePlayer(player_id=r["playerId"]))
            else:
                if actor is None:
                    actor = await _coach_actor(db, provider_id)
                use_option = option_id
                if not camp:
                    use_option = await _match_option_id(db, target["eventId"] or "", r["playerId"])
                    if use_option is None:
                        result["skipped"].append({"name": r["name"], "reason": INVITE_TO_COPY["nofit"]})
                        continue
                event_id = target["eventId"]
                assert event_id is not None
                assert use_option is not None
                await invite_to_event(actor, event_id, use_option, r["playerId"])
        except AppError as error:
            if error.reason in _ALREADY:
                result["skipped"].append({"name": r["name"], "reason": INVITE_TO_COPY["already"]})
                continue
            raise
        result["sent"] += 1
    return result
