from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.domains.schedule.inputs import OfferingCreateInput
from app.domains.schedule.schemas import NewOffering
from app.domains.schedule.service.offering_create import create_offering_flow


@command(
    "offerings.create",
    access="provider",
    mutates=True,
    summary="Create a group lesson, private lesson, or paid hitting — one-time or weekly (choose weekdays), or open slots players book themselves. For a private or hitting lesson, say who it’s for. forPlayerId must be someone you’re connected with (a kid counts through their parent): they get an invite to accept and pay for every session, and only they can see it. For anyone else, give forPhone and forName: the reply is the same whatever is behind the number. If it belongs to someone you’re connected with, the invite goes to them straight away; otherwise the lesson waits for that number, they get one message with your join link (a text, or an app notice if they already have an account), and joining with that number connects you and puts the invite in their To do. They show under Not joined yet until they accept or join, and join your client list only when they accept. Leave both out for an open time anyone can book. Returns sessionId for a one-time lesson.",
)
async def offerings_create(ctx: Context, data: OfferingCreateInput) -> Any:
    if data.for_player_id is None and data.player_id is not None:
        data = data.model_copy(update={"for_player_id": data.player_id})
    return await create_offering_flow(ctx.db, ctx.provider_id, ctx.user_id, adopt(NewOffering, data))
