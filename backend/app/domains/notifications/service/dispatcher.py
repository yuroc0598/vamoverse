import re

import httpx

from app.core import clock, settings
from app.core import text as textlib
from app.core.db import Db, tx
from app.core.errors import AppError
from app.core.log import logger
from app.domains.accounts.service.accounts import load_actor
from app.domains.accounts.service.tabs import icon_counts
from app.domains.devices.service.devices import devices_for, forget_device
from app.domains.notifications.repo import dispatcher as repo
from app.domains.notifications.service.channels import send_email, send_push, send_sms
from app.domains.notifications.service.occurrence import current_start, is_timed_kind, timely
from app.domains.notifications.service.phone_change_notices import deliver_phone_change_notices
from app.domains.notifications.service.preferences import DEFAULT_PREFERENCES, kind_enabled, quiet_until, read_preferences_for
from app.domains.notifications.types import DueNotification, NotificationPreferences, RenderedEmail
from app.shared.wording import DEFAULT_TIME_ZONE

SMS_KINDS = frozenset(
    [
        "session.cancelled",
        "session.moved",
        "waitlist.offered",
        "waitlist.confirmed",
        "booking.invited",
        "reminder.2h",
        "payment.failed",
        "payment.card_needed",
        "booking.requested",
        "message.broadcast",
        "payment.reminder",
        "event.waitlist_offered",
        "event.waitlist_confirmed",
        "event.withdrawn",
        "event.day_moved",
        "event.day_cancelled",
        "event.cancelled",
        "event.location_changed",
        "draw.published",
        "match.scheduled",
        "booking.confirm_reminder",
        "booking.partly_confirmed",
        "session.move_reminder",
        "invite.event",
        "invite.offering",
    ]
)

MAX_ATTEMPTS = 5

ESCAPE = re.compile(r"[&<>\"']")


