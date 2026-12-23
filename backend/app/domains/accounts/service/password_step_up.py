from __future__ import annotations

import hmac
import re
import secrets
from base64 import urlsafe_b64encode
from datetime import datetime
from hashlib import sha256
from typing import TYPE_CHECKING

from app.core import background, clock, settings
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.log import logger
from app.core.ratelimit import bump, clear_limit, consume, is_limited, try_consume
from app.core.text import trim
from app.domains.accounts.repo import password_step_up as repo
from app.domains.accounts.service.codes import (
    CODE_TTL_MS,
    DAY,
    DEV_PHONE_CODE,
    HOUR,
    MAX_ATTEMPTS,
    RESEND_MS,
    counts_ip,
    limit,
    retry_at,
    same_secret,
    too_many,
)
from app.domains.accounts.service.passwords import check_password, hash_password, password_matches

if TYPE_CHECKING:
    from app.domains.accounts.types import PasswordChanged, PasswordCodeSent, PasswordUserRow, ProofError, ProofIssued
from app.domains.accounts.service.sessions import revoke_assistant_access
from app.domains.accounts.service.sign_in import try_password, wrong_password
from app.domains.notifications.service.channels import send_sms
from app.domains.notifications.service.phone_change_notices import safe_provider_error
from app.shared.phone import format_phone
from app.shared.wording import AUTH_COPY, ERROR_REASONS

PROOF_MS = 10 * 60_000
REPLAY_MS = 2 * 60_000
WRONG_PER_DAY = 10
WEAK_CAP = 10
PROOF_SHAPE = re.compile(r"\Apwp_[A-Za-z0-9_-]{43}\Z")


def _sms_text(code: str) -> str:
    return f"Vamoverse code to change your password: {code}. It expires in 10 minutes. If you didn't ask for it, ignore this text."


def _key() -> bytes:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), b"vamo:password-step-up:v1", sha256).digest()


def _keyed(label: str, *parts: str) -> str:
    return hmac.new(_key(), "\0".join([label, *parts]).encode(), sha256).hexdigest()


def _stamp_of(value: str | None) -> str:
    return _keyed("credential", value) if value else "none"


def _proof_hash_of(user_id: str, proof: str) -> str:
    return _keyed("proof", user_id, proof)


def _code_hash_of(user_id: str, phone: str, code: str) -> str:
    return _keyed("code", user_id, phone, code)


def _mint_proof() -> str:
    return f"pwp_{urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode()}"


def _proof_invalid() -> AppError:
    return fail.forbidden(ERROR_REASONS["proof_invalid"], {"reason": "proof_invalid"})


def _proof_expired() -> AppError:
    return fail.forbidden(ERROR_REASONS["proof_expired"], {"reason": "proof_expired"})


def _unavailable(retry: datetime) -> AppError:
    return fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable", "retryAt": retry})


def _wrong_key(user_id: str) -> str:
    return f"password-step-up-wrong:{user_id}"


def _session_of(session_id: str | None) -> str:
    if not session_id:
        raise _proof_invalid()
    return session_id


async def _load_user(db: Db, user_id: str, lock: str) -> PasswordUserRow:
    row = await maybe_one(db, repo.load_user(lock), [user_id])
    if row is None:
        raise _proof_invalid()
    return row


async def _live_session(db: Db, session_id: str) -> bool:
    return bool(await maybe_one(db, repo.LIVE_SESSION, [session_id]))


async def _charge_throttles(db: Db, user_id: str, session_id: str, ip: str | None) -> None:
    await limit(
        db,
        [
            *([(f"password-step-up:ip:{ip}", 60, HOUR)] if counts_ip(ip) else []),
            (f"password-step-up:user:{user_id}", 8, HOUR),
            (f"password-step-up:user-day:{user_id}", 20, DAY),
            (f"password-step-up:session:{session_id}", 8, HOUR),
        ],
    )


