from typing import Literal

from fastapi import APIRouter, Request, Response

from app.api.methods import MethodsRoute
from app.core.db import db
from app.domains.calendar_sync.service import oauth

router = APIRouter(route_class=MethodsRoute)


@router.get("/api/calendar/oauth/{provider}/callback")
async def calendar_oauth_callback(request: Request, provider: Literal["google", "outlook"]) -> Response:
    return Response(b"", 303, {"location": await oauth.handle_callback(db, provider, request.query_params)})
