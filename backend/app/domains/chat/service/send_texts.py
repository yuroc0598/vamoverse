from __future__ import annotations

from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.chat.repo import sending as repo
from app.domains.chat.types import GroupSendBlock
from app.shared.names import first_name

SEND_COPY = {
    "limitRich": "Connect with {name} to share places and contacts.",
    "verifyPhone": "Verify your phone number to write to {name}.",
    "reminderBlocked": "You can't send {name} a reminder. Nothing was sent.",
    "broadcastDelivery": "This message is part of a broadcast. Change the broadcast instead.",
}

BLOCK_COPY = {
    "blockedByYou": "You blocked {name}. Booked {unit} stay on the calendar.",
    "blockedYou": "You can’t write to {name}. Booked {unit} stay on the calendar.",
    "reported": "You reported {name}. You can’t message, book or invite each other.",
}


async def booked_unit(db: Db, provider_id: str) -> str:
    offers = await maybe_one(db, repo.PROVIDER_OFFERS, [provider_id])
    return "sessions" if offers and offers["hitting"] and not offers["coaching"] else "lessons"


async def block_refusal(db: Db, provider_id: str, viewer_id: str, other_id: str, other_name: str, mine: bool) -> GroupSendBlock:
    if mine and await maybe_one(db, repo.REPORTED_EXISTS, [viewer_id, other_id]):
        return {"message": fill(BLOCK_COPY["reported"], name=other_name), "reason": "blocked_pair"}
    key = "blockedByYou" if mine else "blockedYou"
    unit = await booked_unit(db, provider_id)
    return {"message": fill(BLOCK_COPY[key], name=first_name(other_name), unit=unit), "reason": "blocked_pair"}
