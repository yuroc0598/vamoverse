from datetime import timedelta
from typing import Any, Literal
from urllib.parse import parse_qsl

from app.core import clock
from app.core import text as core_text
from app.core.db import Db
from app.core.errors import fail
from app.domains.connector.mcp.audit import log_mcp_audit
from app.domains.connector.mcp.oauth.config import ASSISTANT_SCOPES, mcp_resource_url, normalize_scopes
from app.domains.connector.mcp.oauth.consent import approve_assistant_consent
from app.domains.connector.mcp.oauth.grants import get_oauth_client, list_assistant_grants
from app.domains.connector.mcp.oauth.revoke import revoke_assistant_grant
from app.domains.connector.repo import grants as repo
from app.domains.connector.service.flag import require_connector
from app.domains.connector.service.preapprovals import (
    PREAPPROVAL_TTL_MS,
    check_preapproval_allowed,
    consume_preapproval,
    family_for_client,
    is_preapproval_family,
    match_preapproval,
    upsert_preapproval,
)
from app.domains.connector.types import Agent, AgentAllowed, AgentGrant, AgentList, AgentRevoked, AvailableAgents
from app.shared.wording import CONNECTOR_COPY


async def list_connect_grants(db: Db, user_id: str) -> AgentList:
    require_connector()
    rows = await list_assistant_grants(db, user_id)
    live = await db.query(repo.LIVE_CLIENT_IDS_SQL, [user_id])
    live_ids = {r["clientId"] for r in live}
    grants: list[Agent] = [
        {
            "clientId": r["clientId"],
            "clientName": r["clientName"],
            "scopes": r["scopes"],
            "connectedAt": r["createdAt"],
            "lastUsedAt": r["lastUsedAt"],
            "state": "connected",
        }
        for r in rows
        if r["clientId"] in live_ids
    ]
    pending = await db.query(repo.PENDING_SQL, [user_id])
    names = {c["key"]: c["name"] for c in list_connect_clients()["clients"]}
    for p in pending:
        if any(g["clientId"] == p["family"] for g in grants):
            continue
        known = names.get(p["family"])
        grants.append(
            {
                "clientId": p["family"],
                "clientName": known if known is not None else p["family"],
                "scopes": normalize_scopes(p["scope"]),
                "connectedAt": p["createdAt"],
                "lastUsedAt": None,
                "state": "preapproved",
            }
        )
    return {"grants": grants}


async def allow_connect_grant(db: Db, user_id: str, client_key: str, scopes: list[Literal["read", "write"]]) -> AgentAllowed:
    require_connector()
    if not scopes:
        raise fail.bad_request("Choose at least read-only access.", {"reason": "empty_scopes"})
    await check_preapproval_allowed(db, user_id)
    known = next((c for c in list_connect_clients()["clients"] if c["key"] == client_key), None)
    if known is None or not is_preapproval_family(client_key):
        raise fail.bad_request("Unknown assistant client.", {"reason": "invalid_client"})
    client = await get_oauth_client(db, client_key)
    offered = client["scopes"] if client else list(ASSISTANT_SCOPES)
    unknown = [s for s in scopes if s not in offered]
    if unknown:
        raise fail.bad_request(f"That assistant does not offer {', '.join(unknown)} access.", {"reason": "scope_not_offered"})
    await upsert_preapproval(db, user_id, client_key, " ".join(scopes))
    return {
        "preApproved": True,
        "clientId": client_key,
        "clientName": client["clientName"] if client else known["name"],
        "scopes": scopes,
        "expiresAt": clock.now() + timedelta(milliseconds=PREAPPROVAL_TTL_MS),
    }


