from typing import Any

from app.core import db
from tests.connector.assistant import _client, _oauth_user, _register, _tokens, _verified


async def token_of(actor: Any, scope: str = "read write") -> tuple[str, dict[str, Any]]:
    await _oauth_user(actor)
    async with await _client() as client:
        client_id, _ = await _register(client)
        body = await _tokens(client, client_id, actor, scope)
        token = body["access_token"]
        return token, await _verified(token)


async def audit_of(user_id: str) -> list[dict[str, Any]]:
    return await db.db.query(
        "SELECT tool, status, error_reason AS reason FROM assistant_audit_log WHERE user_id = $1 AND tool != 'oauth' ORDER BY created_at",
        [user_id],
    )
