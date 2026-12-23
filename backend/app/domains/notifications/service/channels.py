from __future__ import annotations

import base64
import re
from typing import TYPE_CHECKING
from urllib.parse import urlencode

import httpx

from app.core import json as codec
from app.core import settings
from app.core import text as textlib

if TYPE_CHECKING:
    from app.domains.notifications.types import ApnsPush, Email, PushResult
from app.core.log import logger
from app.domains.notifications.service.apns import send_to_apns

RESEND_URL = "https://api.resend.com/emails"
TWILIO_PATH = "https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"

ERROR_NAME = re.compile(r"[A-Za-z]+\Z")


def provider_error_name(error: BaseException) -> str:
    if isinstance(error, httpx.TransportError):
        return "TypeError"
    name = type(error).__name__ if isinstance(error, BaseException) else ""
    return name if ERROR_NAME.fullmatch(name) else "Error"


async def send_email(email: Email) -> None:
    if settings.email_mode() == "log":
        at = re.search(r"@([^@]*)", email["to"])
        domain = at.group(1) if at else None
        logger.info("notify.email_dev", {"recipientDomain": domain, "subject": email["subject"]})
        return
    body = codec.text({"from": settings.raw("EMAIL_FROM"), "to": [email["to"]], "subject": email["subject"], "text": email["text"], "html": email["html"]})
    async with httpx.AsyncClient(timeout=None) as client:
        response = await client.post(
            RESEND_URL, headers={"Authorization": f"Bearer {settings.raw('RESEND_API_KEY')}", "Content-Type": "application/json"}, content=body.encode()
        )
    if response.status_code < 200 or response.status_code >= 300:
        raise RuntimeError(f"Resend {response.status_code}: {textlib.cut(response.text, 0, 200)}")


async def send_sms(to: str, body: str) -> bool:
    mode = settings.sms_mode()
    if mode == "off":
        return False
    if mode == "log":
        logger.info("notify.sms_dev", {"length": textlib.length(body)})
        return True
    sid = settings.raw("TWILIO_ACCOUNT_SID")
    token = settings.raw("TWILIO_AUTH_TOKEN")
    encoded = urlencode({"To": to, "From": settings.raw("TWILIO_FROM"), "Body": body}).replace("~", "%7E")
    async with httpx.AsyncClient(timeout=None) as client:
        response = await client.post(
            TWILIO_PATH.format(sid=sid),
            headers={"Authorization": f"Basic {base64.b64encode(f'{sid}:{token}'.encode()).decode()}", "Content-Type": "application/x-www-form-urlencoded"},
            content=encoded.encode(),
        )
    if response.status_code < 200 or response.status_code >= 300:
        raise RuntimeError(f"Twilio {response.status_code}: {textlib.cut(response.text, 0, 200)}")
    return True


async def send_push(push: ApnsPush) -> PushResult:
    mode = settings.push_mode()
    if mode == "off":
        return "skipped"
    if mode == "log":
        logger.info(
            "notify.push_dev", {"environment": push["environment"], "link": push["link"], "badge": push["badge"], "titleLength": textlib.length(push["title"])}
        )
        return "sent"
    return await send_to_apns(push)
