from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from app.core.db import Db
from app.domains.chat.types import InviteCard

InviteFacts = dict[str, Any]
InviteLoader = Callable[[Db, str, list[str]], Awaitable[dict[str, InviteFacts]]]


def assemble_invite_card(facts: InviteFacts, sees_child: bool) -> InviteCard:
    player = facts["forPlayer"]
    card = InviteCard(
        inviteId=facts["inviteId"],
        kind=facts["kind"],
        title=facts["title"],
        startsAt=facts["startsAt"],
        endsAt=facts["endsAt"],
        timezone=facts["timezone"],
        place=facts["place"],
        priceCents=facts["priceCents"],
        invitedBy=facts["invitedBy"],
        forPlayer={"playerId": player["playerId"], "name": player["name"] if sees_child else None} if player else None,
        answerBy=facts["answerBy"],
        state=facts["state"],
        allowed=list(facts["allowed"]),
        bookingId=facts["bookingId"],
        registrationId=facts["registrationId"],
        endReason=facts.get("endReason"),
    )
    if facts.get("days") is not None:
        card["days"] = [{"date": day["date"], "label": day["label"]} for day in facts["days"]]
    return card


async def invite_cards_for(db: Db, reader_user_id: str, refs: list[str], load: InviteLoader, sees_child: dict[str, bool]) -> dict[str, InviteCard]:
    if not refs:
        return {}
    facts = await load(db, reader_user_id, refs)
    return {invite_id: assemble_invite_card(found, sees_child.get(invite_id, False)) for invite_id, found in facts.items() if invite_id in set(refs)}