async def _write_proven(db: Db, user_id: str, session_id: str, method: str, stamp: str, phone: str | None) -> ProofIssued:
    proof = _mint_proof()
    expires_at = clock.from_ms(clock.ms(clock.now()) + PROOF_MS)
    await db.query(repo.WRITE_PROVEN, [user_id, session_id, method, stamp, phone, _proof_hash_of(user_id, proof), expires_at])
    return {"proof": proof, "expiresAt": expires_at}


async def password_proof(db: Db, user_id: str, session_id: str | None, ip: str | None, current_password: str | None) -> ProofIssued:
    session_id = _session_of(session_id)
    await _charge_throttles(db, user_id, session_id, ip)
    pre = await maybe_one(db, repo.PRE_CHECK, [user_id])
    if pre is None:
        raise _proof_invalid()
    if not pre["hash"]:
        raise fail.bad_request(ERROR_REASONS["no_password"], {"reason": "no_password", "field": "currentPassword"})
    if not current_password:
        raise fail.bad_request(AUTH_COPY["currentPasswordNeeded"], {"reason": "current_password_required", "field": "currentPassword"})
    hour = await bump(db, f"password-step-up:pw:{user_id}", HOUR)
    day = await bump(db, f"password-step-up:pw-day:{user_id}", DAY)
    if hour > 10:
        await too_many(db, f"password-step-up:pw:{user_id}", HOUR)
    if day > 30:
        await too_many(db, f"password-step-up:pw-day:{user_id}", DAY)
    tried = await try_password(db, pre["phone"] or user_id, current_password, pre["hash"])
    if not tried["ok"]:
        raise wrong_password(tried["left"], "currentPassword")
    async with tx() as t:
        user = await _load_user(t, user_id, "SHARE")
        if _stamp_of(user["hash"]) != _stamp_of(pre["hash"]) or not await _live_session(t, session_id):
            raise _proof_invalid()
        return await _write_proven(t, user_id, session_id, "password", _stamp_of(user["hash"]), None)


