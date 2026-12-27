from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.accounts.service.players import has_level
from app.domains.bookings.service import records
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.queries import booking_access
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.students import is_client_user

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.bookings.types import Booking, FamilyEligibility
    from app.domains.schedule.types import SessionView


async def with_effects(db: Db, fn: Callable[[Db], Any]) -> Any:
    async with tx() as t:
        outcome = await fn(t)
    await run_effects(db, outcome["effects"])
    return outcome["result"]


async def assert_can_see(db: Db, session: SessionView, actor: Actor | None) -> None:
    if session.get("visibility") == "public":
        return
    if (
        session.get("visibility") == "clients"
        and actor is not None
        and (actor.get("providerId") == session.get("providerId") or await is_client_user(db, session.get("providerId", ""), actor.get("userId", "")))
    ):
        return
    raise fail.forbidden(
        "This session is by invitation from the coach." if session.get("visibility") == "invite" else "This session is for people the coach already coaches."
    )


async def require_player_side(db: Db, actor: Actor, booking_id: str, token: str | None, verb: str) -> Booking:
    booking = await records.require_booking(db, booking_id)
    if await booking_access(db, actor, booking, token) == "provider":
        raise fail.forbidden(f"Only the player can {verb}.")
    return booking


def family_eligibility(session: SessionView, player: Player) -> FamilyEligibility:
    result = check_eligibility(session, player)
    if not result.get("ok"):
        return {"eligible": False, "needsApproval": False, "reason": "not_eligible", "message": result.get("reason")}
    if not has_level(player) and not player.get("guardianUserId"):
        return {
            "eligible": False,
            "needsApproval": False,
            "reason": "rating_or_tier_missing",
            "message": f"Add a rating or level to {player.get('displayName')}’s profile first.",
        }
    return {"eligible": True, "needsApproval": result["needsApproval"], "reason": None, "message": result.get("reason")}


def require_level(player: Player) -> None:
    if player.get("guardianUserId"):
        return
    if not has_level(player):
        raise fail.forbidden(
            f"Add a rating or level to {player.get('displayName')}’s profile first.",
            {"reason": "rating_or_tier_missing", "playerId": player.get("id")},
        )