async def maybe_auto_approve(db: Db, user_id: str, client_id: str, oauth_query: str | None, cookie: str) -> dict[str, Any] | None:
    try:
        if not oauth_query:
            return None
        params: dict[str, str] = {}
        for key, value in parse_qsl(oauth_query.removeprefix("?"), keep_blank_values=True):
            params.setdefault(key, value)
        raw_scope = params.get("scope")
        requested = normalize_scopes(raw_scope.replace("read-write", "read write") if raw_scope else None)
        if not requested:
            return None
        match = await match_preapproval(db, user_id, client_id, " ".join(requested), params.get("redirect_uri"))
        if match is None:
            return None
        if not await consume_preapproval(db, user_id, match["family"]):
            return None
        try:
            return await approve_assistant_consent(db, user_id, {"clientId": client_id, "scope": " ".join(requested), "oauthQuery": oauth_query}, cookie)
        except Exception as error:
            await log_mcp_audit(
                db,
                grant_id=client_id,
                user_id=user_id,
                tool="oauth",
                command="connect.autoApprove",
                input={"clientId": client_id},
                status="error",
                error_reason=str(error) if isinstance(error, Exception) else "approve_failed",
            )
            return None
    except Exception:
        return None


async def update_connect_scopes(db: Db, user_id: str, client_id: str, scopes: list[Literal["read", "write"]]) -> AgentGrant:
    require_connector()
    if not scopes:
        raise fail.bad_request("Choose at least read-only access.", {"reason": "empty_scopes"})
    client = await get_oauth_client(db, client_id)
    if client is None and not any(c["key"] == client_id for c in list_connect_clients()["clients"]):
        raise fail.bad_request("Unknown assistant client.", {"reason": "invalid_client"})
    offered = client["scopes"] if client else list(ASSISTANT_SCOPES)
    unknown = [s for s in scopes if s not in offered]
    if unknown:
        raise fail.bad_request(f"That assistant does not offer {', '.join(unknown)} access.", {"reason": "scope_not_offered"})
    current = await db.query(repo.CURRENT_SCOPES_SQL, [user_id, client_id])
    if not current:
        raise fail.not_found("No connection for that assistant.")
    widening = [s for s in scopes if s not in current[0]["scopes"]]
    if widening:
        raise fail.conflict("Adding access needs the Allow screen again.", {"reason": "needs_consent"})
    await db.query(repo.NARROW_SQL, [user_id, client_id, scopes])
    await log_mcp_audit(
        db,
        grant_id=client_id,
        user_id=user_id,
        tool="oauth",
        command="connect.updateScopes",
        input={"clientId": client_id, "scopes": scopes},
        status="ok",
    )
    row = (await db.query(repo.GRANT_ROW_SQL, [user_id, client_id]))[0]
    return {
        "grant": {
            "clientId": client_id,
            "clientName": row["clientName"],
            "scopes": scopes,
            "connectedAt": row["connectedAt"],
            "lastUsedAt": row["lastUsedAt"],
            "state": "connected",
        }
    }


async def revoke_connect_grant(db: Db, user_id: str, client_id: str) -> AgentRevoked:
    require_connector()
    result = await revoke_assistant_grant(db, user_id, client_id)
    if not result.get("revoked"):
        return {"revoked": False, "notice": None}
    name = await _connect_display_name(db, client_id)
    return {
        "revoked": True,
        "notice": {
            "title": core_text.fill(CONNECTOR_COPY["disconnectedTitle"], name=name),
            "body": core_text.fill(CONNECTOR_COPY["disconnectedBody"], name=name),
        },
    }


async def _connect_display_name(db: Db, client_id: str) -> str:
    client = await get_oauth_client(db, client_id)
    if client and client.get("clientName"):
        return client["clientName"]
    family = await family_for_client(db, client_id)
    known = next((c for c in list_connect_clients()["clients"] if c["key"] == family), None) if family else None
    return known["name"] if known else client_id


def list_connect_clients() -> AvailableAgents:
    require_connector()
    mcp_url = mcp_resource_url()
    return {
        "clients": [
            {"key": "claude", "name": "Claude", "mcpUrl": mcp_url, "clientId": "claude", "connectUrl": None},
            {"key": "chatgpt", "name": "ChatGPT", "mcpUrl": mcp_url, "clientId": "chatgpt", "connectUrl": None},
            {"key": "other", "name": "Other", "mcpUrl": mcp_url, "clientId": "other", "connectUrl": None},
        ]
    }
