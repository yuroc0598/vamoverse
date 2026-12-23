from __future__ import annotations

import hmac
import re
import secrets
from datetime import datetime
from hashlib import sha256
from typing import TYPE_CHECKING, TypeGuard

from app.core import background, clock, settings
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail, is_unique_violation
from app.core.ids import new_id
from app.core.log import logger
from app.core.ratelimit import bump, clear_limit, consume, is_limited, try_consume
from app.core.text import trim
from app.domains.accounts.repo import phone_change as repo
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.codes import (
    CODE_TTL_MS,
    DAY,
    DEV_PHONE_CODE,
    HOUR,
    MAX_ATTEMPTS,
    RESEND_MS,
    counts_ip,
    limit,
    require_phone,
    retry_at,
    same_secret,
    too_many,
)
from app.domains.accounts.service.fixture_otp import fixture_otp_code, fixture_otp_ttl_ms
from app.domains.accounts.service.sessions import revoke_assistant_access

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.accounts.types import (
        ChallengeRow,
        IssueBase,
        IssuedChallenge,
        PasswordUserRow,
        PhoneCodeSent,
        PhoneSwapped,
        ProofError,
        SessionProof,
        SwappedFlag,
    )
from app.domains.accounts.service.sign_in import try_password, wrong_password
from app.domains.notifications.service.channels import send_sms
from app.domains.notifications.service.phone_change_notices import safe_provider_error
from app.shared.phone import format_phone
from app.shared.wording import AUTH_COPY, ERROR_REASONS

PROOF_MS = 10 * 60_000
WRONG_PER_DAY = 10
SIGN_IN_CODES_PER_DAY = 10

_INVALID_EMAIL = re.compile(r"@invalid$", re.IGNORECASE)


def _stamp_of(value: str | None) -> str:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), f"phone-change-credential:{value}".encode(), sha256).hexdigest() if value else "none"


def _change_hash(user_id: str, phone: str, code: str) -> str:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), f"change:{user_id}:{phone}:{code}".encode(), sha256).hexdigest()


def _reauth_required() -> AppError:
    return fail.forbidden(ERROR_REASONS["reauth_required"], {"reason": "reauth_required"})


def _unavailable(retry: datetime) -> AppError:
    return fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable", "retryAt": retry})


def _phone_changed() -> AppError:
    return fail.conflict(ERROR_REASONS["phone_changed"], {"reason": "phone_changed"})


def _wrong_key(user_id: str) -> str:
    return f"phone-change-wrong:{user_id}"


async def _wrong_code(t: Db, user_id: str, attempts: int) -> ProofError:
    tries = await bump(t, _wrong_key(user_id), DAY)
    if tries >= WRONG_PER_DAY:
        await t.query(repo.DELETE_CHALLENGE, [user_id])
        return {"error": fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(t, _wrong_key(user_id), DAY)})}
    attempts_left = max(0, MAX_ATTEMPTS - attempts)
    return {
        "error": fail.bad_request(
            ERROR_REASONS["code_wrong"] if attempts_left else ERROR_REASONS["too_many_attempts"],
            {"reason": "code_wrong" if attempts_left else "too_many_attempts", "attemptsLeft": attempts_left, "field": "code"},
        )
    }


async def _load_user(db: Db, user_id: str, lock: str) -> PasswordUserRow:
    row = await maybe_one(db, repo.load_user(lock), [user_id])
    if row is None:
        raise _reauth_required()
    return row


async def _session_proof(db: Db, session_id: str) -> SessionProof:
    row = await maybe_one(db, repo.SESSION_PROOF, [session_id])
    return {"live": row is not None, "proofAt": row["proofAt"] if row else None}


def _proof_fresh(proof_at: Instant | None) -> TypeGuard[Instant]:
    return proof_at is not None and clock.ms(clock.now()) - clock.ms(proof_at) <= PROOF_MS and clock.ms(proof_at) <= clock.ms(clock.now())


def _code_sent(phone: str, expires_at: Instant, resend_at: Instant) -> PhoneCodeSent:
    phone_text = format_phone(phone)
    assert phone_text is not None
    return {"phone": phone, "phoneText": phone_text, "expiresAt": expires_at, "resendAt": resend_at, "attemptsLeft": MAX_ATTEMPTS}


