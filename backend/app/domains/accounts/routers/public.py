from typing import Annotated

from fastapi import APIRouter, Path, Request

from app.api.caller import CallerDep
from app.api.deps import Database
from app.api.route import ApiRoute
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.routers import service_call
from app.domains.accounts.service import share as share_service
from app.domains.accounts.types import PublicPerson

router = APIRouter(prefix="/public", tags=["public"], route_class=ApiRoute)

Code = Annotated[str, Path(description="A profile address from a link, code or text.")]


@router.get("/people/{code}", summary="A profile from its shared address. No sign-in needed; hidden lines stay hidden.")
async def get_public_person(request: Request, db: Database, who: CallerDep, code: Code) -> PublicPerson:
    ip = request.client.host if request.client else "unknown"
    await enforce_rate_limit(db, f"public.person:{ip}", 120, 60)
    reader = who.actor["userId"] if who.actor else ""
    return await service_call(share_service.public_person(db, code, reader))
