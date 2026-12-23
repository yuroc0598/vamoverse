from __future__ import annotations

import re
from typing import TYPE_CHECKING

from fastapi import APIRouter, Request, Response

from app.api.http import error_reply, request_id, request_ip
from app.api.methods import MethodsRoute, head_passthrough
from app.api.session import current_actor
from app.core.db import db, maybe_one
from app.core.errors import fail
from app.core.log import logger
from app.domains.bookings.service.calendar import series_calendar
from app.domains.bookings.service.links import booking_url
from app.domains.bookings.service.queries import get_booking_detail
from app.domains.bookings.service.sweep import release_expired_holds
from app.domains.calendar.repo import feed as feed_repo
from app.domains.calendar.service.feed import feed_items, render_feed, resolve_feed_request
from app.domains.calendar.service.provider_feed import mark_provider_feed_served, resolve_provider_feed_request
from app.domains.events.service.family import get_registration_detail
from app.domains.events.service.links import registration_url
from app.domains.notifications.service.ics import event_invite, sessions_invite
from app.shared import access as gates

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import CalendarEntry

router = APIRouter(route_class=MethodsRoute)

PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow"}
PLAIN = {"Content-Type": "text/plain; charset=utf-8"}


@router.get("/api/calendar/{token}")
async def get_calendar_feed(request: Request, token: str) -> Response:
    rid = request_id(request)
    try:
        resolved = await resolve_feed_request(db, re.sub(r"\.ics\Z", "", token), request_ip(request))
        if resolved["status"] == "limited":
            return Response("Too many requests", 429, headers={"Retry-After": "3600", **PLAIN})
        if resolved["status"] == "missing":
            return Response("Not found", 404, headers=PLAIN)
        user = await maybe_one(db, feed_repo.FEED_USER, [resolved["userId"]])
        headers = {"content-type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=300"}
        ics = render_feed(await feed_items(db, resolved["userId"]), user["name"] if user else "Schedule")
        return Response(ics.encode(), 200, headers=headers)
    except Exception as error:
        return error_reply(error, rid, "calendar.feed_failed")


@router.get("/api/calendar/provider/{token}")
@head_passthrough
async def get_provider_feed(request: Request, token: str) -> Response:
    try:
        resolved = await resolve_provider_feed_request(db, token, request_ip(request))
        if resolved["status"] == "limited":
            return Response("Too many requests", 429, headers={**PRIVATE_HEADERS, **PLAIN, "Retry-After": "3600"})
        if resolved["status"] == "missing":
            return Response("Not found", 404, headers={**PRIVATE_HEADERS, **PLAIN})
        headers = {**PRIVATE_HEADERS, "Content-Type": "text/calendar; charset=utf-8"}
        if request.method == "HEAD":
            return Response(None, 200, headers=headers)
        ics = render_feed(await feed_items(db, resolved["userId"]), "Tennis")
        response = Response(ics.encode(), 200, headers=headers)
        if not await mark_provider_feed_served(db, resolved["hash"], resolved["userId"]):
            return Response("Not found", 404, headers={**PRIVATE_HEADERS, **PLAIN})
        return response
    except Exception:
        logger.error("calendar.provider_feed_failed")
        return Response("Calendar feed unavailable", 500, headers={**PRIVATE_HEADERS, **PLAIN})


async def _actor(request: Request) -> Actor:
    actor = await current_actor(request)
    if actor is None:
        raise fail.unauthorized()
    return actor


@router.get("/api/bookings/{id}/calendar")
async def get_booking_calendar(request: Request, id: str) -> Response:
    rid = request_id(request)
    try:
        actor = await _actor(request)
        gates.need_user(actor)
        await release_expired_holds(db)
        detail = await get_booking_detail(db, actor, id, request.query_params.get("t"))
        cancelled = detail["booking"]["status"] in ("cancelled", "late_cancelled", "declined", "expired")
        items: list[CalendarEntry] | None = None if cancelled else await series_calendar(detail["booking"])
        ics = sessions_invite(
            items if items else [{"session": detail["session"], "uid": detail["booking"]["id"], "url": booking_url(detail["booking"]["id"])}],
            cancelled,
        )
        headers = {"content-type": "text/calendar; charset=utf-8", "content-disposition": f'attachment; filename="vamoverse-{id[-8:]}.ics"'}
        return Response(ics.encode(), 200, headers=headers)
    except Exception as error:
        return error_reply(error, rid, "bookings.calendar_failed")


@router.get("/api/registrations/{id}/calendar")
async def get_registration_calendar(request: Request, id: str) -> Response:
    rid = request_id(request)
    try:
        actor = await _actor(request)
        gates.need_user(actor)
        await release_expired_holds(db)
        d = await get_registration_detail(db, actor, id, request.query_params.get("t"))
        host = (d["hosts"] or [{}])[0]
        ics = event_invite(
            {
                "id": d["event"]["id"],
                "title": d["event"]["title"],
                "organizer": host.get("name") or "Vamoverse",
                "location": d["event"]["locationName"],
                "url": registration_url(id),
            },
            d["days"],
            uid=id,
            cancelled=d["registration"]["status"] in ("cancelled", "withdrawn", "expired", "declined"),
        )
        headers = {"content-type": "text/calendar; charset=utf-8", "content-disposition": f'attachment; filename="vamoverse-{id[-8:]}.ics"'}
        return Response(ics.encode(), 200, headers=headers)
    except Exception as error:
        return error_reply(error, rid, "registrations.calendar_failed")
