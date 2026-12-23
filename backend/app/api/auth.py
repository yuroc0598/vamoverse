from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Request

from app.api.http import error_reply, reply, request_id, require_dev_request, require_same_site
from app.api.methods import MethodsRoute
from app.api.web_session import drop_web_session, keep_web_session, web_cookie_name
from app.core import json as codec
from app.core.db import db
from app.core.errors import fail
from app.core.fields import EMAIL
from app.core.ids import new_id
from app.core.text import trim
from app.domains.accounts.service.accounts import ensure_actor, find_user_id_by_contact
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.sessions import revoke_session
from app.domains.accounts.service.sign_in import dev_prepare, dev_session
from app.domains.accounts.service.token_actor import auth_for_token
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Identity

router = APIRouter(route_class=MethodsRoute)

_EMAIL = re.compile(EMAIL)


@router.post("/api/auth/signout")
async def signout(request: Request) -> Any:
    rid = request_id(request)
    try:
        require_same_site(request)
        token = request.cookies.get(web_cookie_name())
        given = request.headers.get("x-vamo-session-boundary")
        if given is not None:
            found = await auth_for_token(db, token) if token else None
            if found and not chat_boundary_matches(found["authSessionKey"], given):
                raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})
            if token:
                await revoke_session(db, token)
            return reply({"data": {"ok": True}})
        if token:
            await revoke_session(db, token)
        response = reply({"data": {"ok": True}})
        drop_web_session(response)
        return response
    except Exception as error:
        return error_reply(error, rid, "auth.signout_failed")


@router.post("/api/auth/dev")
async def dev(request: Request) -> Any:
    rid = request_id(request)
    try:
        require_dev_request(request)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            body = {}
        parsed = _parse_dev_body(body)
        if parsed is None:
            raise fail.bad_request("Enter a valid email or phone number.")
        contact = {"email": parsed["email"]} if "email" in parsed else {"phone": normalize_phone(parsed["phone"])}
        user_id = await find_user_id_by_contact(db, contact=contact) or new_id("usr")
        identity: Identity = {"id": user_id, "name": parsed.get("name"), "phoneConfirmed": "phone" in parsed}
        if "email" in parsed:
            identity["email"] = parsed["email"]
        else:
            identity["phone"] = normalize_phone(parsed["phone"])
        actor = await ensure_actor(db, identity)
        if parsed["verify"] and (not actor["phoneVerified"] or actor["next"] == "setPassword" or actor["needsRatingOrTier"]):
            await dev_prepare(db, user_id)
        session = await dev_session(db, user_id, "app", parsed["ttlSeconds"])
        response = reply({"data": {"ok": True, **session}})
        keep_web_session(response, await dev_session(db, user_id, "web", parsed["ttlSeconds"]))
        return response
    except Exception as error:
        return error_reply(error, rid, "auth.dev_failed")


def _parse_dev_body(body: Any) -> dict[str, Any] | None:
    if not isinstance(body, dict):
        return None
    name = body.get("name")
    if name is not None and (not isinstance(name, str) or len(trim(name)) > 80):
        return None
    verify = body.get("verify")
    if verify is None:
        verify = True
    elif not isinstance(verify, bool):
        return None
    ttl = body.get("ttlSeconds")
    if ttl is None:
        pass
    elif not isinstance(ttl, int) or isinstance(ttl, bool) or ttl < 5 or ttl > 60 * 60 * 24 * 30:
        return None
    parsed: dict[str, Any] = {"verify": verify, "ttlSeconds": ttl}
    if name is not None:
        parsed["name"] = trim(name)
    if isinstance(body.get("email"), str) and _EMAIL.match(body["email"]):
        return {**parsed, "email": body["email"]}
    if isinstance(body.get("phone"), str) and 7 <= len(trim(body["phone"])) <= 32:
        return {**parsed, "phone": trim(body["phone"])}
    return None
