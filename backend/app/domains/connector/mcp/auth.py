from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.players import age_on, effective_birth_date
from app.domains.connector.mcp.audit import active_grant_key, log_tool_call, sha256_hex
from app.domains.connector.mcp.repo import auth as repo

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.connector.types import McpRole, McpScope, TokenSource, ToolCall, VerifiedToken

MINOR_CONSENT_REQUIRED = "minor_consent_required"


def access_hash_token_source(dbh: Db | None = None) -> TokenSource:
    handle = dbh if dbh is not None else db

    async def resolve(raw: str) -> dict[str, Any] | None:
        if not raw:
            return None
        row = await maybe_one(handle, repo.ACCESS_SESSION, [sha256_hex(raw)])
        if row is None:
            return None
        return {"userId": row["userId"], "expiresAt": row["expiresAt"]}

    return {"resolve": resolve}


def _as_scope(value: Any) -> McpScope | None:
    return value if value in ("read", "write") else None


def _as_role(value: Any) -> McpRole | None:
    return value if value in ("coach", "player", "parent", "hitter") else None


async def computed_roles(dbh: Db, actor: Actor) -> list[McpRole]:
    roles: list[McpRole] = []
    provider = None
    if actor["providerId"]:
        provider = await maybe_one(dbh, repo.PROVIDER_FLAGS, [actor["userId"]])
    if provider is not None and provider["coaching"]:
        roles.append("coach")
    if provider is not None and provider["hitting"]:
        roles.append("hitter")
    plays = await maybe_one(dbh, repo.PLAYS_TENNIS, [actor["userId"]])
    if plays is not None and plays["plays"]:
        roles.append("player")
    kid = await maybe_one(dbh, repo.GUARDIAN_KID, [actor["userId"]])
    if kid is not None:
        roles.append("parent")
    return roles


async def verify_token(dbh: Db, raw: str, source: TokenSource | None = None) -> VerifiedToken | None:
    token_source = source if source is not None else access_hash_token_source(dbh)
    resolved = await token_source["resolve"](raw)
    if not resolved:
        return None
    actor = await load_actor(dbh, resolved["userId"])
    if actor is None:
        return None
    client_id = resolved.get("clientId")
    if client_id:
        row = await maybe_one(dbh, repo.GRANT_BY_CLIENT, [actor["userId"], client_id])
        grant = None
        if row is not None:
            grant = {
                "clientId": row["clientId"],
                "clientName": row["clientName"],
                "scopes": [s for s in (_as_scope(item) for item in row["scopes"]) if s is not None],
                "roles": [r for r in (_as_role(item) for item in row["roles"]) if r is not None],
            }
        if grant is None:
            return None
    else:
        row = await maybe_one(dbh, repo.LATEST_GRANT, [actor["userId"]])
        grant = None
        if row is not None:
            grant = {
                "clientId": row["clientId"],
                "clientName": row["clientName"],
                "scopes": [s for s in (_as_scope(item) for item in row["scopes"]) if s is not None],
                "roles": [r for r in (_as_role(item) for item in row["roles"]) if r is not None],
            }
        if grant is None:
            revoked = await maybe_one(dbh, repo.ANY_REVOKED_GRANT, [actor["userId"]])
            if revoked is not None:
                return None
    if grant is not None:
        await dbh.query(repo.TOUCH_GRANT, [actor["userId"], grant["clientId"]])
    scopes: list[McpScope] = list(grant["scopes"]) if grant is not None else []
    roles: list[McpRole] = list(grant["roles"]) if grant is not None and grant["roles"] else await computed_roles(dbh, actor)
    return {
        "sub": actor["userId"],
        "userId": actor["userId"],
        "clientId": grant["clientId"] if grant is not None else "",
        "clientName": grant["clientName"] if grant is not None else None,
        "scopes": scopes,
        "roles": roles,
        "providerId": actor["providerId"],
        "expiresAt": resolved["expiresAt"] if isinstance(resolved["expiresAt"], datetime) else datetime.fromisoformat(str(resolved["expiresAt"])),
    }


async def assert_adult_mcp_actor(dbh: Db, actor: Actor) -> None:
    if not actor["adultConfirmed"]:
        raise fail.forbidden("Assistant access needs an adult account.", {"reason": MINOR_CONSENT_REQUIRED})
    player = await maybe_one(dbh, repo.PLAYER_FOR_ACTOR, [actor["playerId"]])
    if player is None or player["guardian"]:
        raise fail.forbidden("Assistant access needs an adult account.", {"reason": MINOR_CONSENT_REQUIRED})
    born = effective_birth_date({"birthDate": player["birthDate"], "birthYear": player["birthYear"]})
    if born:
        today = clock.now().date().isoformat()
        if age_on(born, today) < 18:
            raise fail.forbidden("Assistant access needs an adult account.", {"reason": MINOR_CONSENT_REQUIRED})


async def authorize_mcp_tool(dbh: Db, verified: VerifiedToken, call: ToolCall) -> dict[str, Any]:
    missing = [item for item in call["scopes"] if item not in verified["scopes"]]
    if missing:
        await log_tool_call(
            dbh, verified, "denied", f"missing_scope:{','.join(missing)}", tool=call["tool"], command=call.get("command"), input=call.get("input")
        )
        raise fail.forbidden("This assistant is not authorized for that action.", {"reason": "insufficient_scope"})
    return {"grantId": await active_grant_key(dbh, verified["userId"])}
