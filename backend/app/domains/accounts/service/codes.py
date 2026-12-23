from __future__ import annotations

import hmac
import math
import re
import secrets
from base64 import urlsafe_b64decode, urlsafe_b64encode
from datetime import datetime
from hashlib import sha256
from typing import TYPE_CHECKING, Literal, NoReturn

from app.core import background, clock, settings
from app.core import json as codec
from app.core.db import Db, current, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.log import logger
from app.core.ratelimit import bump, clear_limit, consume, is_limited
from app.core.text import fill, trim
from app.domains.accounts.repo import codes as repo
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.fixture_otp import fixture_otp_code, fixture_otp_ttl_ms
from app.domains.accounts.service.passwords import same_secret
from app.domains.accounts.service.sessions import create_session, revoke_user_sessions
from app.domains.notifications.service.channels import send_sms
from app.shared.phone import format_phone, to_north_american_phone
from app.shared.wording import AUTH_COPY, ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import AccountRow, CodePurpose, CodeSent, Device, Intent, IntentVerified, MintedCompletion, ReadCompletion, SignedIn

CODE_TTL_MS = 10 * 60_000

RESEND_MS = 30_000

MAX_ATTEMPTS = 5

MAX_WRONG_CODES_PER_DAY = 10

MAX_CODES_PER_DAY = 10

HOUR = 3600

DAY = 86_400

RESET_WINDOW_MS = 15 * 60_000

DEV_PHONE_CODE = "000000"

DEV_PASSWORD = "vamoverse-dev"

COMPLETION_MS = 10 * 60_000

DEVICE_TOKEN = re.compile(r"\A[0-9a-f]{64,200}\Z")

_NONCE_HEX = re.compile(r"\A[0-9a-f]{32}\Z")

_LOOPBACK = frozenset(["127.0.0.1", "::1", "::ffff:127.0.0.1"])

_INTENT_TEXT = {
    "signUp": lambda code: f"Vamoverse sign-up code: {code}. It expires in 10 minutes.",
    "signIn": lambda code: f"Vamoverse sign-in code: {code}. It expires in 10 minutes.",
    "resetPassword": lambda code: f"Vamoverse password reset code: {code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.",
}


def require_phone(raw: str) -> str:
    try:
        phone: str | None = normalize_phone(raw)
    except Exception:
        phone = None
    if not phone:
        raise fail.bad_request(ERROR_REASONS["invalid_phone"], {"reason": "invalid_phone", "field": "phone"})
    if not to_north_american_phone(phone):
        raise fail.bad_request("Only US and Canada mobile numbers are supported for now.", {"reason": "phone_not_supported", "field": "phone"})
    return phone


def counts_ip(ip: str | None) -> bool:
    return bool(ip) and not (settings.dev_tools_enabled() and ip in _LOOPBACK)


async def retry_at(db: Db, key: str, window_seconds: int) -> datetime:
    row = await maybe_one(db, repo.RETRY_AT, [key])
    start_ms = clock.ms(row["start"]) if row else clock.ms(clock.now())
    return clock.from_ms(start_ms + window_seconds * 1000)


def _wait_text(until: datetime) -> str:
    minutes = max(1, math.ceil((clock.ms(until) - clock.ms(clock.now())) / 60_000))
    if minutes < 60:
        return f"{minutes} {'minute' if minutes == 1 else 'minutes'}"
    hours = math.ceil(minutes / 60)
    return f"{hours} {'hour' if hours == 1 else 'hours'}"


async def too_many(db: Db, key: str, window_seconds: int) -> NoReturn:
    at = await retry_at(db, key, window_seconds)
    raise fail.rate_limited({"reason": "rate_limited", "retryAt": at}, fill(AUTH_COPY["tryAgainIn"], wait=_wait_text(at)))


async def within_text_budget(db: Db) -> bool:
    budget = settings.sms_daily_budget()
    used = await bump(db, "sms-budget:day", DAY)
    if used == math.ceil(budget * 0.8):
        logger.error("auth.sms_budget_80", {"used": used, "budget": budget})
    if used == budget + 1:
        logger.error("auth.sms_budget_reached", {"budget": budget})
    return used <= budget


async def within_invite_text_budget(db: Db) -> bool:
    if await bump(db, "sms-budget:invites:day", DAY) > settings.sms_daily_budget() // 2:
        return False
    return await within_text_budget(db)


async def _spend_text_budget(db: Db) -> None:
    if not await within_text_budget(db):
        raise fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable"})


async def account_for(db: Db, phone: str) -> AccountRow | None:
    return await maybe_one(db, repo.ACCOUNT_FOR, [phone])


