from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.connector.mcp.oauth import config
from app.domains.connector.mcp.repo import oauth as repo

if TYPE_CHECKING:
    from app.domains.connector.types import ConnectedAssistant, OAuthClientView


async def list_assistant_grants(db: Db, user_id: str) -> list[ConnectedAssistant]:
    rows = await db.query(repo.ASSISTANT_GRANTS_LIST, [user_id])
    return [
        {
            "clientId": row["clientId"],
            "clientName": row["clientName"],
            "scopes": config.normalize_scopes(row["scopes"]),
            "createdAt": row["createdAt"],
            "lastUsedAt": row["lastUsedAt"],
        }
        for row in rows
    ]


async def get_oauth_client(db: Db, client_id: str) -> OAuthClientView | None:
    row = await maybe_one(db, repo.OAUTH_CLIENT_GET, [client_id])
    if row is None or row["disabled"]:
        return None
    scopes = row["scopes"] if isinstance(row["scopes"], list) else []
    redirects = row["redirectUris"] if isinstance(row["redirectUris"], list) else []
    name = text.trim(row["name"]) if isinstance(row["name"], str) else ""
    return {
        "clientId": row["clientId"],
        "clientName": name or row["clientId"],
        "scopes": config.normalize_scopes([item for item in scopes if isinstance(item, str)]),
        "redirectUris": [item for item in redirects if isinstance(item, str)],
    }
