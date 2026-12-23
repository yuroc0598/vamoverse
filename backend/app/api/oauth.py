from __future__ import annotations

from urllib.parse import quote as url_quote
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response

from app.api.http import head_response, reply
from app.api.methods import MethodsRoute, head_passthrough
from app.api.session import resolve_auth
from app.core import json as codec
from app.core import settings
from app.core.db import db
from app.domains.connector.mcp.oauth import authorize as oauth_authorize
from app.domains.connector.mcp.oauth import clients, config, instance, request_validate, token_info, users
from app.domains.connector.mcp.oauth import token as token_grants
from app.domains.connector.mcp.oauth.error_page import render_error_page
from app.domains.connector.mcp.oauth.instance import OAuthError, rate_limit_failure, rate_limited
from app.domains.connector.service.flag import connector_off_response

router = APIRouter(route_class=MethodsRoute)

_OAUTH_GET_404 = ("oauth2/register", "oauth2/introspect", "oauth2/revoke")


def _origin_of(value: str) -> tuple[str, str, int | None] | None:
    try:
        parts = urlsplit(value.strip())
    except ValueError:
        return None
    if not parts.scheme or not parts.hostname:
        return None
    scheme = parts.scheme.lower()
    try:
        port = parts.port
    except ValueError:
        return None
    if port is None:
        port = 443 if scheme == "https" else 80 if scheme == "http" else None
    return (scheme, parts.hostname.lower(), port)


def _origin_guard(request: Request) -> Response | None:
    if request.method in ("GET", "HEAD", "OPTIONS") or request.headers.get("cookie") is None:
        return None
    presented = request.headers.get("origin") or request.headers.get("referer") or ""
    if not presented or presented == "null":
        return reply({"message": "Missing or null Origin", "code": "MISSING_OR_NULL_ORIGIN"}, 403)
    if _origin_of(presented) != _origin_of(settings.app_url()):
        return reply({"message": "Invalid origin", "code": "INVALID_ORIGIN"}, 403)
    return None


def _not_found() -> Response:
    return Response(b"", 404)


def _oauth_error(failure: OAuthError) -> Response:
    if failure.error == "rate_limited":
        return reply({"message": failure.description}, 429, {"X-Retry-After": failure.headers.get("X-Retry-After", "60")})
    return reply(failure.body(), failure.status, dict(failure.headers))


def _off() -> Response | None:
    if connector_off_response() is not None:
        return reply({"error": "connector_off"}, 404)
    return None


def _limited(bucket: str, key: str, window: int, limit: int) -> Response | None:
    if rate_limited(key, bucket, window, limit):
        return _oauth_error(rate_limit_failure(key, bucket, window))
    return None


async def _authorize_request(request: Request) -> Response:
    bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
    hit = _limited(bucket, "oauth2/authorize", config.AUTHORIZE_WINDOW_SECONDS, config.AUTHORIZE_MAX)
    if hit is not None:
        return hit
    if request.method == "POST":
        content_type = request_validate.content_type_of(request.headers)
        raw = (await request.body()).decode("utf-8", errors="replace")
        if request.headers.get("content-type") is None:
            if raw:
                return reply(request_validate.required_media(request_validate.FORM_MEDIA), 415)
        elif not request_validate.is_form_media(content_type):
            return reply(request_validate.unsupported_media(content_type, request_validate.FORM_MEDIA), 415)
        pairs = request_validate.parse_pairs(raw)
    else:
        pairs = request_validate.parse_pairs(urlsplit(str(request.url)).query)
    url = await oauth_authorize.authorize(db, pairs, request.headers.get("cookie") or "")
    if request_validate.wants_json_response(request.headers):
        return reply({"redirect": True, "url": url})
    return Response(b"", 302, {"location": url, "content-type": "application/json"})


