from fastapi import APIRouter

from app.api.deps import Database, Visitor
from app.api.route import ONLY_READS, ApiRoute
from app.domains.payments.schemas import Quote, QuoteWish
from app.domains.payments.service import quotes

router = APIRouter(prefix="/quotes", tags=["quotes"], route_class=ApiRoute)


@router.post("", openapi_extra=ONLY_READS, summary="What several players cost together, for a lesson or an event, with fees and ways to pay.")
async def quote_order(db: Database, who: Visitor, wish: QuoteWish) -> Quote:
    return await quotes.quote_order(db, who, wish)