async def _text_code(phone: str, code: str) -> None:
    try:
        sent = await send_sms(phone, f"Your Vamoverse code is {code}. It expires in 10 minutes.")
    except Exception as error:
        logger.error("auth.sms_failed", {"error": error})
        sent = False
    if not sent:
        raise fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable"})


async def limit(db: Db, keys: list[tuple[str, int, int]]) -> None:
    for key, maximum, window in keys:
        if not await consume(db, key, maximum, window):
            await too_many(db, key, window)


def _code_hash(phone: str, purpose: CodePurpose, code: str) -> str:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), f"{phone}:{purpose}:{code}".encode(), sha256).hexdigest()


async def issue_code(db: Db, phone: str, purpose: CodePurpose, ip: str | None) -> CodeSent:
    live = await maybe_one(db, repo.ISSUE_LIVE, [phone])
    if live and live["resendAt"] > clock.now():
        raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": live["resendAt"]})
    if await is_limited(db, _wrong_codes_key(phone), MAX_WRONG_CODES_PER_DAY, DAY):
        raise await _code_locked(db, phone)
    await limit(
        db,
        [
            *([(f"phone-code:ip:{ip}", 60, HOUR)] if counts_ip(ip) else []),
            (f"phone-code:number:{phone}", 5, HOUR),
            (f"phone-code:day:{phone}", MAX_CODES_PER_DAY, DAY),
        ],
    )
    code = DEV_PHONE_CODE if settings.dev_codes() else f"{secrets.randbelow(1_000_000):06d}"
    if not settings.dev_codes():
        await _spend_text_budget(db)
        await _text_code(phone, code)
    now_ms = clock.ms(clock.now())
    expires_at = clock.from_ms(now_ms + (fixture_otp_ttl_ms() or CODE_TTL_MS))
    resend_at = clock.from_ms(now_ms + RESEND_MS)
    await db.query(repo.ISSUE_UPSERT, [phone, purpose, _code_hash(phone, purpose, code), expires_at, resend_at])
    phone_text = format_phone(phone)
    assert phone_text is not None
    return {"phone": phone, "phoneText": phone_text, "expiresAt": expires_at, "resendAt": resend_at, "attemptsLeft": MAX_ATTEMPTS}


def _wrong_codes_key(phone: str) -> str:
    return f"auth-code:wrong:{phone}"


async def _code_locked(db: Db, phone: str) -> NoReturn:
    raise fail.rate_limited({"reason": "code_locked", "retryAt": await retry_at(db, _wrong_codes_key(phone), DAY)})


def _intent_hash(phone: str, intent: Intent, code: str) -> str:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), f"{phone}:{intent}:v2:{code}".encode(), sha256).hexdigest()


def _completion_key() -> bytes:
    return hmac.new(settings.secret("AUTH_SECRET").encode(), b"vamoverse:signup-complete:key", sha256).digest()


def _mint_completion(phone: str) -> MintedCompletion:
    issued_at = clock.ms(clock.now())
    claims = {"p": phone, "i": issued_at, "e": issued_at + COMPLETION_MS, "n": secrets.token_bytes(16).hex()}
    body = urlsafe_b64encode(codec.text(claims).encode()).rstrip(b"=").decode()
    mac = urlsafe_b64encode(hmac.new(_completion_key(), body.encode(), sha256).digest()).rstrip(b"=").decode()
    return {"completionToken": f"{body}.{mac}", "expiresAt": clock.from_ms(claims["e"])}


def read_completion(token: str) -> ReadCompletion | None:
    dot = token.find(".")
    if dot <= 0:
        return None
    body = token[:dot]
    if not same_secret(token[dot + 1 :], urlsafe_b64encode(hmac.new(_completion_key(), body.encode(), sha256).digest()).rstrip(b"=").decode()):
        return None
    try:
        claims = codec.loads(urlsafe_b64decode(body + "=" * (-len(body) % 4)).decode("utf8"))
    except (ValueError, UnicodeDecodeError):
        return None
    if (
        not isinstance(claims, dict)
        or not isinstance(claims.get("p"), str)
        or not isinstance(claims.get("e"), (int, float))
        or not isinstance(claims.get("n"), str)
        or not _NONCE_HEX.match(claims["n"])
    ):
        return None
    if isinstance(claims["e"], bool) or not math.isfinite(claims["e"]):
        return None
    return {"phone": claims["p"], "nonce": claims["n"]} if claims["e"] > clock.ms(clock.now()) else None