async def _token_request(request: Request) -> Response:
    bucket = request_validate.rate_bucket(None, shared=True)
    content_type = request_validate.content_type_of(request.headers)
    raw = (await request.body()).decode("utf-8", errors="replace")
    if request.headers.get("content-type") is not None and not request_validate.is_form_media(content_type):
        hit = _limited(bucket, "oauth2/token", config.TOKEN_WINDOW_SECONDS, config.TOKEN_MAX)
        if hit is not None:
            return hit
        return reply(request_validate.unsupported_media(content_type, request_validate.FORM_MEDIA), 415)
    pairs = request_validate.parse_pairs(raw)
    body = request_validate.form_dict(pairs)
    authorization = request.headers.get("authorization")
    try:
        gated = await token_grants.token_grant_with_assistant_gate(db, pairs, body, authorization, bucket)
        if gated is None:
            request_validate.validate_token_body(body)
            gated = await token_grants.token_endpoint(db, body, authorization, bucket, pairs)
    except OAuthError as failure:
        return _oauth_error(failure)
    return reply(gated)


async def _register_request(request: Request) -> Response:
    content_type = request_validate.content_type_of(request.headers)
    raw = await request.body()
    if request.headers.get("content-type") is None:
        if raw:
            bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
            hit = _limited(bucket, "oauth2/register", config.DCR_REGISTER_WINDOW_SECONDS, config.DCR_REGISTER_MAX)
            if hit is not None:
                return hit
            return reply(request_validate.required_media(request_validate.JSON_MEDIA), 415)
        body = None
    else:
        if "application/json" not in content_type.lower():
            bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
            hit = _limited(bucket, "oauth2/register", config.DCR_REGISTER_WINDOW_SECONDS, config.DCR_REGISTER_MAX)
            if hit is not None:
                return hit
            return reply(request_validate.unsupported_media(content_type, request_validate.JSON_MEDIA), 415)
        try:
            body = codec.loads(raw)
        except ValueError:
            return reply({"message": "Invalid JSON in request body", "code": "BAD_REQUEST"}, 400)
    try:
        status, answer = await clients.register_client(db, body, request_validate.rate_bucket(request.headers.get("x-forwarded-for")))
    except OAuthError as failure:
        return _oauth_error(failure)
    return reply(answer, status)


async def _form_pairs_or_415(request: Request, bucket: str, key: str, window: int, limit: int) -> tuple[list[tuple[str, str]] | None, Response | None]:
    content_type = request_validate.content_type_of(request.headers)
    raw = (await request.body()).decode("utf-8", errors="replace")
    if request.headers.get("content-type") is None:
        if raw:
            hit = _limited(bucket, key, window, limit)
            if hit is not None:
                return None, hit
            return None, reply(request_validate.required_media(request_validate.FORM_MEDIA), 415)
    elif not request_validate.is_form_media(content_type):
        hit = _limited(bucket, key, window, limit)
        if hit is not None:
            return None, hit
        return None, reply(request_validate.unsupported_media(content_type, request_validate.FORM_MEDIA), 415)
    return request_validate.parse_pairs(raw), None


async def _introspect_request(request: Request) -> Response:
    bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
    pairs, error = await _form_pairs_or_415(request, bucket, "oauth2/introspect", config.INTROSPECT_WINDOW_SECONDS, config.INTROSPECT_MAX)
    if error is not None or pairs is None:
        return error if error is not None else Response(b"", 500)
    body = request_validate.form_dict(pairs)
    try:
        request_validate.validate_client_body(body, token_required=True)
        return reply(await token_info.introspect(db, body, request.headers.get("authorization"), bucket, pairs))
    except OAuthError as failure:
        return _oauth_error(failure)


async def _revoke_request(request: Request) -> Response:
    bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
    pairs, error = await _form_pairs_or_415(request, bucket, "oauth2/revoke", config.REVOKE_WINDOW_SECONDS, config.REVOKE_MAX)
    if error is not None or pairs is None:
        return error if error is not None else Response(b"", 500)
    body = request_validate.form_dict(pairs)
    try:
        request_validate.validate_client_body(body, token_required=True)
        await token_info.revoke_token(db, body, request.headers.get("authorization"), bucket, pairs)
    except OAuthError as failure:
        return _oauth_error(failure)
    return Response(b"", 200)


