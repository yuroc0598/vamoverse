from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import family_invites as repo
from app.domains.connections.service.connections import require_connected_player
from app.domains.schedule.service.offerings import get_offering
from app.domains.schedule.service.phone_invites import invite_to_lessons
from app.domains.schedule.service.sessions import require_own_session
from app.domains.students.service.blocks import provider_user_id, require_can_reach, require_report_pair_not_blocked
from app.domains.students.service.joining import add_client
from app.domains.students.service.students import is_client_of
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.bookings.types import FamilyInvite, KnownChild


async def known_children(db: Db, provider_id: str, parent_user_id: str) -> list[KnownChild]:
    return [
        {"playerId": r["playerId"], "name": r["name"], "firstName": first_name(r["name"])}
        for r in await db.query(repo.KNOWN_CHILDREN, [provider_id, parent_user_id])
    ]


async def invite_children(db: Db, provider_id: str, session_id: str, player_ids: list[str]) -> list[FamilyInvite]:
    if not player_ids:
        raise fail.bad_request("Pick at least one child.", {"reason": "players_required"})
    first = await require_own_session(db, provider_id, session_id)
    offering = await get_offering(db, first.get("offeringId", ""))
    if not offering:
        raise fail.not_found("Session")
    coach_user_id = await provider_user_id(db, provider_id)
    out: list[FamilyInvite] = []
    async with tx() as t:
        for player_id in dict.fromkeys(player_ids):
            player = await get_player(t, player_id)
            if not player:
                raise fail.not_found("Student")
            if not await is_client_of(t, provider_id, player_id):
                await add_client(t, provider_id, player_id, "booking")
            await require_connected_player(t, provider_id, player_id)
            other_id = player.get("userId") or player.get("guardianUserId")
            assert isinstance(other_id, str)
            await require_report_pair_not_blocked(t, coach_user_id, other_id)
            await require_can_reach(t, provider_id, other_id)
            rows = await t.query(commands_repo.EXISTING_SEAT, [session_id, player_id])
            if rows:
                if rows[0].get("status") != "invited":
                    raise fail.conflict(f"{first_name(player['displayName'])} is already on this session.", {"reason": "already_booked"})
                out.append({"playerId": player_id, "bookingId": rows[0].get("id"), "status": "invited"})
                continue
            placed = await invite_to_lessons(t, offering, player, [session_id], True)
            if not placed:
                raise fail.conflict("Couldn’t invite them to this session.", {"reason": "invite_failed"})
            out.append({"playerId": player_id, "bookingId": placed.get("id"), "status": placed.get("status")})
    return out