def _sms_text(code: str) -> str:
    return f"Vamoverse code to change your phone number: {code}. It expires in 10 minutes. If you didn't ask for it, ignore this text."


async def _charge_account_throttles(db: Db, user_id: str, session_id: str, ip: str | None) -> None:
    await limit(
        db,
        [
            *([(f"phone-change:ip:{ip}", 60, HOUR)] if counts_ip(ip) else []),
            (f"phone-change:user:{user_id}", 5, HOUR),
            (f"phone-change:user-day:{user_id}", 10, DAY),
            (f"phone-change:session:{session_id}", 5, HOUR),
        ],
    )


async def _gate_locked(db: Db, user_id: str) -> None:
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})


async def _gate_capacity(db: Db) -> None:
    if settings.dev_codes():
        return
    budget = settings.sms_daily_budget()
    shared = await is_limited(db, "sms-budget:day", budget, DAY)
    allocation = await is_limited(db, "sms-budget:phone-change:day", max(1, budget // 10), DAY)
    if not shared and not allocation:
        return
    times = [
        *([await retry_at(db, "sms-budget:day", DAY)] if shared else []),
        *([await retry_at(db, "sms-budget:phone-change:day", DAY)] if allocation else []),
    ]
    raise _unavailable(clock.from_ms(max(clock.ms(d) for d in times)))


async def _gate_resend(db: Db, phone: str) -> None:
    key = f"phone-change:resend:{phone}"
    if not await consume(db, key, 1, RESEND_MS // 1000):
        raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": await retry_at(db, key, RESEND_MS // 1000)})


async def _issue(db: Db, user_id: str, phone: str, user: PasswordUserRow, base: IssueBase) -> IssuedChallenge:
    occupied = bool(await maybe_one(db, repo.OCCUPIED, [phone, user_id]))
    own = user["phone"] == phone
    number_ok = await try_consume(db, f"phone-change:number:{phone}", 3, HOUR) and await try_consume(db, f"phone-change:number-day:{phone}", 5, DAY)
    buckets_ok = await try_consume(db, f"phone-code:number:{phone}", 5, HOUR) and await try_consume(db, f"phone-code:day:{phone}", SIGN_IN_CODES_PER_DAY, DAY)
    deliverable = not occupied and not own and number_ok and buckets_ok
    real_send = deliverable and not settings.dev_codes()
    budget = settings.sms_daily_budget()
    await db.query(repo.SAVEPOINT_ADMISSION)
    allocation = await try_consume(
        db, "sms-budget:phone-change:day" if real_send else f"phone-change:scratch:{user_id}", max(1, budget // 10) if real_send else 2_000_000_000, DAY
    )
    shared = allocation and await try_consume(
        db, "sms-budget:day" if real_send else f"phone-change:scratch-b:{user_id}", budget if real_send else 2_000_000_000, DAY
    )
    if real_send and not (allocation and shared):
        await db.query(repo.ROLLBACK_ADMISSION)
        deliverable = False
    await db.query(repo.RELEASE_ADMISSION)
    code = DEV_PHONE_CODE if settings.dev_codes() else f"{secrets.randbelow(1_000_000):06d}"
    code_hash = _change_hash(user_id, phone, code) if deliverable else secrets.token_bytes(32).hex()
    now_ms = clock.ms(clock.now())
    expires_at = clock.from_ms(now_ms + (fixture_otp_ttl_ms() or CODE_TTL_MS))
    resend_at = clock.from_ms(now_ms + RESEND_MS)
    await db.query(
        repo.ISSUE_UPSERT,
        [user_id, base["sessionId"], user["phone"], phone, base["reauth"], base["proofAt"], base["stamp"], code_hash, deliverable, expires_at, resend_at],
    )
    return {"expiresAt": expires_at, "resendAt": resend_at, "sendCode": code if real_send and deliverable else None}


async def _dispatch(db: Db, user_id: str, phone: str, send_code: str | None) -> None:
    if not send_code:
        return

    async def deliver() -> None:
        try:
            if not await send_sms(phone, _sms_text(send_code)):
                logger.error("phone_change.sms_not_sent", {"userId": user_id})
        except Exception as error:
            logger.error("phone_change.sms_failed", {"userId": user_id, "reason": safe_provider_error(error)})

    try:
        background.after("phone-change-sms", deliver())
    except Exception as error:
        logger.error("phone_change.after_unavailable", {"userId": user_id, "reason": safe_provider_error(error)})
        await db.query(repo.DELETE_CHALLENGE, [user_id])
        raise _unavailable(await retry_at(db, f"phone-change:resend:{phone}", RESEND_MS // 1000)) from error


async def change_phone_start(db: Db, user_id: str, session_id: str | None, ip: str | None, phone: str | None, current_password: str | None) -> PhoneCodeSent:
    if not session_id:
        raise _reauth_required()
    phone = require_phone(phone or "")
    await _gate_locked(db, user_id)
    await _gate_capacity(db)
    await _charge_account_throttles(db, user_id, session_id, ip)
    pre = await maybe_one(db, repo.PRE_CHECK, [user_id])
    if pre is None:
        raise _reauth_required()
    proof_at = None
    if pre["hash"]:
        reauth = "password"
        if not current_password:
            raise fail.bad_request(AUTH_COPY["currentPasswordNeeded"], {"reason": "current_password_required", "field": "currentPassword"})
        hour = await bump(db, f"phone-change:pw:{user_id}", HOUR)
        day = await bump(db, f"phone-change:pw-day:{user_id}", DAY)
        if hour > 10:
            await too_many(db, f"phone-change:pw:{user_id}", HOUR)
        if day > 30:
            await too_many(db, f"phone-change:pw-day:{user_id}", DAY)
        tried = await try_password(db, pre["phone"] or user_id, current_password, pre["hash"])
        if not tried["ok"]:
            raise wrong_password(tried["left"], "currentPassword")
    else:
        reauth = "sign_in"
        proof = await _session_proof(db, session_id)
        if not proof["live"] or not _proof_fresh(proof["proofAt"]):
            raise _reauth_required()
        proof_at = proof["proofAt"]
    await _gate_resend(db, phone)
    async with tx() as t:
        user = await _load_user(t, user_id, "SHARE")
        if not user["verified"]:
            raise _reauth_required()
        if _stamp_of(user["hash"]) != _stamp_of(pre["hash"]):
            raise _reauth_required()
        if reauth == "sign_in":
            proof = await _session_proof(t, session_id)
            if not proof["live"] or not _proof_fresh(proof["proofAt"]):
                raise _reauth_required()
            proof_at = proof["proofAt"]
        out = await _issue(t, user_id, phone, user, {"sessionId": session_id, "reauth": reauth, "proofAt": proof_at, "stamp": _stamp_of(user["hash"])})
    await _dispatch(db, user_id, phone, out["sendCode"])
    return _code_sent(phone, out["expiresAt"], out["resendAt"])


async def change_phone_resend(db: Db, user_id: str, session_id: str | None, ip: str | None, phone: str | None) -> PhoneCodeSent:
    if not session_id:
        raise _reauth_required()
    phone = require_phone(phone or "")
    await _gate_locked(db, user_id)
    await _gate_capacity(db)
    await _charge_account_throttles(db, user_id, session_id, ip)
    await _gate_resend(db, phone)
    async with tx() as t:
        user = await _load_user(t, user_id, "SHARE")
        ch = await maybe_one(t, repo.CHALLENGE_RESEND, [user_id])
        if ch is None or ch["newPhone"] != phone or clock.ms(ch["expiresAt"]) <= clock.ms(clock.now()):
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
        if ch["sessionId"] != session_id or _stamp_of(user["hash"]) != ch["stamp"] or not user["verified"]:
            raise _reauth_required()
        if clock.ms(ch["resendAt"]) > clock.ms(clock.now()):
            raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": ch["resendAt"]})
        if ch["reauth"] == "sign_in":
            proof = await _session_proof(t, session_id)
            if not proof["live"] or not _proof_fresh(proof["proofAt"]) or not ch["proofAt"] or clock.ms(proof["proofAt"]) != clock.ms(ch["proofAt"]):
                raise _reauth_required()
        out = await _issue(t, user_id, phone, user, {"sessionId": session_id, "reauth": ch["reauth"], "proofAt": ch["proofAt"], "stamp": ch["stamp"]})
    await _dispatch(db, user_id, phone, out["sendCode"])
    return _code_sent(phone, out["expiresAt"], out["resendAt"])


async def _finish_swap(t: Db, user_id: str, session_id: str, phone: str, ch: ChallengeRow) -> SwappedFlag:
    await t.query(repo.DELETE_CHALLENGE, [user_id])
    await clear_limit(t, _wrong_key(user_id))
    email = await maybe_one(t, repo.EMAIL_OF, [user_id])
    prev_email = email["email"] if email and email["email"] and not _INVALID_EMAIL.search(email["email"]) else None
    last4 = phone[-4:]
    if ch["fromPhone"]:
        await t.query(repo.NOTICE_INSERT, [new_id("pcn"), user_id, ch["fromPhone"], prev_email, last4, "pending" if prev_email else "skipped"])
    await t.query(repo.REVOKE_OTHERS, [user_id, session_id])
    await t.query(repo.DELETE_OTHER_DEVICES, [user_id, session_id])
    return {"swapped": ch["fromPhone"] or ""}


async def change_phone_verify(db: Db, user_id: str, session_id: str | None, phone: str | None, code: str | None) -> PhoneSwapped:
    if not session_id:
        raise _reauth_required()
    phone = require_phone(phone or "")
    if await is_limited(db, _wrong_key(user_id), WRONG_PER_DAY, DAY):
        raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_key(user_id), DAY)})
    async with tx() as t:
        user = await _load_user(t, user_id, "UPDATE")
        ch = await maybe_one(t, repo.CHALLENGE_VERIFY, [user_id])

        async def drop() -> None:
            await t.query(repo.DELETE_CHALLENGE, [user_id])

        outcome: ProofError | SwappedFlag | None = None
        if ch is None or ch["newPhone"] != phone:
            outcome = {"error": fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})}
        elif clock.ms(ch["expiresAt"]) <= clock.ms(clock.now()):
            outcome = {"error": fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})}
        elif ch["attempts"] >= MAX_ATTEMPTS:
            outcome = {"error": fail.bad_request(ERROR_REASONS["too_many_attempts"], {"reason": "too_many_attempts"})}
        else:
            session = await _session_proof(t, session_id)
            if ch["sessionId"] != session_id or not session["live"]:
                await drop()
                outcome = {"error": _reauth_required()}
            elif (user["phone"] or None) != (ch["fromPhone"] or None) or (ch["fromPhone"] is not None and not user["verified"]):
                await drop()
                outcome = {"error": _phone_changed()}
            elif _stamp_of(user["hash"]) != ch["stamp"] or (
                ch["reauth"] == "sign_in"
                and (not _proof_fresh(session["proofAt"]) or not ch["proofAt"] or clock.ms(session["proofAt"]) != clock.ms(ch["proofAt"]))
            ):
                await drop()
                outcome = {"error": _reauth_required()}
            else:
                attempts = ch["attempts"] + 1
                await t.query(repo.BUMP_ATTEMPTS, [user_id, attempts])
                given = _change_hash(user_id, phone, trim(code or ""))
                code_matches = ch["codeHash"] is not None and same_secret(given, ch["codeHash"])
                fixture = fixture_otp_code()
                matches = (ch["deliverable"] and code_matches) or (fixture is not None and trim(code or "") == fixture)
                swapped = False
                if matches:
                    await t.query(repo.SAVEPOINT_SWAP)
                    try:
                        rows = await t.query(repo.SWAP_PHONE, [user_id, phone, ch["fromPhone"]])
                    except Exception as error:
                        if not is_unique_violation(error):
                            raise
                        await t.query(repo.ROLLBACK_SWAP)
                        await t.query(repo.RELEASE_SWAP)
                    else:
                        if not rows:
                            await t.query(repo.ROLLBACK_SWAP)
                            await drop()
                            outcome = {"error": _phone_changed()}
                        else:
                            swapped = True
                            await t.query(repo.RELEASE_SWAP)
                if not swapped and (outcome is None or "error" not in outcome):
                    outcome = await _wrong_code(t, user_id, attempts)
                if swapped:
                    outcome = await _finish_swap(t, user_id, session_id, phone, ch)
    if outcome is not None and "error" in outcome:
        raise outcome["error"]
    await revoke_assistant_access(db, user_id)
    logger.info("account.phone_changed", {"userId": user_id, "sessionId": session_id})
    fresh = await load_actor(db, user_id)
    assert fresh is not None
    return {"actor": fresh, "phone": phone, "phoneText": format_phone(phone)}
