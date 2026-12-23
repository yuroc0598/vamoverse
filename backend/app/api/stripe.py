from fastapi import APIRouter, Request, Response

from app.api.http import reply
from app.api.methods import MethodsRoute
from app.core.db import db
from app.core.log import logger
from app.domains.payments.service.processor import get_processor
from app.domains.settlement.service.settlement import apply_processor_event

router = APIRouter(route_class=MethodsRoute)


@router.post("/api/webhooks/stripe")
async def stripe_webhook(request: Request) -> Response:
    processor = await get_processor()
    if processor.name != "stripe":
        return reply({"error": "Not found"}, 404)
    try:
        parsed = await processor.parse_webhook(await request.body(), request.headers.get("stripe-signature"))
    except Exception as error:
        logger.warn("stripe.webhook_rejected", {"error": error})
        return reply({"error": "Invalid signature"}, 400)
    try:
        result = await apply_processor_event(db, parsed["eventId"], parsed["event"], "stripe")
        return reply({"received": True, "result": result})
    except Exception as error:
        logger.error("stripe.webhook_failed", {"eventId": parsed["eventId"], "type": parsed["event"].get("type"), "error": error})
        return reply({"error": "Processing failed"}, 500)
