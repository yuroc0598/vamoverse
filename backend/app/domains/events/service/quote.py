from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.bookings.service.invite_texts import suggested_method
from app.domains.events.service.events import get_event_row
from app.domains.events.service.quote_snapshots import signup_snapshot, snapshot_version
from app.domains.events.service.views import list_options
from app.domains.payments.service.payhow import get_pay_how, pay_options_for

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.signup_schemas import SignupEntry
    from app.domains.events.types import EventOptionView, EventQuote, EventRow
    from app.shared.types import PayMethod


async def check_signup_version(
    t: Db, actor: Actor, event: EventRow, options: list[EventOptionView], option_ids: list[str], player_ids: list[str], sent: str
) -> None:
    covered = [o for o in options if o["id"] in dict.fromkeys(option_ids)]
    if not covered:
        raise fail.not_found("Option")
    if snapshot_version(await signup_snapshot(t, event, covered)) == sent:
        return
    first_ids = [pid for oid, pid in zip(option_ids, player_ids, strict=True) if oid == covered[0]["id"]]
    fresh = await get_quote(t, actor, event["id"], covered[0]["id"], first_ids)
    raise fail.conflict("The request changed. Check it again.", {"reason": "version_changed", "quote": fresh})


async def check_order_signup_versions(
    t: Db, actor: Actor, event: EventRow, options: list[EventOptionView], entries: list[SignupEntry], whole: str | None
) -> None:
    by_option = {o["id"]: o for o in options}
    for entry in entries:
        if entry.option_id not in by_option:
            raise fail.not_found("Option")
    stale = False
    if whole is not None:
        covered = [by_option[oid] for oid in dict.fromkeys(e.option_id for e in entries)]
        stale = snapshot_version(await signup_snapshot(t, event, covered)) != whole
    if not stale:
        for entry in entries:
            if entry.version is not None and snapshot_version(await signup_snapshot(t, event, [by_option[entry.option_id]])) != entry.version:
                stale = True
                break
    if not stale:
        return
    quotes = []
    for oid in dict.fromkeys(e.option_id for e in entries):
        quotes.append(await get_quote(t, actor, event["id"], oid, [e.player_id for e in entries if e.option_id == oid]))
    raise fail.conflict("The request changed. Check it again.", {"reason": "version_changed", "quotes": quotes})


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
        "option": {
            "id": option["id"],
            "label": option["label"],
            "priceCents": option["currentPriceCents"],
            "dayCount": option["dayCount"],
            "perDayCents": option["perDayCents"],
        },
        "playerCount": len(player_ids),
        "payOptions": pay_options_for(price_cents=price_cents, methods=methods, takes_cards=takes_cards),
        "suggestedMethod": await suggested_method(db, methods, user_id=actor["userId"], provider_id=event["creatorProviderId"]),
        "payHow": how,
        "version": snapshot_version(await signup_snapshot(db, event, [option])),
    }
