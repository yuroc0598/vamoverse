from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import maybe_one
from app.core.errors import AppError, fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.events.repo import signing_up as repo
from app.domains.events.service.events import event_span
from app.domains.events.service.registration_records import HOLD_MS
from app.domains.events.service.views import list_options

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventRow


async def live_invite(t: Db, actor: Actor, event: EventRow, option_id: str, player_id: str, closed_by: str) -> bool:
    try:
        options = await list_options(t, event)
        option = next((o for o in options if o["id"] == option_id), None)
        player = await require_managed_player(t, actor, player_id)
        if option is None:
            return False
        existing = await maybe_one(t, repo.EXISTING_REG, [option["id"], player["id"]])
    except AppError:
        return False
    return (
        existing is not None
        and existing["status"] == "invited"
        and (event["kind"] == "camp" or existing["waitedSince"] is not None)
        and (closed_by != "started" or existing["letInLate"])
        and (existing["bookedBy"] == actor["userId"] or player["userId"] == actor["userId"])
        and offer_live(event, existing)
    )


def offer_live(event: EventRow, existing: Any) -> bool:
    if event["kind"] != "camp" and (existing is None or existing["waitedSince"] is None):
        return True
    return existing is not None and existing["offerExpiresAt"] is not None and clock.ms(existing["offerExpiresAt"]) > clock.ms(clock.business_now())


async def claim_invite(t, stored, ip, first_day_id, per_day, frozen_days) -> None:
    actor, signup, event, order = stored.actor, stored.signup, stored.event, stored.order
    checked = stored.checked
    status, price, choice, payment_status = checked.status, checked.price, checked.choice, checked.payment_status
    waitlist, waiver, waiver_input = checked.waitlist, checked.waiver, checked.waiver_input
    hold_until = clock.from_ms(clock.ms(clock.business_now()) + HOLD_MS) if status == "held" else None
    [claimed] = await t.query(repo.CLAIM_OFFER, [stored.checked.claim_id])
    timed = event["kind"] == "camp" or claimed["waitedSince"] is not None
    if hold_until is not None and timed:
        span = await event_span(t, event["id"])
        ends = [hold_until]
        if claimed["offer"] is not None:
            ends.append(claimed["offer"])
        if span is not None and clock.ms(span["firstStartsAt"]) > clock.ms(clock.business_now()):
            ends.append(span["firstStartsAt"])
        hold_until = min(ends)
    params: list[object] = [
        stored.checked.claim_id,
        status,
        choice["payMethod"],
        price,
        payment_status,
        hold_until,
        claimed["waitedSince"] if claimed["waitedSince"] is not None or not waitlist else clock.business_now(),
        signup.photo_consent,
        waiver["id"] if waiver else None,
        waiver_input.signature_name if waiver and waiver_input else None,
        actor["userId"] if waiver else None,
        clock.business_now() if waiver else None,
        ip if waiver else None,
        event["refundFullDaysBefore"],
        event["lateRefundPct"],
        first_day_id,
        per_day,
        frozen_days,
        order.id if order else None,
        order.fee_share_cents if order else None,
        order.position if order else None,
    ]
    sql = repo.CLAIM_UPDATE
    if timed:
        sql = repo.CLAIM_TIMED_UPDATE
        params.append(clock.business_now())
    if not await t.query(sql, params):
        raise fail.conflict("This invite is no longer open.", {"reason": "invite_closed"})
