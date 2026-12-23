from fastapi import APIRouter

from app.api.deps import CurrentUser, Database
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.domains.payments.service import account
from app.domains.payments.service.to_pay import family_to_pay
from app.domains.payments.types import PaymentList, ToPay

router = APIRouter(prefix="/payments", tags=["payments"], route_class=ApiRoute)


@router.get(
    "",
    summary="Your receipts (one per payment or family order), the raw payment list, and the card on file.",
)
async def list_payments(db: Database, actor: CurrentUser, page: PageOf) -> PaymentList:
    return await account.list_payments(db, actor, page)


@router.get(
    "/to-pay",
    summary="What you (and your juniors) have to pay, and how to pay it.",
)
async def get_to_pay(db: Database, actor: CurrentUser) -> ToPay | None:
    return await family_to_pay(db, actor["userId"])
