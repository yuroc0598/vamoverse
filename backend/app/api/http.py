import hashlib
import hmac
import re
from collections.abc import Iterable, Mapping
from typing import Any, NamedTuple
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Request, Response

from app.core import json as codec
from app.core import settings
from app.core.errors import AppError, fail
from app.core.log import logger
from app.core.text import trim
from app.shared.activity import is_uuid

LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1", "localhost"}
INTERNAL = {"error": {"code": "internal", "message": "Something went wrong. Please try again."}}


def reply(value: Any, status: int = 200, headers: dict[str, str] | None = None) -> Response:
    return Response(codec.dumps(value), status, media_type="application/json", headers=headers)


def request_id(request: Request) -> str:
    if not hasattr(request.state, "request_id"):
        sent = request.headers.get("x-request-id")
        request.state.request_id = sent.lower() if sent and is_uuid(sent) else str(uuid4())
    return request.state.request_id


class Visitor(NamedTuple):
    ip: str | None
    host: str


def visitor_of_website(request: Request) -> Visitor | None:
    visitor, _, proof = request.headers.get("x-vamo-visitor", "").rpartition(" ")
    if not visitor:
        return None
    expected = hmac.new(settings.secret("INTERNAL_SECRET").encode(), visitor.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(proof.encode(), expected.encode()):
        return None
    ip, _, host = visitor.partition(" ")
    return Visitor(None if ip == "-" else ip, host)


def request_ip(request: Request) -> str | None:
    if visitor := visitor_of_website(request):
        return visitor.ip
    forwarded = request.headers.get("x-forwarded-for")
    return request.headers.get("x-real-ip") or (trim(forwarded.split(",")[-1]) if forwarded else None) or None


def is_same_origin(request: Request) -> bool:
    origin = request.headers.get("origin")
    if not origin:
        return True
    visitor = visitor_of_website(request)
    here = visitor.host if visitor else request.headers.get("x-forwarded-host") or request.headers.get("host")
    return urlsplit(origin).netloc in (here, urlsplit(settings.app_url()).netloc)


def require_same_site(request: Request, *, json: bool = False) -> None:
    ours = is_same_origin(request) if request.headers.get("origin") else request.headers.get("sec-fetch-site") == "same-origin"
    if not ours or (json and not request.headers.get("content-type", "").lower().startswith("application/json")):
        raise fail.forbidden("Cross-site request blocked.")


def from_website(request: Request) -> bool:
    key = request.headers.get("x-vamo-internal-key")
    return key is not None and hmac.compare_digest(key.encode(), settings.secret("INTERNAL_SECRET").encode())


def require_website(request: Request) -> None:
    if not from_website(request):
        raise fail.not_found("Page")


def error_reply(error: BaseException, rid: str, event: str, failure: Mapping[str, Any] = INTERNAL) -> Response:
    if isinstance(error, AppError):
        return reply(error.body(), error.status)
    logger.error(event, {"requestId": rid, "error": error})
    return reply(failure, 500)


def _host_name(host: str) -> str:
    return host[1 : host.index("]")] if host.startswith("[") else re.sub(r":\d+$", "", host)


def _from_this_machine(request: Request) -> bool:
    callers = [part for part in (trim(part) for part in request.headers.get("x-forwarded-for", "").split(",")) if part]
    return _host_name(request.headers.get("host", "")) in LOOPBACK and all(caller in LOOPBACK for caller in callers)


def require_dev_request(request: Request) -> None:
    key = settings.dev_key()
    allowed = hmac.compare_digest(request.headers.get("x-vamo-dev-key", "").encode(), key.encode()) if key else _from_this_machine(request)
    if not settings.dev_tools_enabled() or not is_same_origin(request) or not allowed:
        raise fail.not_found("Page")


def head_response(response: Response) -> Response:
    headers = {key: value for key, value in response.headers.items() if key.lower() != "content-length"}
    return Response(None, response.status_code, headers)


def mark_private(response: Response, vary: Iterable[str]) -> None:
    have = [part for part in (trim(part) for part in response.headers.get("cache-control", "").split(",")) if part]
    known = {part.lower().split("=")[0] for part in have}
    response.headers["Cache-Control"] = ", ".join(have + [part for part in ("private", "no-store") if part not in known])
    varies = [part for part in (trim(part) for part in response.headers.get("vary", "").split(",")) if part]
    seen = {part.lower() for part in varies}
    response.headers["Vary"] = ", ".join(varies + [name for name in vary if name.lower() not in seen])
