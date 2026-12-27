import hashlib
import uuid
from typing import Any
from urllib.parse import quote

import httpx

from app.core import clock
from app.core.errors import fail
from app.domains.calendar_sync.types import CalendarChoice, Provider, SyncEntry

RATE_LIMIT_REASONS = {"rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"}


def list_path(provider: Provider) -> str:
    return "users/me/calendarList" if provider == "google" else "me/calendars"


def one_path(provider: Provider, ref: str) -> str:
    quoted = quote(ref, safe="")
    return f"calendars/{quoted}" if provider == "google" else f"me/calendars/{quoted}"


def _rate_limited(answer: httpx.Response) -> bool:
    if answer.status_code != 403:
        return False
    try:
        errors = answer.json().get("error", {}).get("errors", [])
    except ValueError:
        return False
    return any(error.get("reason") in RATE_LIMIT_REASONS for error in errors if isinstance(error, dict)) if isinstance(errors, list) else False


def _retry_after(answer: httpx.Response, status: int) -> int:
    try:
        wait = int(answer.headers.get("Retry-After", ""))
    except ValueError:
        wait = 0
    if wait > 0:
        return wait
    return 30 if status == 429 else 5


async def request(method: str, url: str, access: str, body: Any | None = None) -> Any:
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            answer = await client.request(method, url, headers={"Authorization": f"Bearer {access}"}, json=body)
    except httpx.HTTPError:
        raise fail.unavailable("The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": 5}) from None
    if answer.status_code < 400:
        if not answer.content:
            return None
        try:
            return answer.json()
        except ValueError:
            raise fail.unavailable("The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": 5}) from None
    if answer.status_code == 401:
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    if answer.status_code == 404:
        raise fail.conflict("That calendar isn't there any more.", {"reason": "calendar_gone"})
    if answer.status_code == 409:
        details: dict[str, Any] = {"reason": "duplicate"}
        try:
            payload = answer.json()
        except ValueError:
            payload = None
        existing = payload.get("error", {}).get("existingId") if isinstance(payload, dict) else None
        if isinstance(existing, str) and existing:
            details["existingId"] = existing
        raise fail.conflict("That event is already there.", details)
    if answer.status_code == 403 and not _rate_limited(answer):
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    raise fail.unavailable(
        "The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": _retry_after(answer, answer.status_code)}
    )


def _writable(provider: Provider, entry: dict[str, Any]) -> bool:
    if provider == "google":
        return entry.get("accessRole") in ("owner", "writer")
    return bool(entry.get("canEdit"))


def parse_calendars(provider: Provider, payload: Any) -> list[CalendarChoice]:
    raw = payload.get("items", []) if provider == "google" else payload.get("value", [])
    kept: list[CalendarChoice] = []
    for entry in raw if isinstance(raw, list) else []:
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        name = entry.get("summary" if provider == "google" else "name")
        primary = bool(entry.get("primary" if provider == "google" else "isDefaultCalendar"))
        if _writable(provider, entry):
            kept.append({"ref": entry["id"], "name": name if isinstance(name, str) and name else "Calendar", "primary": primary})
    kept.sort(key=lambda choice: (not choice["primary"], choice["name"].lower()))
    return kept


def describe_calendar(provider: Provider, payload: Any) -> tuple[str, bool]:
    entry = payload if isinstance(payload, dict) else {}
    name = entry.get("summary" if provider == "google" else "name")
    return (name if isinstance(name, str) and name else "Calendar"), _writable(provider, entry)


def events_path(provider: Provider, ref: str) -> str:
    quoted = quote(ref, safe="")
    return f"calendars/{quoted}/events" if provider == "google" else f"me/calendars/{quoted}/events"


def event_path(provider: Provider, ref: str, event_id: str) -> str:
    return f"{events_path(provider, ref)}/{quote(event_id, safe='')}"


def google_event_id(uid: str) -> str:
    return f"vamo{hashlib.sha256(uid.encode()).hexdigest()[:28]}"


def outlook_transaction_id(uid: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"vamoverse.app/calendar/{uid}"))


def entry_hash(entry: SyncEntry) -> str:
    return hashlib.sha256(
        "\n".join([entry["title"], clock.iso(entry["startsAt"]), clock.iso(entry["endsAt"]), entry["location"] or "", entry["text"], entry["url"]]).encode()
    ).hexdigest()


def google_body(uid: str, entry: SyncEntry) -> dict[str, Any]:
    body: dict[str, Any] = {
        "id": google_event_id(uid),
        "summary": entry["title"],
        "description": f"{entry['text']}\n{entry['url']}",
        "start": {"dateTime": clock.iso(entry["startsAt"]), "timeZone": "UTC"},
        "end": {"dateTime": clock.iso(entry["endsAt"]), "timeZone": "UTC"},
        "reminders": {"useDefault": False},
    }
    if entry["location"]:
        body["location"] = entry["location"]
    return body


def outlook_body(uid: str, entry: SyncEntry) -> dict[str, Any]:
    body: dict[str, Any] = {
        "subject": entry["title"],
        "body": {"contentType": "Text", "content": f"{entry['text']}\n{entry['url']}"},
        "start": {"dateTime": clock.iso(entry["startsAt"]).removesuffix("Z"), "timeZone": "UTC"},
        "end": {"dateTime": clock.iso(entry["endsAt"]).removesuffix("Z"), "timeZone": "UTC"},
        "transactionId": outlook_transaction_id(uid),
        "isReminderOn": False,
    }
    if entry["location"]:
        body["location"] = {"displayName": entry["location"]}
    return body
