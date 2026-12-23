from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.events.service.events import get_event_row
from app.domains.events.service.views import list_options
from app.domains.payments.service.payhow import get_pay_how, pay_options_for

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventQuote
    from app.shared.types import PayMethod


async def get_quote(db: Db, actor: Actor, event_id: str, option_id: str, player_ids: list[str]) -> EventQuote:
    event = await get_event_row(db, event_id)
    if event is None:
        raise fail.not_found("Event")
    option = next((o for o in await list_options(db, event) if o["id"] == option_id), None)
    if option is None:
        raise fail.not_found("Option")
    for player_id in player_ids:
        await require_managed_player(db, actor, player_id)
    price_cents = option["currentPriceCents"] * len(player_ids)
    how = await get_pay_how(db, event["creatorProviderId"])
    methods: list[PayMethod] = [c["value"] for c in how["methodChoices"] if c["allowed"] and c["value"] in event["methods"]]
    takes_cards = any(c["value"] == "card" and c["allowed"] for c in how["methodChoices"]) and "card" in event["methods"]
    return {
        "event": {"id": event["id"], "title": event["title"]},
        "option": {"id": option["id"], "label": option["label"], "priceCents": option["currentPriceCents"]},
        "playerCount": len(player_ids),
        "payOptions": pay_options_for(price_cents=price_cents, methods=methods, takes_cards=takes_cards),
        "suggestedMethod": await suggested_method(db, methods, user_id=actor["userId"], provider_id=event["creatorProviderId"]),
        "payHow": how,
    }
