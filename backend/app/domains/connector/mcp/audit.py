import hashlib
from typing import Any

from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.ids import new_id
from app.domains.connector.mcp.repo import auth as repo
from app.domains.connector.types import AuditStatus, VerifiedToken


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


async def active_grant_key(dbh: Db, user_id: str) -> str | None:
    row = await maybe_one(dbh, repo.GRANT_KEY, [user_id])
    return row["clientId"] if row is not None else None


def canonical_json(value: Any) -> str:
    if value is None or not isinstance(value, (dict, list)):
        return codec.dumps(value).decode("utf-8")
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    return "{" + ",".join(f"{codec.dumps(key).decode('utf-8')}:{canonical_json(value[key])}" for key in sorted(value)) + "}"


async def log_mcp_audit(
    dbh: Db,
    *,
    grant_id: str | None = None,
    user_id: str,
    tool: str,
    command: str | None = None,
    input: Any = None,
    status: AuditStatus,
    error_reason: str | None = None,
) -> None:
    await dbh.query(
        repo.AUDIT_INSERT,
        [new_id("asm"), grant_id, user_id, tool, command or "", sha256_hex(canonical_json(input)), status, error_reason],
    )


async def log_tool_call(
    dbh: Db,
    verified: VerifiedToken | dict[str, Any],
    status: AuditStatus,
    error_reason: str | None = None,
    *,
    tool: str,
    command: str | None = None,
    input: Any = None,
) -> None:
    await log_mcp_audit(
        dbh,
        grant_id=await active_grant_key(dbh, verified["userId"]),
        user_id=verified["userId"],
        tool=tool,
        command=command,
        input=input,
        status=status,
        error_reason=error_reason,
    )
