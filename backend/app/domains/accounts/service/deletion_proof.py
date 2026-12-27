from __future__ import annotations

import secrets
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import background, clock, settings
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.log import logger
from app.core.ratelimit import bump, clear_limit, consume, is_limited, try_consume
from app.core.text import trim
from app.domains.accounts.repo import deletion_proof as repo
from app.domains.accounts.repo import password_step_up as shared_repo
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
)
from app.domains.accounts.service.deletion_secrets import (
    PROOF_MS,
    code_hash_of,
    mint_proof,
    proof_hash_of,
    proof_invalid,
    session_of,
)
from app.domains.notifications.service.channels import send_sms
from app.domains.notifications.service.phone_change_notices import safe_provider_error
from app.shared.phone import format_phone
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import PasswordCodeSent, ProofError, ProofIssued

WRONG_PER_DAY = 10


def _sms_text(code: str) -> str:
    return f"Vamoverse code to delete your account: {code}. It expires in 10 minutes. If you didn't ask for it, ignore this text."


def _unavailable(retry: datetime) -> AppError:
    return fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable", "retryAt": retry})


def _wrong_key(user_id: str) -> str:
    return f"account-delete-wrong:{user_id}"


async def _live_session(db: Db, session_id: str) -> bool:
    return bool(await maybe_one(db, shared_repo.LIVE_SESSION, [session_id]))


async def _charge_throttles(db: Db, user_id: str, session_id: str, ip: str | None) -> None:
    await limit(
        db,
        [
            *([(f"account-delete:ip:{ip}", 60, HOUR)] if counts_ip(ip) else []),
            (f"account-delete:user:{user_id}", 8, HOUR),
            (f"account-delete:user-day:{user_id}", 20, DAY),
            (f"account-delete:session:{session_id}", 8, HOUR),
        ],
    )


async def _gate_capacity(db: Db) -> None:
    if settings.dev_codes():
        return
    budget = settings.sms_daily_budget()
    shared = await is_limited(db, "sms-budget:day", budget, DAY)
    allocation = await is_limited(db, "sms-budget:account-delete:day", max(1, budget // 10), DAY)
    if not shared and not allocation:
        return
    times = [
        *([await retry_at(db, "sms-budget:day", DAY)] if shared else []),
        *([await retry_at(db, "sms-budget:account-delete:day", DAY)] if allocation else []),
    ]
    raise _unavailable(clock.from_ms(max(clock.ms(d) for d in times)))


async def _dispatch(db: Db, user_id: str, phone: str, code: str | None) -> None:
    if not code:
        return

    async def deliver() -> None:
        try:
            if not await send_sms(phone, _sms_text(code)):
                logger.error("deletion_proof.sms_not_sent", {"userId": user_id})
        except Exception as error:
            logger.error("deletion_proof.sms_failed", {"userId": user_id, "reason": safe_provider_error(error)})

    try:
        background.after("account-delete-sms", deliver())
    except Exception as error:
        logger.error("deletion_proof.after_unavailable", {"userId": user_id, "reason": safe_provider_error(error)})
        await db.query(repo.DELETE_PENDING, [user_id])
        raise _unavailable(await retry_at(db, f"account-delete:resend:{user_id}", RESEND_MS // 1000)) from error


async def deletion_code_send(db: Db, user_id: str, session_id: str | None, ip: str | None) -> PasswordCodeSent:
    session_id = session_of(session_id)
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})
    await _gate_capacity(db)
    await _charge_throttles(db, user_id, session_id, ip)
    pre = await maybe_one(db, shared_repo.PRE_CHECK, [user_id])
    if pre is None or not pre["phone"] or not pre["verified"]:
        raise proof_invalid()
    resend_key = f"account-delete:resend:{user_id}"
    if not await consume(db, resend_key, 1, RESEND_MS // 1000):
        raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": await retry_at(db, resend_key, RESEND_MS // 1000)})
    phone = pre["phone"]
    async with tx() as t:
        user = await maybe_one(t, shared_repo.load_user("SHARE"), [user_id])
        if user is None or user["phone"] != phone or not user["verified"] or not await _live_session(t, session_id):
            raise proof_invalid()
        real_send = not settings.dev_codes()
        budget = settings.sms_daily_budget()
        await t.query(repo.SAVEPOINT_ADMISSION)
        allocation = await try_consume(
            t,
            "sms-budget:account-delete:day" if real_send else f"account-delete:scratch:{user_id}",
            max(1, budget // 10) if real_send else 2_000_000_000,
            DAY,
        )
        shared = allocation and await try_consume(
            t, "sms-budget:day" if real_send else f"account-delete:scratch-b:{user_id}", budget if real_send else 2_000_000_000, DAY
        )
        if not (allocation and shared):
            await t.query(repo.ROLLBACK_ADMISSION)
            raise _unavailable(await retry_at(t, "sms-budget:day", DAY))
        await t.query(repo.RELEASE_ADMISSION)
        code = DEV_PHONE_CODE if settings.dev_codes() else f"{secrets.randbelow(1_000_000):06d}"
        now_ms = clock.ms(clock.now())
        expires_at = clock.from_ms(now_ms + CODE_TTL_MS)
        resend_at = clock.from_ms(now_ms + RESEND_MS)
        await t.query(repo.ISSUE_PENDING, [user_id, session_id, phone, code_hash_of(user_id, phone, code), expires_at, resend_at])
        send_code = code if real_send else None
    await _dispatch(db, user_id, phone, send_code)
    phone_text = format_phone(phone)
    assert phone_text is not None
    return {"phoneText": phone_text, "expiresAt": expires_at, "resendAt": resend_at, "attemptsLeft": MAX_ATTEMPTS}


async def deletion_code_verify(db: Db, user_id: str, session_id: str | None, code: str | None) -> ProofIssued:
    session_id = session_of(session_id)
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})
    async with tx() as t:
        user = await maybe_one(t, shared_repo.load_user("SHARE"), [user_id])

        async def drop() -> None:
            await t.query(repo.DELETE_PROOF, [user_id])

        row = await maybe_one(t, repo.LOAD_PROOF, [user_id])
        if row is None or row["state"] != "pending":
            outcome: ProofIssued | ProofError = {"error": fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})}
        elif clock.ms(row["expiresAt"]) <= clock.ms(clock.now()):
            outcome = {"error": fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})}
        elif row["attempts"] >= MAX_ATTEMPTS:
            outcome = {"error": fail.bad_request(ERROR_REASONS["too_many_attempts"], {"reason": "too_many_attempts"})}
        elif (
            user is None
            or row["sessionId"] != session_id
            or not await _live_session(t, session_id)
            or (user["phone"] or None) != row["phone"]
            or not user["verified"]
        ):
            await drop()
            outcome = {"error": proof_invalid()}
        else:
            attempts = row["attempts"] + 1
            await t.query(repo.BUMP_ATTEMPTS, [user_id, attempts])
            if not row["codeHash"] or not same_secret(code_hash_of(user_id, row["phone"] or "null", trim(code or "")), row["codeHash"]):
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
                proof = mint_proof()
                expires_at = clock.from_ms(clock.ms(clock.now()) + PROOF_MS)
                await t.query(repo.WRITE_PROVEN, [user_id, session_id, row["phone"], proof_hash_of(user_id, proof), expires_at])
                outcome = {"proof": proof, "expiresAt": expires_at}
    if "error" in outcome:
        raise outcome["error"]
    return outcome
