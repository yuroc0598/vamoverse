from __future__ import annotations

import secrets
from base64 import urlsafe_b64encode
from datetime import datetime, timedelta
from hashlib import sha256
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core import text as textlib
from app.core.db import Db, maybe_one, tx
from app.core.ids import new_id
from app.domains.accounts.repo import sessions as repo
from app.domains.accounts.service.passwords import same_secret
from app.domains.accounts.service.sign_out_proofs import prune_sign_out_proofs
from app.domains.accounts.types import RefreshParts
from app.domains.connector.mcp import audit
from app.domains.connector.mcp.oauth import users as oauth_users
from app.domains.connector.service import preapprovals

if TYPE_CHECKING:
    from app.domains.accounts.types import AuthSession, PresentedAccessRow, PresentedSession, RotatedSession, SessionKind

WEB_SECONDS = 30 * 24 * 60 * 60
TOUCH_SECONDS = 60 * 60
ACCESS_SECONDS = 60 * 60
REFRESH_SECONDS = 90 * 24 * 60 * 60
REUSE_GRACE_SECONDS = 10


def _new_secret() -> str:
    return urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()


def _token_hash(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def _split_refresh(refresh_token: str) -> RefreshParts | None:
    dot = refresh_token.find(".")
    return RefreshParts(id=refresh_token[:dot], secret=refresh_token[dot + 1 :]) if dot > 0 else None


async def create_session(
    db: Db,
    user_id: str,
    kind: SessionKind,
    *,
    ttl_seconds: int | None = None,
    user_agent: str | None = None,
    password_reset_until: datetime | None = None,
    primary_proof: Literal[True] | None = None,
) -> AuthSession:
    session_id = new_id("aus")
    token = _new_secret()
    agent = textlib.cut(user_agent, 0, 300) if user_agent else None
    proof_at = clock.now() if primary_proof else None
    if kind == "web":
        expires_at = clock.now() + timedelta(seconds=ttl_seconds if ttl_seconds is not None else WEB_SECONDS)
        await db.query(repo.CREATE_WEB, [session_id, user_id, _token_hash(token), expires_at, agent, password_reset_until, proof_at])
        return {"token": token, "refreshToken": "", "expiresAt": clock.iso(expires_at)}
    refresh_secret = _new_secret()
    expires_at = clock.now() + timedelta(seconds=ttl_seconds if ttl_seconds is not None else ACCESS_SECONDS)
    await db.query(
        repo.CREATE_APP,
        [
            session_id,
            user_id,
            _token_hash(token),
            expires_at,
            _token_hash(refresh_secret),
            clock.now() + timedelta(seconds=REFRESH_SECONDS),
            agent,
            password_reset_until,
            proof_at,
        ],
    )
    return {"token": token, "refreshToken": f"{session_id}.{refresh_secret}", "expiresAt": clock.iso(expires_at)}


async def session_for_token(db: Db, token: str) -> PresentedSession | None:
    row = await maybe_one(db, repo.FIND_BY_TOKEN, [sha256(token.encode()).hexdigest(), TOUCH_SECONDS])
    if row is None:
        return None
    if row["resetting"] is False:
        await db.query(repo.REVOKE, [row["id"]])
        return None
    if row["stale"]:
        await db.query(repo.TOUCH, [row["id"], clock.now() + timedelta(seconds=WEB_SECONDS)])
    return {"id": row["id"], "userId": row["userId"], "kind": row["kind"], "resettingPassword": row["resetting"] is True}


async def rotate_session(refresh_token: str) -> RotatedSession | None:
    parts = _split_refresh(refresh_token)
    if parts is None:
        return None
    async with tx() as t:
        row = await maybe_one(t, repo.ROTATE_SELECT, [parts.id, REUSE_GRACE_SECONDS])
        if row is None:
            return None
        given = _token_hash(parts.secret)
        if not same_secret(given, row["refreshHash"]) and not (row["inGrace"] and row["prevHash"] is not None and same_secret(given, row["prevHash"])):
            await t.query(repo.REVOKE_SESSION, [parts.id])
            return None
        token = _new_secret()
        refresh_secret = _new_secret()
        updated = await t.query(
            repo.ROTATE_UPDATE,
            [
                parts.id,
                _token_hash(token),
                clock.now() + timedelta(seconds=ACCESS_SECONDS),
                _token_hash(refresh_secret),
                clock.now() + timedelta(seconds=REFRESH_SECONDS),
            ],
        )
        return {
            "userId": row["userId"],
            "session": {"token": token, "refreshToken": f"{parts.id}.{refresh_secret}", "expiresAt": clock.iso(updated[0]["expiresAt"])},
        }


async def take_password_reset(db: Db, token: str | None) -> bool:
    if not token:
        return False
    rows = await db.query(repo.TAKE_RESET, [_token_hash(token)])
    return len(rows) > 0


async def _presented_session(db: Db, token: str) -> PresentedAccessRow | None:
    refresh = _split_refresh(token)
    if refresh:
        return await maybe_one(db, repo.PRESENTED_REFRESH, [refresh.id, _token_hash(refresh.secret)])
    return await maybe_one(db, repo.PRESENTED_ACCESS, [_token_hash(token)])


async def revoke_session(_db: Db, token: str, device_token: str | None = None) -> None:
    async with tx() as t:
        session = await _presented_session(t, token)
        if session is None:
            return
        if not session["revoked"]:
            await t.query(repo.REVOKE_SESSION, [session["id"]])
        await oauth_users.clear_oauth_login_sessions(t, session["userId"])
        if device_token:
            await t.query(repo.DELETE_SESSION_DEVICE, [device_token, session["userId"], session["id"]])


async def revoke_user_sessions(db: Db, user_id: str, keep_token: str | None = None, disconnect_assistants: bool = False) -> None:
    await db.query(repo.REVOKE_USER, [user_id, _token_hash(keep_token) if keep_token else None])
    await oauth_users.clear_oauth_login_sessions(db, user_id)
    await db.query(repo.DELETE_USER_DEVICES, [user_id])
    if disconnect_assistants:
        await revoke_assistant_access(db, user_id)


async def revoke_assistant_access(db: Db, user_id: str) -> None:
    revoked = await db.query(repo.REVOKE_ASSISTANT_GRANTS, [user_id])
    await db.query(repo.DELETE_OAUTH_ACCESS, [user_id])
    await db.query(repo.DELETE_OAUTH_REFRESH, [user_id])
    await db.query(repo.DELETE_OAUTH_CONSENT, [user_id])
    await preapprovals.delete_preapprovals(db, user_id)
    if revoked:
        await audit.log_mcp_audit(
            db, grant_id=None, user_id=user_id, tool="oauth", command="grant.revokeAll", input={"reason": "credential_change"}, status="ok"
        )


async def resetting_password(db: Db, token: str | None) -> bool:
    if not token:
        return False
    return len(await db.query(repo.RESETTING_ANY, [_token_hash(token)])) > 0


async def prune_sessions(db: Db) -> int:
    gone = await db.query(repo.PRUNE_SESSIONS)
    await db.query(repo.PRUNE_CODES)
    await prune_sign_out_proofs(db)
    await db.query(repo.PRUNE_PASSWORD_PROOFS)
    return len(gone)