async def _gate_capacity(db: Db) -> None:
    if settings.dev_codes():
        return
    budget = settings.sms_daily_budget()
    shared = await is_limited(db, "sms-budget:day", budget, DAY)
    allocation = await is_limited(db, "sms-budget:password-change:day", max(1, budget // 10), DAY)
    if not shared and not allocation:
        return
    times = [
        *([await retry_at(db, "sms-budget:day", DAY)] if shared else []),
        *([await retry_at(db, "sms-budget:password-change:day", DAY)] if allocation else []),
    ]
    raise _unavailable(clock.from_ms(max(clock.ms(d) for d in times)))


async def _dispatch(db: Db, user_id: str, phone: str, code: str | None) -> None:
    if not code:
        return

    async def deliver() -> None:
        try:
            if not await send_sms(phone, _sms_text(code)):
                logger.error("password_step_up.sms_not_sent", {"userId": user_id})
        except Exception as error:
            logger.error("password_step_up.sms_failed", {"userId": user_id, "reason": safe_provider_error(error)})

    try:
        background.after("password-step-up-sms", deliver())
    except Exception as error:
        logger.error("password_step_up.after_unavailable", {"userId": user_id, "reason": safe_provider_error(error)})
        await db.query(repo.DELETE_PENDING, [user_id])
        raise _unavailable(await retry_at(db, f"password-step-up:resend:{user_id}", RESEND_MS // 1000)) from error


async def password_code_send(db: Db, user_id: str, session_id: str | None, ip: str | None) -> PasswordCodeSent:
    session_id = _session_of(session_id)
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})
    await _gate_capacity(db)
    await _charge_throttles(db, user_id, session_id, ip)
    pre = await maybe_one(db, repo.PRE_CHECK, [user_id])
    if pre is None or not pre["phone"] or not pre["verified"]:
        raise _proof_invalid()
    resend_key = f"password-step-up:resend:{user_id}"
    if not await consume(db, resend_key, 1, RESEND_MS // 1000):
        raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": await retry_at(db, resend_key, RESEND_MS // 1000)})
    phone = pre["phone"]
    async with tx() as t:
        user = await _load_user(t, user_id, "SHARE")
        if user["phone"] != phone or not user["verified"] or _stamp_of(user["hash"]) != _stamp_of(pre["hash"]) or not await _live_session(t, session_id):
            raise _proof_invalid()
        real_send = not settings.dev_codes()
        budget = settings.sms_daily_budget()
        await t.query(repo.SAVEPOINT_ADMISSION)
        allocation = await try_consume(
            t,
            "sms-budget:password-change:day" if real_send else f"password-step-up:scratch:{user_id}",
            max(1, budget // 10) if real_send else 2_000_000_000,
            DAY,
        )
        shared = allocation and await try_consume(
            t, "sms-budget:day" if real_send else f"password-step-up:scratch-b:{user_id}", budget if real_send else 2_000_000_000, DAY
        )
        if not (allocation and shared):
            await t.query(repo.ROLLBACK_ADMISSION)
            raise _unavailable(await retry_at(t, "sms-budget:day", DAY))
        await t.query(repo.RELEASE_ADMISSION)
        code = DEV_PHONE_CODE if settings.dev_codes() else f"{secrets.randbelow(1_000_000):06d}"
        now_ms = clock.ms(clock.now())
        expires_at = clock.from_ms(now_ms + CODE_TTL_MS)
        resend_at = clock.from_ms(now_ms + RESEND_MS)
        await t.query(repo.ISSUE_PENDING, [user_id, session_id, _stamp_of(user["hash"]), phone, _code_hash_of(user_id, phone, code), expires_at, resend_at])
        send_code = code if real_send else None
    await _dispatch(db, user_id, phone, send_code)
    phone_text = format_phone(phone)
    assert phone_text is not None
    return {"phoneText": phone_text, "expiresAt": expires_at, "resendAt": resend_at, "attemptsLeft": MAX_ATTEMPTS}


async def password_code_verify(db: Db, user_id: str, session_id: str | None, code: str | None) -> ProofIssued:
    session_id = _session_of(session_id)
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})
    async with tx() as t:
        user = await _load_user(t, user_id, "SHARE")
        row = await maybe_one(t, repo.LOAD_PROOF, [user_id])

        async def drop() -> None:
            await t.query(repo.DELETE_PROOF, [user_id])

        if row is None or row["method"] != "sms" or row["state"] != "pending":
            outcome: ProofIssued | ProofError = {"error": fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})}
        elif clock.ms(row["expiresAt"]) <= clock.ms(clock.now()):
            outcome = {"error": fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})}
        elif row["attempts"] >= MAX_ATTEMPTS:
            outcome = {"error": fail.bad_request(ERROR_REASONS["too_many_attempts"], {"reason": "too_many_attempts"})}
        else:
            if (
                row["sessionId"] != session_id
                or not await _live_session(t, session_id)
                or _stamp_of(user["hash"]) != row["stamp"]
                or (user["phone"] or None) != row["phone"]
                or not user["verified"]
            ):
                await drop()
                outcome = {"error": _proof_invalid()}
            else:
                attempts = row["attempts"] + 1
                await t.query(repo.BUMP_ATTEMPTS, [user_id, attempts])
                if not row["codeHash"] or not same_secret(_code_hash_of(user_id, row["phone"] or "null", trim(code or "")), row["codeHash"]):
                    tries = await bump(t, _wrong_key(user_id), DAY)
                    if tries >= WRONG_PER_DAY:
                        await drop()
                        outcome = {"error": fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(t, _wrong_key(user_id), DAY)})}
                    else:
                        attempts_left = max(0, MAX_ATTEMPTS - attempts)
                        outcome = {
                            "error": fail.bad_request(
                                ERROR_REASONS["code_wrong"] if attempts_left else ERROR_REASONS["too_many_attempts"],
                                {
                                    "reason": "code_wrong" if attempts_left else "too_many_attempts",
                                    "attemptsLeft": attempts_left,
                                    "field": "code",
                                },
                            )
                        }
                else:
                    await clear_limit(t, _wrong_key(user_id))
                    outcome = await _write_proven(t, user_id, session_id, "sms", row["stamp"], row["phone"])
    if "error" in outcome:
        raise outcome["error"]
    return outcome


