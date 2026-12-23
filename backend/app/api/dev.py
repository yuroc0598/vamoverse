from __future__ import annotations

import re

from fastapi import APIRouter, Request, Response

from app.api.dev_requests import count_dev_requests
from app.api.http import error_reply, reply, request_id, require_dev_request
from app.api.methods import MethodsRoute
from app.core import json as codec
from app.core.db import db, maybe_one
from app.core.errors import fail
from app.core.fields import EMAIL
from app.core.text import trim
from app.domains.accounts.service.accounts import find_user_id_by_contact, load_actor
from app.domains.accounts.service.contact import normalize_phone

router = APIRouter(route_class=MethodsRoute)

_EMAIL = re.compile(EMAIL)


@router.post("/api/dev/next")
async def dev_next(request: Request) -> Response:
    rid = request_id(request)
    try:
        require_dev_request(request)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            body = {}
        if (
            not isinstance(body, dict)
            or not isinstance(body.get("email"), str)
            or not _EMAIL.match(body["email"])
            or body.get("next") not in ("setPassword", "setup")
        ):
            raise fail.bad_request("Send an email and next: setPassword or setup.")
        user_id = await find_user_id_by_contact(db, contact={"email": body["email"]})
        if user_id is None:
            raise fail.not_found("Account")
        column = "password_set_at" if body["next"] == "setPassword" else "onboarded_at"
        if column == "password_set_at":
            await db.query("UPDATE users SET password_set_at = NULL, updated_at = now() WHERE id = $1", [user_id])
        else:
            await db.query("UPDATE users SET onboarded_at = NULL, updated_at = now() WHERE id = $1", [user_id])
        actor = await load_actor(db, user_id)
        assert actor is not None
        return reply({"data": {"ok": True, "next": actor["next"]}})
    except Exception as error:
        return error_reply(error, rid, "dev.next_failed")


@router.post("/api/dev/refreshes")
async def dev_refreshes(request: Request) -> Response:
    rid = request_id(request)
    try:
        require_dev_request(request)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            body = {}
        if not isinstance(body, dict) or not isinstance(body.get("email"), str) or not _EMAIL.match(body["email"]):
            raise fail.bad_request("Send an email.")
        user_id = await find_user_id_by_contact(db, contact={"email": body["email"]})
        if user_id is None:
            raise fail.not_found("Account")
        row = await maybe_one(db, "SELECT count FROM rate_limits WHERE key = $1", [f"dev-refresh:{user_id}"])
        return reply({"data": {"count": row["count"] if row else 0}})
    except Exception as error:
        return error_reply(error, rid, "dev.refreshes_failed")


@router.post("/api/dev/requests")
async def dev_requests(request: Request) -> Response:
    rid = request_id(request)
    try:
        require_dev_request(request)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            body = {}
        seconds = body.get("seconds") if isinstance(body, dict) else None
        if not isinstance(seconds, int) or isinstance(seconds, bool) or seconds < 1 or seconds > 600:
            raise fail.bad_request("Send an email or phone, and seconds from 1 to 600.")
        contact: dict[str, str | None] | None = None
        if isinstance(body.get("email"), str) and _EMAIL.match(body["email"]):
            contact = {"email": body["email"]}
        elif isinstance(body.get("phone"), str) and 7 <= len(trim(body["phone"])) <= 32:
            contact = {"phone": normalize_phone(trim(body["phone"]))}
        if contact is None:
            raise fail.bad_request("Send an email or phone, and seconds from 1 to 600.")
        user_id = await find_user_id_by_contact(db, contact=contact)
        if user_id is None:
            raise fail.not_found("Account")
        return reply({"data": {"count": count_dev_requests(request, user_id, seconds)}})
    except Exception as error:
        return error_reply(error, rid, "dev.requests_failed")
