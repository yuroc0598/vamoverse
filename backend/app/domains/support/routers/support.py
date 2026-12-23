from fastapi import APIRouter, status

from app.api.deps import Account, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.support import service
from app.domains.support.schemas import SupportMessageIn
from app.domains.support.service import SupportMessage

router = APIRouter(prefix="/support", tags=["support"], route_class=ApiRoute)


@router.post(
    "/messages",
    dependencies=[ONCE],
    status_code=status.HTTP_201_CREATED,
    summary="Send a message to Vamoverse support. It is saved for support to read; nothing is emailed or texted from here.",
)
async def send_support_message(db: Database, actor: Account, wish: SupportMessageIn) -> SupportMessage:
    return await service.send_support_message(db, actor["userId"], wish.message)