async def change_password(db: Db, user_id: str, session_id: str | None, proof: str | None, password: str | None) -> PasswordChanged:
    session_id = _session_of(session_id)
    if not PROOF_SHAPE.match(proof or ""):
        raise _proof_invalid()
    given = _proof_hash_of(user_id, proof or "")
    pre = await maybe_one(db, repo.PRE_PROOF, [user_id])
    if pre is None or not pre["proofHash"] or not same_secret(pre["proofHash"], given) or pre["sessionId"] != session_id:
        raise _proof_invalid()
    hashed: str | None = None
    replay_matches: bool | None = None
    if pre["state"] == "used":
        eligible = pre["usedAt"] is not None and clock.ms(clock.now()) - clock.ms(pre["usedAt"]) <= REPLAY_MS and pre["resultStamp"] == _stamp_of(pre["hash"])
        replay_matches = eligible and pre["hash"] is not None and await password_matches(password or "", pre["hash"])
    if pre["state"] == "proven":
        try:
            check_password(password or "")
        except AppError as error:
            left = await maybe_one(db, repo.BUMP_WEAK, [user_id, given])
            if left and left["weak"] >= WEAK_CAP:
                await db.query(repo.DELETE_WEAK, [user_id, given])
            raise error
        hashed = await hash_password(password or "")
    async with tx() as t:
        user = await _load_user(t, user_id, "UPDATE")
        row = await maybe_one(t, repo.LOAD_PROOF, [user_id])
        if (
            row is None
            or not row["proofHash"]
            or not same_secret(row["proofHash"], given)
            or row["sessionId"] != session_id
            or not await _live_session(t, session_id)
        ):
            outcome: PasswordChanged | ProofError = {"error": _proof_invalid()}
        elif row["state"] == "used":
            fresh = row["usedAt"] is not None and clock.ms(clock.now()) - clock.ms(row["usedAt"]) <= REPLAY_MS
            if not fresh or row["resultStamp"] != _stamp_of(user["hash"]) or not user["hash"]:
                outcome = {"error": _proof_invalid()}
            else:
                same_password = (
                    replay_matches
                    if replay_matches is not None and _stamp_of(pre["hash"]) == _stamp_of(user["hash"])
                    else await password_matches(password or "", user["hash"])
                )
                outcome = {"error": _proof_invalid()} if not same_password else {"changed": True, "signedOutOtherDevices": row["signedOut"] or 0}
        elif row["state"] != "proven" or hashed is None:
            outcome = {"error": _proof_invalid()}
        elif clock.ms(row["expiresAt"]) <= clock.ms(clock.now()):
            outcome = {"error": _proof_expired()}
        else:
            if _stamp_of(user["hash"]) != row["stamp"] or (row["method"] == "sms" and ((user["phone"] or None) != row["phone"] or not user["verified"])):
                await t.query(repo.DELETE_PROOF, [user_id])
                outcome = {"error": _proof_invalid()}
            else:
                await t.query(repo.SET_PASSWORD, [user_id, hashed])
                revoked = await t.query(repo.REVOKE_OTHERS, [user_id, session_id])
                await t.query(repo.DELETE_OTHER_DEVICES, [user_id, session_id])
                if user["phone"]:
                    await t.query(repo.DELETE_RESET_CODES, [user["phone"]])
                await t.query(repo.MARK_USED, [user_id, _stamp_of(hashed), len(revoked)])
                outcome = {"changed": True, "signedOutOtherDevices": len(revoked)}
    if "error" in outcome:
        raise outcome["error"]
    await revoke_assistant_access(db, user_id)
    logger.info("account.password_changed", {"userId": user_id, "sessionId": session_id})
    return outcome
