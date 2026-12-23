from __future__ import annotations

import re

from app.core import settings
from app.core.db import Db, tx
from app.core.log import logger
from app.domains.accounts.service.codes import within_text_budget
from app.domains.notifications.repo import phone_change_notices as repo
from app.domains.notifications.service.channels import provider_error_name, send_email, send_sms

MAX_ATTEMPTS = 5
REDACTED = "redacted"

NOTICE_SUBJECT = "Your Vamoverse mobile number changed"

PROVIDER_STATUS = re.compile(r"^(Twilio|Resend)\s+(\d{3})", re.IGNORECASE)
LONG_DIGITS = re.compile(r"\d{6,}")


def _notice_text(last4: str) -> str:
    return f"The mobile number on your Vamoverse account changed to one ending in {last4}. If you didn’t make this change, contact Vamoverse support."


def _notice_html(last4: str) -> str:
    return (
        '<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#FAF9F6;padding:24px">'
        '<div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:24px;border:1px solid #eee">'
        f'<h1 style="font-size:18px;margin:0 0 8px">{NOTICE_SUBJECT}</h1>'
        f'<p style="font-size:15px;line-height:1.5;color:#333">{_notice_text(last4)}</p></div></body></html>'
    )


def safe_provider_error(error: BaseException) -> str:
    message = str(error)
    status = PROVIDER_STATUS.match(message)
    if status:
        return f"{status.group(1).lower()}_{status.group(2)}"
    return LONG_DIGITS.sub("", f"provider_error_{provider_error_name(error)}")


async def deliver_phone_change_notices(db: Db, limit: int = 20) -> int:
    async with tx() as t:
        due = await t.query(repo.CLAIM, [limit])
    for n in due:
        sms = n["smsStatus"]
        email = n["emailStatus"]
        errors: list[str] = []
        give_up = n["attempts"] >= MAX_ATTEMPTS
        if sms == "pending":
            if settings.sms_mode() == "off":
                sms = "failed"
                await db.query(repo.SMS_OFF, [n["id"]])
                logger.error("phone_change.notice_sms_not_sent", {"noticeId": n["id"], "userId": n["userId"]})
            else:
                allowed = True
                if not n["smsCharged"]:
                    allowed = settings.dev_codes() or await within_text_budget(db)
                    await db.query(repo.SMS_BUDGET_OK if allowed else repo.SMS_BUDGET_SKIP, [n["id"]])
                    if not allowed:
                        sms = "skipped"
                        logger.warn("phone_change.notice_sms_suppressed", {"noticeId": n["id"], "userId": n["userId"], "reason": "budget"})
                if allowed:
                    try:
                        if await send_sms(n["prevPhone"], _notice_text(n["last4"])):
                            sms = "sent"
                        else:
                            sms = "failed"
                            logger.error("phone_change.notice_sms_not_sent", {"noticeId": n["id"], "userId": n["userId"]})
                        await db.query(repo.SMS_SENT, [n["id"], sms])
                    except Exception as error:
                        errors.append(safe_provider_error(error))
        if email == "pending":
            if not n["prevEmail"]:
                email = "skipped"
                await db.query(repo.EMAIL_SKIPPED, [n["id"]])
            else:
                try:
                    await send_email({"to": n["prevEmail"], "subject": NOTICE_SUBJECT, "text": _notice_text(n["last4"]), "html": _notice_html(n["last4"])})
                    email = "sent"
                    await db.query(repo.EMAIL_SENT, [n["id"]])
                except Exception as error:
                    errors.append(safe_provider_error(error))
        if give_up:
            if sms == "pending":
                sms = "failed"
            if email == "pending":
                email = "failed"
            if errors:
                logger.error("phone_change.notice_failed", {"noticeId": n["id"], "userId": n["userId"], "attempts": n["attempts"]})
        elif errors:
            logger.warn("phone_change.notice_retry", {"noticeId": n["id"], "userId": n["userId"], "attempts": n["attempts"]})
        await db.query(repo.FINISH, [n["id"], sms, email, " | ".join(errors)[:300] or None, 2 ** min(n["attempts"], 6)])
        if sms != "pending" and email != "pending":
            await db.query(repo.REDACT, [n["id"], REDACTED])
    await db.query(repo.PRUNE_NOTICES)
    await db.query(repo.PRUNE_CHALLENGES)
    return len(due)
