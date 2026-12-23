from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import tx
from app.domains.events.service.invitations import deliver_waiting_events
from app.domains.schedule.service.phone_invites import deliver_waiting_lessons
from app.domains.students.service.joining import join_crew

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.students.types import JoinResult


async def join_coach(actor: Actor, code: str, player_id: str | None) -> JoinResult:
    async with tx() as t:
        joined = await join_crew(t, actor, code, player_id)
        return {
            "providerName": joined["providerName"],
            "invitedLessons": await deliver_waiting_lessons(t, joined["providerId"], actor["userId"], joined["joinedInviteIds"]),
            "invitedEvents": await deliver_waiting_events(t, joined["providerId"], actor["userId"], joined["joinedInviteIds"]),
        }
