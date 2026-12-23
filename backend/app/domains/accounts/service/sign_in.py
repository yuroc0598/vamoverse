from __future__ import annotations

import hmac
import secrets
from hashlib import sha256
from typing import TYPE_CHECKING

from app.core import settings
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.ratelimit import bump, clear_limit, consume
from app.core.text import fill, trim
from app.domains.accounts.repo import codes as codes_repo
from app.domains.accounts.repo import sign_in as repo
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.codes import (
    COMPLETION_MS,
    DAY,
    DEV_PASSWORD,
    DEVICE_TOKEN,
    HOUR,
    account_for,
    counts_ip,
    finish,
    issue_code,
    limit,
    read_completion,
    require_phone,
    reset_required,
    sign_up_unavailable,
    too_many,
)
from app.domains.accounts.service.passwords import check_password, hash_password, password_matches
from app.domains.accounts.service.sessions import create_session, resetting_password, revoke_session, revoke_user_sessions, rotate_session, take_password_reset
from app.shared.phone import format_phone
from app.shared.wording import AUTH_COPY, ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, AuthSession, Device, PasswordCheck, RefreshedSession, SessionKind, SetPasswordDone, SignedIn, Started

MAX_WRONG_PASSWORDS = 10

MAX_WRONG_PASSWORDS_PER_DAY = 30

_no_account_hash: str | None = None


async def start_sign_in(db: Db, raw_phone: str, ip: str | None) -> Started:
    phone = require_phone(raw_phone)
    if counts_ip(ip):
        await limit(db, [(f"auth-start:ip:{ip}", 120, HOUR)])
    account = await account_for(db, phone)
    phone_text = format_phone(phone)
    assert phone_text is not None
    if account and account["hasPassword"]:
        return {"phone": phone, "phoneText": phone_text, "step": "password", "code": None}
    return {"phone": phone, "phoneText": phone_text, "step": "code", "code": await issue_code(db, phone, "signIn" if account else "signUp", ip)}


