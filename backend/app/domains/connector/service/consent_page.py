from typing import Any

from app.core.db import Db
from app.domains.accounts.types import Actor
from app.domains.connector.mcp.auth import computed_roles
from app.domains.connector.mcp.oauth.grants import get_oauth_client
from app.domains.connector.service.grants import maybe_auto_approve


async def consent_page(db: Db, actor: Actor, client_id: str, oauth_query: str | None, cookie: str) -> dict[str, Any] | None:
    client = await get_oauth_client(db, client_id)
    if client is None:
        return None
    roles = await computed_roles(db, actor)
    approved = await maybe_auto_approve(db, actor["userId"], client["clientId"], oauth_query, cookie) if oauth_query else None
    return {"client": client, "roles": roles, "redirect": approved["url"] if approved else None}


async def client_names(db: Db, client_ids: list[str]) -> dict[str, dict[str, Any] | None]:
    found = {client_id: await get_oauth_client(db, client_id) for client_id in dict.fromkeys(client_ids)}
    return {client_id: client and {"clientName": client["clientName"], "redirectUris": client["redirectUris"]} for client_id, client in found.items()}
