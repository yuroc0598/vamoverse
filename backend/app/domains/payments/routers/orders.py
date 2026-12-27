from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.db import tx
from app.domains.payments.repo import claim_checks as claim_repo
from app.domains.payments.schemas import MarkSent, OrderPaid
from app.domains.payments.service import order_payment, order_settle
from app.domains.payments.service.claim_checks import answer_order_claims
from app.domains.payments.service.order_settle import require_order_manager
from app.domains.payments.types import ClaimAnswered, OrderCheckout, OrderPage, OrderPayment
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/orders", tags=["orders"], route_class=ApiRoute)
OrderId = Annotated[str, Path(alias="orderId")]


@router.post(
    "/{orderId}/mark-sent",
    dependencies=[ONCE, tracks("payment.sent", keep=["method"])],
    summary="Tell the coach you sent the total for several players at once by Venmo or Zelle.",
)
async def mark_order_sent(db: Database, actor: CurrentUser, order_id: OrderId, wish: MarkSent) -> OrderPage:
    return await finishing_todo(
        "orders.markSent", actor, {"orderId": order_id, "method": wish.method}, lambda: order_settle.mark_order_sent(db, actor, order_id, wish.method)
    )


@router.post(
    "/{orderId}/mark-paid",
    dependencies=[ONCE, tracks("payment.marked_paid", keep=["method"])],
    summary="Mark several players paid at once after the family paid outside the app.",
)
async def mark_order_paid(db: Database, actor: CurrentUser, order_id: OrderId, wish: OrderPaid) -> OrderPage:
    order = await require_order_manager(db, actor, order_id)
    if await db.query(claim_repo.OPEN_FOR_ORDER, [order["providerId"], order["id"]]):

        async def answer() -> ClaimAnswered:
            async with tx() as t:
                return await answer_order_claims(t, order["providerId"], order["id"], True, wish.method, seen_cents=wish.seen_cents, shown=wish.shown)

        await finishing_todo("money.claimAnswer", actor, {"orderId": order_id, "got": True}, answer)
        return await order_settle.order_page(db, order)

    async def work() -> OrderPage:
        return await order_settle.settle_order_paid(db, order, wish.method, wish.ledger_snapshot, wish.seen_cents, wish.shown)

    return await finishing_todo("orders.markPaid", actor, {"orderId": order_id, **wish.model_dump(by_alias=True, exclude_unset=True)}, work)


@router.post(
    "/{orderId}/pay-by-card",
    dependencies=[ONCE, tracks("checkout.opened")],
    summary="Pay what is still owed for several players by card in one checkout.",
)
async def pay_order_by_card(db: Database, actor: CurrentUser, order_id: OrderId) -> OrderCheckout:
    return await order_settle.pay_order_by_card(db, actor, order_id)


@router.get(
    "/{orderId}/payment",
    summary="One payment of several sessions or camp days: who pays whom, how much, and one line per session and day.",
)
async def get_order_payment(db: Database, actor: CurrentUser, order_id: OrderId) -> OrderPayment:
    return await order_payment.read_order_payment(db, actor, order_id)
