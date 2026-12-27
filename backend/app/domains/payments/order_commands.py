from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated, Any, Literal

from app.commands.registry import Context, command
from app.core.schemas import (
    Input,
    IsoDate,
    Issue,
    Items,
    Opt,
    RuledInput,
    StrictInput,
    Text,
    maximum,
    pattern,
)
from app.domains.payments.schemas import QuoteWish
from app.domains.payments.service.holds import release_checkout
from app.domains.payments.service.order_settle import mark_order_sent, pay_order_by_card, require_order_manager, settle_order_paid
from app.domains.payments.service.orders import (
    MAX_ORDER_PLAYERS,
)
from app.domains.payments.service.quotes import quote_order


class QuoteEntry(Input):
    player_id: str
    option_id: str


class QuoteRepeat(Input):
    until_date: IsoDate


class QuoteInput(Input):
    session_id: Opt[str] = None
    event_id: Opt[str] = None
    player_ids: Annotated[Opt[list[str]], Items(maximum(MAX_ORDER_PLAYERS))] = None
    entries: Annotated[Opt[list[QuoteEntry]], Items(maximum(MAX_ORDER_PLAYERS))] = None
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    repeat: QuoteRepeat | None = None


class MarkSentInput(Input):
    order_id: str
    method: Literal["venmo", "zelle"]


class MarkPaidInput(StrictInput):
    order_id: str
    method: Literal["cash", "venmo", "zelle"] | None = None
    ledger_snapshot: Annotated[str, Text(pattern(r"\A[a-f0-9]{64}\Z"))] = None  # type: ignore[assignment]
    seen_cents: int | None = None
    shown: list[str] | None = None


class LetGoInput(RuledInput):
    booking_id: Opt[str] = None
    registration_id: Opt[str] = None

    @classmethod
    def across(cls, data: Mapping[str, Any]) -> list[Issue]:
        if bool(data.get("bookingId")) == bool(data.get("registrationId")):
            return [Issue("Send bookingId or registrationId.")]
        return []


class PayByCardInput(Input):
    order_id: str


@command(
    "orders.quote",
    access="public",
    mutates=False,
    summary=(
        "Quote the selected players and card fees before booking. Same-session group payments "
        "share a fee; private lessons and paid hitting calculate fees separately for each lesson."
    ),
)
async def quote(ctx: Context, data: QuoteInput) -> Any:
    sent = {key: value for key, value in data.model_dump(by_alias=True).items() if value is not None}
    return await quote_order(ctx.db, ctx.actor, QuoteWish.model_validate(sent))


@command(
    "orders.markSent",
    access="user",
    mutates=True,
    summary="Tell the coach you sent the total for several players at once by Venmo or Zelle (one “I’ve sent it”).",
)
async def mark_sent(ctx: Context, data: MarkSentInput) -> Any:
    return await mark_order_sent(ctx.db, ctx.me, data.order_id, data.method)


@command(
    "orders.markPaid",
    access="user",
    mutates=True,
    summary=(
        "Mark several players paid at once after the family pays outside the app. Money supplies "
        "ledgerSnapshot to require the displayed total and exact owing members to match under lock before settling."
    ),
)
async def mark_paid(ctx: Context, data: MarkPaidInput) -> Any:
    order = await require_order_manager(ctx.db, ctx.me, data.order_id)
    return await settle_order_paid(ctx.db, order, data.method, data.ledger_snapshot, data.seen_cents, data.shown)


@command(
    "checkout.letGo",
    access="user",
    mutates=True,
    assistant=False,
    summary=(
        "You started paying by card but stopped: let the held spot go now instead of "
        "waiting for the hold to run out. Frees every spot held in the same checkout."
    ),
)
async def let_go(ctx: Context, data: LetGoInput) -> Any:
    return await release_checkout(ctx.db, ctx.user_id, booking_id=data.booking_id, registration_id=data.registration_id)


@command(
    "orders.payByCard",
    access="user",
    mutates=True,
    assistant=False,
    summary="Pay what’s still owed for several players by card in one checkout.",
)
async def pay_by_card(ctx: Context, data: PayByCardInput) -> Any:
    return await pay_order_by_card(ctx.db, ctx.me, data.order_id)
