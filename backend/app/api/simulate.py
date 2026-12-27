from fastapi import APIRouter, Request, Response

from app.api.http import error_reply, is_same_origin, reply, request_id
from app.api.methods import MethodsRoute
from app.core import json as codec
from app.core.db import db
from app.core.errors import fail
from app.domains.settlement.service.simulator import simulate

router = APIRouter(route_class=MethodsRoute)

ACTIONS = ("checkout", "connect", "subscribe", "cancel_subscription", "manage_card")


@router.post("/api/dev/simulate")
async def dev_simulate(request: Request) -> Response:
    rid = request_id(request)
    try:
        if not is_same_origin(request):
            raise fail.forbidden()
        try:
            body = codec.loads(await request.body())
        except ValueError:
            body = {}
        action = body.get("action") if isinstance(body, dict) else None
        target_id = body.get("id") if isinstance(body, dict) else None
        if action not in ACTIONS or not isinstance(target_id, str) or not target_id:
            raise fail.bad_request("Invalid simulation")
        return reply({"data": {"redirect": await simulate(db, action, target_id)}})
    except Exception as error:
        return error_reply(error, rid, "dev.simulate_failed")
