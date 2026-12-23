from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.domains.payments.schemas import MoneyMessage
from app.domains.payments.service import ledger
from app.domains.payments.service.refunds_due import acknowledge_refund
from app.domains.payments.types import LedgerPage, RefundAcknowledged, ThreadStarted

router = APIRouter(prefix="/money", tags=["money"], route_class=ApiRoute)
RefundId = Annotated[str, Path(alias="refundId", min_length=1, max_length=100, description="The refund to acknowledge.")]
Month = Annotated[
    str, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", max_length=7, description="An older month (YYYY-MM) to page back to; take it from nextBefore.")
]


@router.get(
    "/ledger",
    summary="Your money as one list, from your side: what you pay and what you get paid. Pending comes with the first page only.",
)
async def list_ledger(
    db: Database,
    actor: CurrentUser,
    page: PageOf,
    timezone: Annotated[str | None, Query(max_length=64, description="Your time zone, to group completed payments by month.")] = None,
    before: Month | None = None,
    message_refs: Annotated[bool | None, Query(alias="messageRefs", description="Include a messageRef on rows you can message about.")] = None,
) -> LedgerPage:
    return await ledger.list_ledger(db, actor, page, timezone=timezone, before=before, message_refs=message_refs)


@router.post(
    "/messages",
    dependencies=[ONCE],
    summary="Message the other person on a Money row. Send the messageRef the ledger returned for that row.",
)
async def message_about_money(db: Database, actor: CurrentUser, wish: MoneyMessage) -> ThreadStarted:
    return ThreadStarted(threadId=await ledger.open_row_conversation(db, actor, wish.message_ref))


@router.post(
    "/refunds/{refundId}/got-it",
    dependencies=[ONCE],
    summary="Acknowledge a direct refund already marked sent to you. Repeating the action is safe.",
)
async def confirm_refund(db: Database, actor: CurrentUser, refund_id: RefundId) -> RefundAcknowledged:
    return await acknowledge_refund(db, actor["userId"], refund_id)
