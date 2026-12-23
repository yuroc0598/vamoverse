from fastapi import APIRouter, Request, status

from app.api.deps import SAME_PAGE, Account, Database
from app.api.once import ONCE
from app.api.route import ONLY_READS, QuietRoute
from app.domains.connections.schemas import QrCode
from app.domains.connections.service import qr as qr_service
from app.domains.connections.types import Mine, Preview, Submit

router = APIRouter(prefix="/qr", tags=["qr"], route_class=QuietRoute)


@router.get("", dependencies=[SAME_PAGE], summary="Get your shareable QR: a code and its /q/ link.")
async def get_my_qr(db: Database, actor: Account) -> Mine:
    return await qr_service.mine_qr(db, actor)


@router.post("/resolve", dependencies=[SAME_PAGE], openapi_extra=ONLY_READS, summary="Preview whose adult QR link this is, without requesting anything.")
async def resolve_qr(db: Database, actor: Account, scanned: QrCode) -> Preview:
    return await qr_service.resolve_qr(db, actor, scanned.code)


@router.post(
    "/connect", dependencies=[SAME_PAGE, ONCE], status_code=status.HTTP_201_CREATED, summary="Send a connection request to the adult who shared the QR link."
)
async def connect_by_qr(request: Request, actor: Account, scanned: QrCode) -> Submit:
    answer = await qr_service.connect_by_qr(actor, scanned.code)
    request.state.queues_nothing = answer.get("state") != "sent"
    return answer
