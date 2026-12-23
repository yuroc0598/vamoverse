from __future__ import annotations

from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response
from starlette.datastructures import Headers

from app.api.methods import MethodsRoute
from app.core import json as codec
from app.core import settings
from app.core.db import db
from app.core.errors import AppError
from app.domains.accounts.service.accounts import load_actor
from app.domains.connector.mcp import audit, protocol
from app.domains.connector.mcp import auth as mcp_auth
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.oauth.tokens import oauth_token_source
from app.domains.connector.mcp.tools.catalog import (
    register_all_tools,
)
from app.domains.connector.service.flag import connector_off_response

if TYPE_CHECKING:
    from app.domains.connector.types import VerifiedToken
from app.domains.connector.types import McpToolDeps

router = APIRouter(route_class=MethodsRoute)

MCP_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp"

server_registry: dict[str, Any] = {}


def _deps() -> McpToolDeps:
    return {"db": db, "draftSecret": settings.secret("MCP_DRAFT_SECRET")}


register_all_tools(server_registry)


def _origin_of(url: str) -> str:
    parts = urlsplit(url)
    host = parts.hostname or ""
    port = parts.port
    default = (parts.scheme == "https" and port == 443) or (parts.scheme == "http" and port == 80)
    suffix = "" if port is None or default else f":{port}"
    return f"{parts.scheme}://{host}{suffix}"


def _public_origin(headers: Headers, url: str) -> str:
    forwarded_host = headers.get("x-forwarded-host")
    if forwarded_host:
        host = forwarded_host.split(",")[0].strip()
        proto = (headers.get("x-forwarded-proto") or "").split(",")[0].strip() or "https"
        return f"{proto}://{host}"
    forwarded = headers.get("forwarded")
    if forwarded:
        found: dict[str, str] = {}
        for pair in forwarded.split(",")[0].split(";"):
            halves = pair.split("=")
            key = halves[0].strip().lower()
            value = halves[1].strip().lower() if len(halves) > 1 else ""
            if key in ("host", "proto") and value:
                found[key] = value.strip('"')
        if found.get("host"):
            return f"{found.get('proto') or 'https'}://{found['host']}"
    return _origin_of(url)


def _auth_failed(request: Request, error: str, description: str, status: int) -> Response:
    metadata_url = f"{_public_origin(request.headers, str(request.url))}{MCP_RESOURCE_METADATA_PATH}"
    challenge = f'Bearer error="{error}", error_description="{description}", scope="read", resource_metadata="{metadata_url}"'
    return Response(
        codec.dumps({"error": error, "error_description": description}),
        status,
        {"WWW-Authenticate": challenge},
        media_type="application/json",
    )


def _bearer_of(request: Request) -> str | None:
    header = request.headers.get("authorization")
    if not header:
        return None
    parts = header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1] or None


async def _verified_or_401(request: Request) -> VerifiedToken | Response:
    token = _bearer_of(request)
    verified = await mcp_auth.verify_token(db, token, oauth_token_source(db)) if token else None
    if verified is None:
        return _auth_failed(request, "invalid_token", "No authorization provided", 401)
    if "read" not in verified["scopes"]:
        return _auth_failed(request, "insufficient_scope", "Insufficient scope", 403)
    return verified


async def _guarded(verified: VerifiedToken) -> Response | None:
    actor = await load_actor(db, verified["userId"])
    if actor is None:
        await audit.log_mcp_audit(db, user_id=verified["userId"], tool="mcp", command="auth", status="denied", error_reason="unknown_actor")
        return protocol.json_rpc(403, {"error": "unknown_actor"})
    try:
        await mcp_auth.assert_adult_mcp_actor(db, actor)
    except AppError:
        await audit.log_mcp_audit(db, user_id=actor["userId"], tool="mcp", command="auth", status="denied", error_reason=mcp_auth.MINOR_CONSENT_REQUIRED)
        return protocol.json_rpc(403, {"error": mcp_auth.MINOR_CONSENT_REQUIRED})
    return None


async def _mcp_request(request: Request) -> Response:
    if connector_off_response() is not None:
        return protocol.json_rpc(404, {"error": "connector_off"})
    if request.method in ("GET", "DELETE"):
        checked = await _verified_or_401(request)
        if isinstance(checked, Response):
            return checked
        denied = await _guarded(checked)
        if denied is not None:
            return denied
        return Response(
            codec.dumps(protocol.rpc_error(-32000, "Method not allowed.", None)),
            405,
            headers={"Allow": "POST"},
            media_type="application/json",
        )
    checked = await _verified_or_401(request)
    if isinstance(checked, Response):
        return checked
    denied = await _guarded(checked)
    if denied is not None:
        return denied
    return await protocol.handle_post(server_registry, _deps(), request.headers.get("content-type"), await request.body(), checked, _bearer_of(request) or "")


@router.api_route("/api/mcp", methods=["POST", "GET", "DELETE"])
@router.api_route("/api/mcp/{transport}", methods=["POST", "GET"])
async def mcp(request: Request) -> Response:
    return await _mcp_request(request)


def _protected_headers() -> dict[str, str]:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Max-Age": "86400",
        "Cache-Control": "max-age=3600",
    }


@router.get("/.well-known/oauth-protected-resource/api/mcp")
async def protected_resource(request: Request) -> Response:
    if connector_off_response() is not None:
        return Response(codec.dumps({"error": "connector_off"}), 404, media_type="application/json")
    parts = urlsplit(str(request.url))
    path = parts.path
    if path.startswith("/.well-known/"):
        rest = path[len("/.well-known/") :]
        slash = rest.find("/")
        path = rest[slash:] if slash >= 0 else "/"
    resource = _public_origin(request.headers, str(request.url)) + path
    if parts.query:
        resource += f"?{parts.query}"
    return Response(
        codec.dumps({"resource": resource, "authorization_servers": [config.oauth_issuer()]}),
        200,
        headers=_protected_headers(),
        media_type="application/json",
    )