async def complete_sign_up(db: Db, completion_token: str, display_name: str, password: str, ip: str | None, device: Device | None = None) -> SignedIn:
    claims = read_completion(completion_token)
    if claims is None:
        raise fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})
    check_password(password)
    await limit(db, [*([(f"signup-complete:ip:{ip}", 30, HOUR)] if counts_ip(ip) else []), (f"signup-complete:phone:{claims['phone']}", 10, HOUR)])
    hashed = await hash_password(password)
    phone = claims["phone"]
    try:
        async with tx() as t:
            await t.query(repo.SIGNUP_NONCE_LOCK, [f"signup-complete:{phone}"])
            if not await consume(t, f"signup-complete:nonce:{claims['nonce']}", 1, COMPLETION_MS // 1000):
                raise sign_up_unavailable()
            if await maybe_one(t, codes_repo.SIGNUP_TAKEN, [phone]):
                raise sign_up_unavailable()
            await t.query(repo.SIGNUP_RELEASE, [phone])
            new_id_value = new_id("usr")
            await ensure_actor(t, {"id": new_id_value, "phone": phone, "name": display_name, "phoneConfirmed": True})
            await t.query(repo.SET_USER_PASSWORD, [new_id_value, hashed])
            actor = await load_actor(t, new_id_value)
            assert actor is not None
            session = await create_session(t, new_id_value, (device or {}).get("client") or "app", user_agent=(device or {}).get("userAgent"))
            return {"session": session, "next": actor["next"], "actor": actor}
    except AppError as error:
        if error.details and error.details.get("reason") == "identity_conflict":
            raise sign_up_unavailable() from error
        raise


async def complete_reset(db: Db, actor: Actor, token: str | None, password: str, device: Device | None = None) -> SignedIn:
    if not await resetting_password(db, token):
        raise reset_required()
    check_password(password)
    hashed = await hash_password(password)
    async with tx() as t:
        if not await take_password_reset(t, token):
            raise reset_required()
        await t.query(repo.SET_USER_PASSWORD, [actor["userId"], hashed])
        await revoke_user_sessions(t, actor["userId"], None, True)
        fresh = await load_actor(t, actor["userId"])
        assert fresh is not None
        session = await create_session(t, actor["userId"], (device or {}).get("client") or "app", user_agent=(device or {}).get("userAgent"))
        return {"session": session, "next": fresh["next"], "actor": fresh}


async def try_password(db: Db, key: str, password: str, stored: str | None) -> PasswordCheck:
    global _no_account_hash
    wrong_key = f"auth-password:wrong:{key}"
    wrong_day_key = f"auth-password:wrong-day:{key}"
    hour = await bump(db, wrong_key, HOUR)
    day = await bump(db, wrong_day_key, DAY)
    if hour > MAX_WRONG_PASSWORDS:
        await too_many(db, wrong_key, HOUR)
    if day > MAX_WRONG_PASSWORDS_PER_DAY:
        await too_many(db, wrong_day_key, DAY)
    if _no_account_hash is None:
        _no_account_hash = await hash_password(secrets.token_bytes(16).hex())
    matches = await password_matches(password, stored if stored is not None else _no_account_hash)
    if not stored or not matches:
        return {"ok": False, "left": MAX_WRONG_PASSWORDS - hour}
    await clear_limit(db, wrong_key)
    await clear_limit(db, wrong_day_key)
    return {"ok": True, "left": MAX_WRONG_PASSWORDS}


def wrong_password(left: int, field: str | None = None) -> AppError:
    warn = f" {fill(AUTH_COPY['triesLeft'], n=left, tries='try' if left == 1 else 'tries')}" if left <= 3 else ""
    return fail.bad_request(
        f"{AUTH_COPY['currentPasswordWrong'] if field == 'currentPassword' else ERROR_REASONS['wrong_password']}{warn}",
        {"reason": "wrong_password", "attemptsLeft": left, **({"field": field} if field else {})},
    )


async def sign_in_with_password(db: Db, raw_phone: str, password: str, ip: str | None, device: Device | None = None) -> SignedIn:
    phone = require_phone(raw_phone)
    if counts_ip(ip):
        await limit(db, [(f"auth-password:ip:{ip}", 120, HOUR)])
    row = await maybe_one(db, repo.ACCOUNT_BY_PHONE, [phone])
    tried = await try_password(db, phone, password, row["hash"] if row else None)
    if not tried["ok"]:
        raise wrong_password(tried["left"])
    assert row is not None
    return await finish(db, row["id"], phone, None, device or {})


async def set_password(db: Db, actor: Actor, password: str, keep_token: str | None = None, current_password: str | None = None) -> SetPasswordDone:
    check_password(password)
    row = await maybe_one(db, repo.USER_CREDENTIALS, [actor["userId"]])
    resetting = await resetting_password(db, keep_token)
    if row and row["hash"] and not resetting:
        if not current_password:
            raise fail.bad_request(AUTH_COPY["currentPasswordNeeded"], {"reason": "current_password_required", "field": "currentPassword"})
        tried = await try_password(db, row["phone"] or actor["userId"], current_password, row["hash"])
        if not tried["ok"]:
            raise wrong_password(tried["left"], "currentPassword")
    hashed = await hash_password(password)
    async with tx() as t:
        if resetting and not await take_password_reset(t, keep_token):
            raise fail.bad_request(AUTH_COPY["currentPasswordNeeded"], {"reason": "current_password_required", "field": "currentPassword"})
        await t.query(repo.SET_USER_PASSWORD, [actor["userId"], hashed])
    await revoke_user_sessions(db, actor["userId"], keep_token, resetting)
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    return {"next": fresh["next"], "actor": fresh}


async def refresh_session(db: Db, refresh_token: str) -> RefreshedSession:
    rotated = await rotate_session(refresh_token)
    if rotated is None:
        raise fail.unauthorized("Please sign in again.", {"reason": "sign_in_required"})
    if settings.dev_tools_enabled():
        await consume(db, f"dev-refresh:{rotated['userId']}", 2**53 - 1, 86_400)
    return {"session": rotated["session"]}


async def sign_out_session(db: Db, token: str | None, device_token: str | None = None) -> None:
    if not token:
        return
    device = trim(device_token or "").lower() or None
    await revoke_session(db, token, device if device and DEVICE_TOKEN.match(device) else None)


async def dev_session(db: Db, user_id: str, kind: SessionKind, ttl_seconds: int | None = None) -> AuthSession:
    if not settings.dev_tools_enabled():
        raise RuntimeError("devSession is for development only")
    return await create_session(db, user_id, kind, ttl_seconds=ttl_seconds)


async def dev_prepare(db: Db, user_id: str, password: str | None = None) -> None:
    if password is None:
        password = DEV_PASSWORD
    if not settings.dev_tools_enabled():
        raise RuntimeError("devPrepare is for development only")
    user = await maybe_one(db, repo.DEV_USER, [user_id])
    if user is None:
        return

    async def free(phone: str) -> bool:
        return not await maybe_one(db, repo.PHONE_FREE, [phone, user_id])

    phone: str | None
    if user["verified"]:
        phone = None
    elif user["phone"] and await free(user["phone"]):
        phone = user["phone"]
    else:
        phone = None
        seed = int(hmac.new(b"dev-phone", user_id.encode(), sha256).hexdigest()[:8], 16)
        for i in range(80_000):
            n = (seed + i) % 80_000
            candidate = f"+1{200 + n // 100}55501{n % 100:02d}"
            if await free(candidate):
                phone = candidate
                break
    await db.query(repo.DEV_SET_CREDENTIALS, [user_id, phone, None if user["hasPassword"] else await hash_password(password)])
    await db.query(repo.DEV_SET_TIER, [user_id])