async def _userinfo_request(request: Request) -> Response:
    bucket = request_validate.rate_bucket(request.headers.get("x-forwarded-for"))
    body_token: str | None = None
    if request.method == "POST":
        pairs, error = await _form_pairs_or_415(request, bucket, "oauth2/userinfo", config.USERINFO_WINDOW_SECONDS, config.USERINFO_MAX)
        if error is not None or pairs is None:
            return error if error is not None else Response(b"", 500)
        body = request_validate.form_dict(pairs)
        try:
            request_validate.validate_userinfo_body(body)
        except OAuthError as failure:
            return _oauth_error(failure)
        raw_token = body.get("access_token")
        body_token = raw_token if isinstance(raw_token, str) and raw_token else None
    try:
        claims = await token_info.userinfo(db, request.headers.get("authorization"), body_token, bucket)
    except OAuthError as failure:
        return _oauth_error(failure)
    return reply(claims)


async def _metadata_request(_request: Request) -> Response:
    return Response(
        codec.dumps(instance.discovery_metadata()),
        200,
        headers={"Cache-Control": "public, max-age=15, stale-while-revalidate=15, stale-if-error=86400"},
        media_type="application/json",
    )


async def _error_request(request: Request) -> Response:
    query = request_validate.form_dict(request_validate.parse_pairs(urlsplit(str(request.url)).query))
    error = query.get("error")
    description = query.get("error_description")
    page = render_error_page(error if isinstance(error, str) else None, description if isinstance(description, str) else None)
    return Response(page.encode("utf-8"), 200, headers={"content-type": "text/html"})


async def _login_request(request: Request) -> Response:
    query = urlsplit(str(request.url)).query
    authorize_url = f"{settings.app_url()}{config.OAUTH_BASE_PATH}/oauth2/authorize"
    if query:
        authorize_url = f"{authorize_url}?{query}"
    auth = await resolve_auth(request)
    if auth is None:
        target = f"{config.OAUTH_BASE_PATH}/oauth2/authorize?{query}" if query else f"{config.OAUTH_BASE_PATH}/oauth2/authorize"
        return Response(b"", 307, {"location": f"{settings.app_url()}/login?next={url_quote(target, safe='')}"})
    actor = auth["actor"]
    await users.ensure_oauth_user(db, {"id": actor["userId"], "email": actor["email"], "name": actor["displayName"]})
    session = await users.create_oauth_login_session(actor["userId"])
    return Response(b"", 307, {"location": authorize_url, "set-cookie": users.oauth_session_cookie(str(session["token"]))})


_OAUTH_DISPATCH = {
    "oauth2/authorize": _authorize_request,
    "oauth2/register": _register_request,
    "oauth2/introspect": _introspect_request,
    "oauth2/revoke": _revoke_request,
    "oauth2/userinfo": _userinfo_request,
    "error": _error_request,
}


@router.get("/api/oauth/login")
async def oauth_login(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    return await _login_request(request)


@router.post("/api/oauth/oauth2/token")
async def oauth_token(request: Request) -> Response:
    off = _off()
    if off is not None:
        return off
    guarded = _origin_guard(request)
    if guarded is not None:
        return guarded
    response = await _token_request(request)
    response.headers["cache-control"] = "no-store"
    return response


@router.api_route("/api/oauth/{subpath:path}", methods=["GET", "POST"])
@head_passthrough
async def oauth_dispatch(request: Request, subpath: str) -> Response:
    off = _off()
    if request.method == "HEAD":
        if subpath == ".well-known/oauth-authorization-server" and off is None:
            return head_response(await _metadata_request(request))
        return head_response(off) if off is not None else _not_found()
    if off is not None:
        return off
    guarded = _origin_guard(request)
    if guarded is not None:
        return guarded
    if subpath == ".well-known/oauth-authorization-server":
        if request.method != "GET":
            return Response(b"", 405, {"Allow": "GET, HEAD"})
        return await _metadata_request(request)
    handler = _OAUTH_DISPATCH.get(subpath)
    if handler is None:
        return _not_found()
    if request.method == "GET" and subpath in _OAUTH_GET_404:
        return _not_found()
    if request.method == "POST" and subpath == "error":
        return _not_found()
    response = await handler(request)
    if subpath in ("oauth2/register", "oauth2/introspect", "oauth2/userinfo"):
        response.headers["cache-control"] = "no-store"
    return response


@router.api_route("/api/oauth", methods=["GET", "POST"])
@head_passthrough
async def oauth_bare(request: Request) -> Response:
    off = _off()
    if off is not None:
        return head_response(off) if request.method == "HEAD" else off
    return _not_found()
