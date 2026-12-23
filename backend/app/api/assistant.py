from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response

from app.api import http as api_http
from app.api.methods import MethodsRoute
from app.api.session import resolve_auth
from app.core import json as codec
from app.core.db import db
from app.core.errors import fail
from app.domains.connector.mcp.oauth import consent, grants, request_validate
from app.domains.connector.mcp.oauth import revoke as revoke_mod
from app.domains.connector.service.flag import connector_off_response
from app.domains.connector.types import ConsentDecision

router = APIRouter(route_class=MethodsRoute)


def _off() -> Response | None:
    if connector_off_response() is not None:
        return Response(codec.dumps({"error": "connector_off"}), 404, media_type="application/json")
    return None


@router.api_route("/api/assistant/consent", methods=["GET", "POST"])
async def assistant_consent(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    if request.method == "GET":
        return await _assistant_consent_preview(request)
    return await _assistant_consent_act(request)


@router.get("/api/assistant/grants")
async def assistant_grants_list(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    return await _assistant_grants_list(request)


@router.post("/api/assistant/grants/revoke")
async def assistant_grant_revoke(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    return await _assistant_grant_revoke(request)


@router.post("/api/assistant/grants/revoke-all")
async def assistant_grants_revoke_all(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    return await _assistant_grants_revoke_all(request)


@router.api_route("/api/assistant/{subpath:path}", methods=["GET", "POST"])
async def assistant_unknown() -> Response:
    off = _off()
    if off is not None:
        return off
    return Response(b"", 404)


async def _assistant_consent_preview(request: Request) -> Response:
    rid = api_http.request_id(request)
    try:
        auth = await resolve_auth(request)
        if auth is None:
            raise fail.unauthorized()
        client_id = request_validate.form_dict(request_validate.parse_pairs(urlsplit(str(request.url)).query)).get("client_id")
        if not client_id:
            raise fail.bad_request("client_id is required.", {"reason": "invalid_request"})
        client = await grants.get_oauth_client(db, client_id)
        if client is None:
            raise fail.bad_request("Unknown assistant client.", {"reason": "invalid_client"})
        return api_http.reply({"data": client})
    except Exception as error:
        return api_http.error_reply(error, rid, "assistant.consent.preview.failed")


async def _assistant_consent_act(request: Request) -> Response:
    rid = api_http.request_id(request)
    try:
        if not api_http.is_same_origin(request):
            raise fail.forbidden("Cross-site request blocked.")
        auth = await resolve_auth(request)
        if auth is None:
            raise fail.unauthorized()
        api_http.require_same_site(request, json=True)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            raise fail.bad_request("Request body must be JSON.") from None
        if not isinstance(body, dict) or not body.get("clientId"):
            raise fail.bad_request("clientId is required.", {"reason": "invalid_request"})
        cookie = request.headers.get("cookie") or ""
        action = body.get("action")
        if action == "approve":
            decision: ConsentDecision = {"clientId": body["clientId"]}
            if "scope" in body:
                decision["scope"] = body["scope"]
            if "oauthQuery" in body:
                decision["oauthQuery"] = body["oauthQuery"]
            if "claims" in body:
                decision["claims"] = body["claims"]
            result = await consent.approve_assistant_consent(db, auth["actor"]["userId"], decision, cookie)
            return api_http.reply({"data": {"url": result["url"]}})
        if action == "deny":
            decision: ConsentDecision = {"clientId": body["clientId"]}
            if "oauthQuery" in body:
                decision["oauthQuery"] = body["oauthQuery"]
            result = await consent.deny_assistant_consent(db, auth["actor"]["userId"], decision)
            return api_http.reply({"data": {"url": result["url"]}})
        raise fail.bad_request("action must be approve or deny.", {"reason": "invalid_request"})
    except Exception as error:
        return api_http.error_reply(error, rid, "assistant.consent.failed")


async def _assistant_grants_list(request: Request) -> Response:
    rid = api_http.request_id(request)
    try:
        auth = await resolve_auth(request)
        if auth is None:
            raise fail.unauthorized()
        return api_http.reply({"data": {"grants": await grants.list_assistant_grants(db, auth["actor"]["userId"])}})
    except Exception as error:
        return api_http.error_reply(error, rid, "assistant.grants.failed")


async def _assistant_grant_revoke(request: Request) -> Response:
    rid = api_http.request_id(request)
    try:
        if not api_http.is_same_origin(request):
            raise fail.forbidden("Cross-site request blocked.")
        auth = await resolve_auth(request)
        if auth is None:
            raise fail.unauthorized()
        api_http.require_same_site(request, json=True)
        try:
            body = codec.loads(await request.body())
        except ValueError:
            raise fail.bad_request("Request body must be JSON.") from None
        if not isinstance(body, dict) or not body.get("clientId"):
            raise fail.bad_request("clientId is required.", {"reason": "invalid_request"})
        result = await revoke_mod.revoke_assistant_grant(db, auth["actor"]["userId"], body["clientId"])
        return api_http.reply({"data": {"revoked": result["revoked"]}})
    except Exception as error:
        return api_http.error_reply(error, rid, "assistant.grants.revoke.failed")


async def _assistant_grants_revoke_all(request: Request) -> Response:
    rid = api_http.request_id(request)
    try:
        if not api_http.is_same_origin(request):
            raise fail.forbidden("Cross-site request blocked.")
        auth = await resolve_auth(request)
        if auth is None:
            raise fail.unauthorized()
        api_http.require_same_site(request, json=True)
        result = await revoke_mod.revoke_all_assistant_grants(db, auth["actor"]["userId"])
        return api_http.reply({"data": {"revoked": result["revoked"]}})
    except Exception as error:
        return api_http.error_reply(error, rid, "assistant.grants.revokeAll.failed")
