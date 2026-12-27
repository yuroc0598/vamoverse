from fastapi import APIRouter

from app.api.deps import CurrentUser, Database
from app.api.route import ApiRoute
from app.domains.payments.service import account
from app.domains.payments.types import CardManageAnswer

router = APIRouter(prefix="/me", tags=["me"], route_class=ApiRoute)


@router.post(
    "/payment-methods/manage",
    summary="Change or remove your card: opens Stripe's own page and comes back to Settings. Says whether a card is saved.",
)
async def manage_payment_methods(db: Database, actor: CurrentUser) -> CardManageAnswer:
    return await account.manage_card_url(db, actor["userId"])