def _escape_html(value: str) -> str:
    return ESCAPE.sub(lambda m: {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[m.group(0)], value)


def _error_text(error: BaseException) -> str:
    if isinstance(error, AppError):
        return f"AppError: {error.message}"
    if isinstance(error, httpx.TransportError):
        return f"TypeError: {error}"
    return f"Error: {error}"


def render_email(n: DueNotification) -> RenderedEmail:
    url = f"{settings.app_url()}{n['link']}" if n.get("link") else settings.app_url()
    body_text = f"{n['body']}\n\n{url}\n\nVamoverse · Manage notifications in Settings."
    button_style = "display:inline-block;background:#D95D39;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600"
    html = (
        '<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#FAF9F6;padding:24px">\n'
        '  <div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:24px;border:1px solid #eee">\n'
        f'    <h1 style="font-size:18px;margin:0 0 8px">{_escape_html(n["title"])}</h1>\n'
        f'    <p style="font-size:15px;line-height:1.5;color:#333">{_escape_html(n["body"])}</p>\n'
        f'    <p><a href="{url}" style="{button_style}">Open</a></p>\n'
        '    <p style="font-size:12px;color:#888">Vamoverse · Manage notifications in Settings.</p>\n'
        "  </div></body></html>"
    )
    return {"subject": n["title"], "text": body_text, "html": html}


def render_sms(n: DueNotification) -> str:
    url = f" {settings.app_url()}{n['link']}" if n.get("link") else ""
    message = f"{n['title']}. {n['body']}"
    return (message if textlib.length(message) <= 280 else f"{textlib.cut(message, 0, 277)}…") + url


async def deliver_pending(db: Db, limit: int = 50) -> int:
    async with tx() as t:
        due = await t.query(repo.CLAIM_DUE, [limit])
    preferences = await read_preferences_for(db, list(dict.fromkeys(n["userId"] for n in due)))
    for n in due:
        await _settle_one(db, n, preferences)
    await deliver_invite_texts(db, limit)
    try:
        await deliver_phone_change_notices(db)
    except Exception as error:
        logger.warn("notify.phone_change_notices_failed", {"error": error})
    return len(due)


async def _settle_one(db: Db, n: DueNotification, preferences: dict[str, NotificationPreferences]) -> None:
    email = n["emailStatus"]
    sms = n["smsStatus"]
    push = n["pushStatus"]
    errors: list[str] = []
    chosen = preferences.get(n["userId"]) or DEFAULT_PREFERENCES
    wanted = kind_enabled(chosen, n["kind"])
    now = clock.now()
    timeliness_unknown = False
    hold_until = quiet_until(now, n["timezone"] if n["timezone"] is not None else DEFAULT_TIME_ZONE, chosen) if wanted and push == "pending" else None
    if wanted and push == "pending" and is_timed_kind(n["kind"]):
        try:
            if not timely(await current_start(db, n), hold_until if hold_until is not None else now):
                push = "skipped"
                hold_until = None
        except Exception as error:
            errors.append(_error_text(error))
            timeliness_unknown = True
    if not wanted:
        if email == "pending":
            email = "skipped"
        if sms == "pending":
            sms = "skipped"
        if push == "pending":
            push = "skipped"
    if email == "pending":
        email = await _send_email(n, errors)
    if sms == "pending":
        sms = await _send_sms(n, errors)
    if push == "pending" and hold_until is None and not timeliness_unknown:
        try:
            push = await deliver_push(db, n)
        except Exception as error:
            errors.append(_error_text(error))
    give_up = n["attempts"] >= MAX_ATTEMPTS
    if give_up:
        if email == "pending":
            email = "failed"
        if sms == "pending":
            sms = "failed"
        if push == "pending" and hold_until is None:
            push = "failed"
    held = hold_until if hold_until is not None and push == "pending" and not errors else None
    if errors:
        logger.warn("notify.delivery_error", {"notificationId": n["id"], "attempts": n["attempts"], "errors": errors})
    await db.query(repo.FINISH, [n["id"], email, sms, push, " | ".join(errors)[:500] or None, 2 ** min(n["attempts"], 6), held, 1 if held else 0])


async def _send_email(n: DueNotification, errors: list[str]) -> str:
    if not n["email"] or not n["notifyEmail"]:
        return "skipped"
    try:
        await send_email({"to": n["email"], **render_email(n)})
        return "sent"
    except Exception as error:
        errors.append(_error_text(error))
        return "pending"


async def _send_sms(n: DueNotification, errors: list[str]) -> str:
    if not n["phone"] or not n["notifySms"] or n["kind"] not in SMS_KINDS:
        return "skipped"
    try:
        return "sent" if await send_sms(n["phone"], render_sms(n)) else "skipped"
    except Exception as error:
        errors.append(_error_text(error))
        return "pending"


async def deliver_invite_texts(db: Db, limit: int = 50) -> int:
    async with tx() as t:
        due = await t.query(repo.CLAIM_INVITE_TEXTS, [limit])
    for q in due:
        sent = False
        error: str | None = None
        try:
            sent = await send_sms(q["phone"], q["body"])
        except Exception as exc:
            error = _error_text(exc)[:500]
        if not sent and error and q["attempts"] < MAX_ATTEMPTS:
            await db.query(repo.INVITE_RETRY, [q["providerId"], q["phone"], error, 2 ** min(q["attempts"], 6)])
            continue
        async with tx() as t:
            await t.query(repo.DELETE_INVITE_QUEUE, [q["providerId"], q["phone"]])
            if sent:
                continue
            if q["prevTextedAt"]:
                await t.query(repo.RESTORE_INVITE_TEXT, [q["providerId"], q["phone"], q["prevTextedAt"]])
            else:
                await t.query(repo.DELETE_INVITE_TEXT, [q["providerId"], q["phone"]])
    return len(due)


async def deliver_push(db: Db, n: DueNotification) -> str:
    if not n["notifyPush"]:
        return "skipped"
    devices = await devices_for(db, n["userId"])
    if not devices:
        return "skipped"
    actor = await load_actor(db, n["userId"])
    if not actor:
        return "skipped"
    unread = (await icon_counts(db, actor))["total"]
    sent = False
    failure: BaseException | None = None
    for device in devices:
        try:
            result = await send_push(
                {"token": device["token"], "environment": device["environment"], "title": n["title"], "body": n["body"], "link": n["link"], "badge": unread}
            )
            if result == "skipped":
                return "skipped"
            if result == "gone":
                await forget_device(db, device["token"])
            else:
                sent = True
        except Exception as error:
            failure = error
    if sent or failure is None:
        return "sent" if sent else "skipped"
    raise failure
