from __future__ import annotations

from typing import Any

from app.core.db import Db, tx
from app.domains.connector.mcp import audit
from app.domains.connector.mcp.oauth import users as oauth_users
from app.domains.connector.mcp.repo import oauth as repo
from app.domains.connector.service.preapprovals import delete_preapprovals, family_for_client


async def revoke_assistant_grant(_dbh: Db, user_id: str, client_id: str) -> dict[str, Any]:
    async def run(t: Db) -> dict[str, Any]:
        updated = await t.query(repo.ASSISTANT_GRANT_REVOKE, [user_id, client_id])
        for sql in repo.TOKENS_CLEAR_CLIENT:
            await t.query(sql, [user_id, client_id])
        await delete_preapprovals(t, user_id, await family_for_client(t, client_id))
        if updated:
            await audit.log_mcp_audit(
                t,
                grant_id=client_id,
                user_id=user_id,
                tool="oauth",
                command="grant.revoke",
                input={"clientId": client_id},
                status="ok",
            )
        return {"revoked": bool(updated)}

    async with tx() as t:
        return await run(t)


async def revoke_all_assistant_grants(_dbh: Db, user_id: str) -> dict[str, Any]:
    async def run(t: Db) -> dict[str, Any]:
        updated = await t.query(repo.ASSISTANT_GRANTS_REVOKE_ALL, [user_id])
        for sql in repo.TOKENS_CLEAR_USER:
            await t.query(sql, [user_id])
        await delete_preapprovals(t, user_id)
        await oauth_users.clear_oauth_login_sessions(t, user_id)
        await audit.log_mcp_audit(
            t,
            grant_id=None,
            user_id=user_id,
            tool="oauth",
            command="grant.revokeAll",
            input={"clients": [row["clientId"] for row in updated]},
            status="ok",
        )
        return {"revoked": len(updated)}

    async with tx() as t:
        return await run(t)
