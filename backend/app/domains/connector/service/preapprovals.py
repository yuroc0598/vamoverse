from __future__ import annotations

import re
from datetime import timedelta
from typing import TYPE_CHECKING, Any, Literal, TypeGuard
from urllib.parse import urlsplit

from app.core import clock
from app.core import text as core_text
from app.core.db import Db
from app.core.errors import fail
from app.domains.connector.mcp.audit import log_mcp_audit
from app.domains.connector.mcp.oauth.config import normalize_scopes
from app.domains.connector.mcp.oauth.grants import get_oauth_client
from app.domains.connector.mcp.oauth.minor import consent_block_for
from app.domains.connector.repo import preapprovals as repo

if TYPE_CHECKING:
    from app.domains.connector.types import PreapprovalMatch

type PreapprovalFamily = Literal["other", "claude", "chatgpt"]

PREAPPROVAL_FAMILIES: tuple[PreapprovalFamily, ...] = ("claude", "chatgpt", "other")


def is_preapproval_family(value: str) -> TypeGuard[PreapprovalFamily]:
    return value in PREAPPROVAL_FAMILIES


PREAPPROVAL_TTL_MS = 24 * 60 * 60 * 1000

_FAMILY_HOSTS: dict[str, tuple[str, ...]] = {
    "claude": ("claude.ai",),
    "chatgpt": ("chatgpt.com",),
    "other": (),
}

RESERVED_CLIENT_NAME_RE = re.compile(r"claude|anthropic|chatgpt|openai", re.IGNORECASE)

_FAMILY_HOST_SET = frozenset({"claude.ai", "chatgpt.com"})


def host_of(uri: str) -> str | None:
    try:
        return urlsplit(uri).hostname
    except ValueError:
        return None


def family_for_redirect_uri(uri: str) -> PreapprovalFamily | None:
    host = host_of(uri)
    if not host:
        return None
    for family in PREAPPROVAL_FAMILIES:
        if host in _FAMILY_HOSTS[family]:
            return family
    return None


def _scope_set(scope: str) -> list[Literal["read", "write"]]:
    return list(dict.fromkeys(normalize_scopes(scope.replace("read-write", "read write"))))


async def check_preapproval_allowed(db: Db, user_id: str) -> None:
    block = await consent_block_for(db, user_id)
    if not block.get("blocked"):
        return
    await log_mcp_audit(
        db,
        grant_id=None,
        user_id=user_id,
        tool="oauth",
        command="preapproval.refused",
        input={"reason": block.get("reason")},
        status="denied",
        error_reason=block.get("reason"),
    )
    if block.get("reason") == "setup_required":
        raise fail.forbidden("Finish setting up your account before connecting an assistant.", {"reason": "setup_required"})
    raise fail.forbidden("Assistant access needs an adult account.", {"reason": "minor_consent_required"})


async def upsert_preapproval(db: Db, user_id: str, family: PreapprovalFamily, scope: str) -> None:
    scopes = _scope_set(scope)
    await db.query(
        repo.UPSERT_SQL,
        [user_id, family, " ".join(scopes), clock.iso(clock.now() + timedelta(milliseconds=PREAPPROVAL_TTL_MS))],
    )
    await log_mcp_audit(
        db,
        grant_id=family,
        user_id=user_id,
        tool="oauth",
        command="preapproval.create",
        input={"family": family, "scopes": scopes},
        status="ok",
    )


async def match_preapproval(db: Db, user_id: str, client_id: str, requested_scope: str | None, request_redirect_uri: str | None) -> PreapprovalMatch | None:
    if not request_redirect_uri:
        return None
    client = await get_oauth_client(db, client_id)
    if client is None:
        return None
    if request_redirect_uri not in client["redirectUris"]:
        return None
    family = family_for_redirect_uri(request_redirect_uri)
    if family is None:
        return None
    await db.query(repo.PRUNE_SQL, [user_id, clock.business_now()])
    rows = await db.query(repo.MATCH_SQL, [user_id, family, clock.business_now()])
    if not rows:
        return None
    approved = _scope_set(rows[0]["scope"])
    requested = _scope_set(requested_scope) if requested_scope else []
    for s in requested:
        if s not in approved:
            return None
    match: PreapprovalMatch = {"family": rows[0]["family"], "scopes": approved}
    return match


async def consume_preapproval(db: Db, user_id: str, family: Literal["other", "claude", "chatgpt"]) -> bool:
    rows = await db.query(repo.CONSUME_SQL, [user_id, family, clock.business_now()])
    if not rows:
        return False
    await log_mcp_audit(
        db,
        grant_id=family,
        user_id=user_id,
        tool="oauth",
        command="preapproval.consume",
        input={"family": family},
        status="ok",
    )
    return True


async def delete_preapprovals(db: Db, user_id: str, family: Literal["other", "claude", "chatgpt"] | None = None) -> None:
    if family is not None:
        await db.query(repo.DELETE_FAMILY_SQL, [user_id, family])
    else:
        await db.query(repo.DELETE_ALL_SQL, [user_id])


def client_name_allowed(name: str | None, redirect_uris: Any) -> bool:
    if not name or not RESERVED_CLIENT_NAME_RE.search(core_text.trim(name)):
        return True
    if not isinstance(redirect_uris, list) or not redirect_uris:
        return False
    return all(isinstance(u, str) and (host_of(u) or "") in _FAMILY_HOST_SET for u in redirect_uris)


async def family_for_client(db: Db, client_id: str) -> PreapprovalFamily | None:
    client = await get_oauth_client(db, client_id)
    if client is None:
        return next((family for family in PREAPPROVAL_FAMILIES if client_id == family), None)
    for uri in client["redirectUris"]:
        family = family_for_redirect_uri(uri)
        if family:
            return family
    return None