def _resend_key(intent: Intent, phone: str) -> str:
    return f"intent-resend:{intent}:{phone}"


async def send_intent_code(db: Db, raw_phone: str, intent: Intent, ip: str | None) -> CodeSent:
    phone = require_phone(raw_phone)
    if not settings.dev_codes() and await is_limited(db, "sms-budget:day", settings.sms_daily_budget(), DAY):
        raise fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable"})
    if not await consume(db, _resend_key(intent, phone), 1, RESEND_MS // 1000):
        raise fail.rate_limited({"reason": "resend_too_soon", "resendAt": await retry_at(db, _resend_key(intent, phone), RESEND_MS // 1000)})
    if await is_limited(db, _wrong_codes_key(phone), MAX_WRONG_CODES_PER_DAY, DAY):
        raise await _code_locked(db, phone)
    await limit(
        db,
        [
            *([(f"phone-code:ip:{ip}", 60, HOUR)] if counts_ip(ip) else []),
            (f"phone-code:number:{phone}", 5, HOUR),
            (f"phone-code:day:{phone}", MAX_CODES_PER_DAY, DAY),
        ],
    )
    account = await account_for(db, phone)
    eligible = (intent == "signUp" and account is None) or (intent != "signUp" and account is not None)
    code = DEV_PHONE_CODE if settings.dev_codes() else f"{secrets.randbelow(1_000_000):06d}"
    now_ms = clock.ms(clock.now())
    expires_at = clock.from_ms(now_ms + (fixture_otp_ttl_ms() or CODE_TTL_MS))
    resend_at = clock.from_ms(now_ms + RESEND_MS)
    await db.query(repo.ISSUE_UPSERT, [phone, intent, _intent_hash(phone, intent, code) if eligible else secrets.token_bytes(32).hex(), expires_at, resend_at])

    snapshot = current()

    async def deliver() -> None:
        if not eligible or settings.dev_codes():
            return
        if not await within_text_budget(snapshot):
            logger.error("auth.sms_failed", {"reason": "budget"})
            return
        try:
            if not await send_sms(phone, _INTENT_TEXT[intent](code)):
                logger.error("auth.sms_failed", {"reason": "not_sent"})
        except Exception as error:
            logger.error("auth.sms_failed", {"error": error})

    try:
        background.after("send-intent-sms", deliver())
    except Exception as error:
        logger.error("auth.after_unavailable", {"error": error})
        raise fail.unavailable(ERROR_REASONS["auth_unavailable"], {"reason": "auth_unavailable"}) from error
    phone_text = format_phone(phone)
    assert phone_text is not None
    return {"phone": phone, "phoneText": phone_text, "expiresAt": expires_at, "resendAt": resend_at, "attemptsLeft": MAX_ATTEMPTS}


async def verify_intent_code(db: Db, raw_phone: str, raw_code: str, intent: Intent, device: Device | None = None) -> IntentVerified:
    phone = require_phone(raw_phone)
    code = trim(raw_code)
    if await is_limited(db, _wrong_codes_key(phone), MAX_WRONG_CODES_PER_DAY, DAY):
        raise await _code_locked(db, phone)
    fixture = fixture_otp_code()
    fixture_accept = fixture is not None and code == fixture
    rows = await db.query(repo.INTENT_CLAIM, [phone, MAX_ATTEMPTS, intent])
    claimed = rows[0] if rows else None
    if claimed is None and not fixture_accept:
        row = await maybe_one(db, repo.INTENT_ROW, [phone, intent])
        if row is None:
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
        if row["attempts"] >= MAX_ATTEMPTS:
            raise fail.bad_request(ERROR_REASONS["too_many_attempts"], {"reason": "too_many_attempts"})
        raise fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})
    tries = await bump(db, _wrong_codes_key(phone), DAY)
    if tries > MAX_WRONG_CODES_PER_DAY:
        raise await _code_locked(db, phone)
    if not fixture_accept and claimed is not None and not same_secret(claimed["codeHash"], _intent_hash(phone, intent, code)):
        if tries >= MAX_WRONG_CODES_PER_DAY:
            await db.query(repo.DELETE_CODES, [phone])
            raise await _code_locked(db, phone)
        attempts_left = max(0, MAX_ATTEMPTS - claimed["attempts"])
        raise fail.bad_request(
            ERROR_REASONS["code_wrong"] if attempts_left else ERROR_REASONS["too_many_attempts"],
            {"reason": "code_wrong" if attempts_left else "too_many_attempts", "attemptsLeft": attempts_left, "field": "code"},
        )
    if claimed is not None:
        consumed = await db.query(repo.INTENT_CONSUME, [phone, claimed["attempts"], intent])
        if not consumed:
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
    await clear_limit(db, _wrong_codes_key(phone))
    account = await account_for(db, phone)
    if intent == "signUp":
        if account and not fixture_accept:
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
        return _mint_completion(phone)
    if not account and not fixture_accept:
        raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
    finished = await finish(db, account["id"] if account else new_id("usr"), phone, intent, device or {})
    return {"session": finished["session"], "next": finished["next"], "actor": finished["actor"]}


def sign_up_unavailable() -> AppError:
    return fail.conflict("That didn’t work. Sign in with your number, or start again.", {"reason": "sign_up_unavailable"})


def reset_required() -> AppError:
    return fail.forbidden("Start from Forgot password to set a new password.", {"reason": "reset_required"})


async def send_code(db: Db, raw_phone: str, purpose: Literal["signIn", "resetPassword"], ip: str | None) -> CodeSent:
    phone = require_phone(raw_phone)
    if not await account_for(db, phone):
        raise fail.bad_request(ERROR_REASONS["no_account"], {"reason": "no_account", "field": "phone"})
    return await issue_code(db, phone, purpose, ip)


async def finish(db: Db, user_id: str, phone: str, purpose: Literal["signIn", "resetPassword", "signUp"] | None, device: Device) -> SignedIn:
    actor = await ensure_actor(db, {"id": user_id, "phone": phone, "phoneConfirmed": True})
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    nxt = "setPassword" if purpose == "resetPassword" or purpose == "signUp" else fresh["next"]
    password_reset_until = clock.from_ms(clock.ms(clock.now()) + RESET_WINDOW_MS) if purpose == "resetPassword" else None
    session = await create_session(
        db,
        fresh["userId"],
        device.get("client") or "app",
        user_agent=device.get("userAgent"),
        password_reset_until=password_reset_until,
        primary_proof=None if purpose == "resetPassword" else True,
    )
    if purpose == "resetPassword":
        await revoke_user_sessions(db, fresh["userId"], session["token"], True)
    return {"session": session, "next": nxt, "actor": fresh}


async def verify_code(db: Db, raw_phone: str, raw_code: str, device: Device | None = None) -> SignedIn:
    phone = require_phone(raw_phone)
    code = trim(raw_code)
    if await is_limited(db, _wrong_codes_key(phone), MAX_WRONG_CODES_PER_DAY, DAY):
        raise await _code_locked(db, phone)
    fixture = fixture_otp_code()
    fixture_accept = fixture is not None and code == fixture
    rows = await db.query(repo.CODE_CLAIM, [phone, MAX_ATTEMPTS])
    claimed = rows[0] if rows else None
    if claimed is None and not fixture_accept:
        row = await maybe_one(db, repo.CODE_ROW, [phone])
        if row is None:
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
        if row["attempts"] >= MAX_ATTEMPTS:
            raise fail.bad_request(ERROR_REASONS["too_many_attempts"], {"reason": "too_many_attempts"})
        raise fail.bad_request(ERROR_REASONS["code_expired"], {"reason": "code_expired"})
    tries = await bump(db, _wrong_codes_key(phone), DAY)
    if tries > MAX_WRONG_CODES_PER_DAY:
        raise await _code_locked(db, phone)
    if not fixture_accept and claimed is not None and not same_secret(claimed["codeHash"], _code_hash(phone, claimed["purpose"], code)):
        if tries >= MAX_WRONG_CODES_PER_DAY:
            await db.query(repo.DELETE_CODES, [phone])
            raise await _code_locked(db, phone)
        attempts_left = max(0, MAX_ATTEMPTS - claimed["attempts"])
        raise fail.bad_request(
            ERROR_REASONS["code_wrong"] if attempts_left else ERROR_REASONS["too_many_attempts"],
            {"reason": "code_wrong" if attempts_left else "too_many_attempts", "attemptsLeft": attempts_left, "field": "code"},
        )
    if claimed is not None:
        consumed = await db.query(repo.CODE_CONSUME, [phone, claimed["attempts"]])
        if not consumed:
            raise fail.bad_request(ERROR_REASONS["no_code"], {"reason": "no_code"})
    await clear_limit(db, _wrong_codes_key(phone))
    if claimed is not None:
        purpose = claimed["purpose"]
    else:
        row = await maybe_one(db, repo.CODE_PURPOSE_ROW, [phone])
        purpose = row["purpose"] if row else "signIn"
    account = await account_for(db, phone)
    return await finish(db, account["id"] if account else new_id("usr"), phone, purpose, device or {})
