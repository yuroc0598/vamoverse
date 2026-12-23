import re
from collections.abc import Callable, Mapping
from typing import Any

from app.core import text
from app.shared.activity import clean_props, is_id

ID_KEY = re.compile(r"(?:[a-z][A-Za-z0-9]*Id|[a-z][A-Za-z0-9]*Ids)\Z", re.ASCII)
NESTED_KEY = re.compile(r"[a-z][A-Za-z0-9]{1,30}\Z", re.ASCII)

START_KINDS = ("playerId", "offeringId", "providerId", "eventId", "registrationId", "groupId", "userId")


def _list(data: dict[str, Any], key: str) -> int:
    value = data.get(key)
    return len(value) if isinstance(value, list) else 0


def _bookings_create_event(i: dict[str, Any]) -> str:
    if _list(i, "playerIds"):
        return "booking.created"
    if _list(i, "requestPlayerIds"):
        return "booking.requested"
    if _list(i, "waitlistPlayerIds"):
        return "booking.waitlisted"
    return "booking.created"


COMMAND_EVENTS: dict[str, dict[str, Any]] = {
    "onboarding.complete": {"event": "signup.completed", "keep": ["adult", "playsTennis", "booksForKids", "offersCoaching", "offersHitting"], "count": "kids"},
    "account.setPassword": {"event": "password.set"},
    "account.setLevel": {"event": "level.set", "keep": ["playsTennis"]},
    "family.addJunior": {"event": "junior.added", "keep": ["guardianConsent"], "resultId": "playerId"},
    "family.removeJunior": {"event": "junior.removed"},
    "photos.set": {"event": "photo.set", "extra": lambda i: {"forJunior": isinstance(i.get("playerId"), str)}},
    "photos.remove": {"event": "photo.removed", "extra": lambda i: {"forJunior": isinstance(i.get("playerId"), str)}},
    "account.delete": {"event": "account.deleted"},
    "find.search": {"event": "search.find", "keep": ["what", "days", "times", "matchLevel", "maxPriceCents"], "text": "q", "results": True},
    "players.search": {"event": "search.players", "text": "query", "results": True},
    "messages.search": {"event": "search.chat", "text": "q", "results": True},
    "find.page": {"event": "provider.viewed"},
    "bookings.create": {
        "event": _bookings_create_event,
        "keep": ["method", "useCredit"],
        "extra": lambda i: {"repeat": bool(i.get("repeat"))},
    },
    "bookings.approve": {"event": "booking.approved"},
    "bookings.decline": {"event": "booking.declined"},
    "bookings.cancel": {"event": "booking.cancelled", "keep": ["allInSeries", "waiveFee"]},
    "bookings.move": {"event": "booking.moved"},
    "bookings.moveAnswer": {"event": "booking.move_answered", "keep": ["answer"]},
    "bookings.acceptInvite": {"event": "invite.accepted", "keep": ["allInSeries", "method"]},
    "bookings.declineInvite": {"event": "invite.declined", "keep": ["allInSeries"]},
    "bookings.admit": {"event": "booking.admitted"},
    "bookings.addPlayer": {"event": "booking.added_by_coach", "keep": ["allFuture"]},
    "bookings.attendance": {"event": "attendance.marked", "keep": ["outcome", "waiveFee"]},
    "attendance.everyoneCame": {"event": "attendance.everyone"},
    "checkout.letGo": {"event": "checkout.let_go"},
    "events.register": {"event": "registration.created", "keep": ["method", "photoConsent"], "count": "entries"},
    "events.cancelRegistration": {"event": "registration.cancelled"},
    "events.withdraw": {"event": "registration.withdrawn"},
    "events.removeRegistration": {"event": "registration.removed", "keep": ["refund"]},
    "events.moveRegistration": {"event": "registration.moved", "keep": ["refund"]},
    "events.admit": {"event": "registration.admitted"},
    "bookings.checkout": {"event": "checkout.opened"},
    "bookings.payBalance": {"event": "checkout.opened"},
    "events.checkout": {"event": "checkout.opened"},
    "events.payBalance": {"event": "checkout.opened"},
    "orders.payByCard": {"event": "checkout.opened"},
    "packages.buy": {"event": "checkout.opened"},
    "bookings.markSent": {"event": "payment.sent", "keep": ["method"]},
    "events.markSent": {"event": "payment.sent", "keep": ["method"]},
    "orders.markSent": {"event": "payment.sent", "keep": ["method"]},
    "bookings.markPaid": {"event": "payment.marked_paid", "keep": ["method"]},
    "events.markPaid": {"event": "payment.marked_paid", "keep": ["method"]},
    "orders.markPaid": {"event": "payment.marked_paid", "keep": ["method"]},
    "bookings.unmarkPaid": {"event": "payment.unmarked"},
    "bookings.markNotPaid": {"event": "payment.unmarked"},
    "events.unmarkPaid": {"event": "payment.unmarked"},
    "events.markNotPaid": {"event": "payment.unmarked"},
    "money.claimAnswer": {"event": "payment.claim_answered", "keep": ["got"]},
    "bookings.changeMethod": {"event": "payment.method_changed", "keep": ["method"]},
    "bookings.changePaid": {"event": "payment.method_fixed", "keep": ["method"]},
    "events.changePaid": {"event": "payment.method_fixed", "keep": ["method"]},
    "bookings.waiveFee": {"event": "payment.waived"},
    "events.waive": {"event": "payment.waived"},
    "bookings.refundSent": {"event": "refund.sent"},
    "events.refundSent": {"event": "refund.sent"},
    "money.remind": {"event": "payment.reminded"},
    "invites.page": {"event": "invite.page_viewed"},
    "invites.send": {"event": "invite.sent", "count": "playerIds"},
    "clients.import": {"event": "invite.contacts_saved", "count": "contacts"},
    "clients.join": {"event": "client.joined"},
    "clients.leave": {"event": "client.left"},
    "clients.remove": {"event": "client.removed"},
    "events.inviteHost": {"event": "host.invited"},
    "events.respondHost": {"event": "host.answered", "keep": ["accept"]},
    "events.allowHost": {"event": "host.allowed"},
    "events.denyHost": {"event": "host.denied"},
    "connections.request": {"event": "connection.requested", "extra": lambda i: {"withNote": isinstance(i.get("note"), str) and len(i["note"]) > 0}},
    "connections.accept": {"event": "connection.accepted"},
    "connections.decline": {"event": "connection.declined"},
    "connections.block": {"event": "connection.blocked"},
    "connections.report": {"event": "connection.reported"},
    "messages.start": {"event": "chat.opened", "extra": lambda i: {"with": _start_with(i)}},
    "messages.send": {"event": "message.sent"},
    "messages.read": {"event": "chat.read"},
    "messages.block": {"event": "chat.blocked"},
    "messages.unblock": {"event": "chat.unblocked"},
    "messages.report": {"event": "chat.reported"},
    "messages.mute": {"event": "chat.muted", "keep": ["muted"]},
    "messages.notify": {"event": "chat.notify_set", "keep": ["tier", "mute"]},
    "messages.hide": {"event": "chat.hidden"},
    "messages.hideThreadDate": {"event": "chat.date_hidden"},
    "messages.restoreThreadDate": {"event": "chat.date_restored"},
    "messages.leave": {"event": "chat.left"},
    "messages.markUnread": {"event": "chat.marked", "keep": ["unread"]},
    "messages.pinThread": {"event": "chat.pinned"},
    "messages.unpinThread": {"event": "chat.unpinned"},
    "messages.moveThreadPin": {"event": "chat.pin_moved"},
    "messages.setMode": {"event": "chat.mode_set", "keep": ["mode"]},
    "messages.setShowName": {"event": "chat.show_name", "keep": ["show"]},
    "groups.create": {"event": "group.created", "count": "playerIds"},
    "groups.add": {"event": "group.added", "count": "playerIds"},
    "groups.remove": {"event": "group.removed", "count": "playerIds"},
    "groups.rename": {"event": "group.renamed"},
    "groups.delete": {"event": "group.deleted"},
    "progress.setLevel": {"event": "progress.level_set", "keep": ["skill", "tier"]},
    "bookings.tagSkills": {"event": "lesson.skills_tagged", "keep": ["skills"]},
    "sessions.setFocus": {"event": "focus.set", "keep": ["skills"]},
    "offerings.setFocus": {"event": "focus.set", "keep": ["skills"]},
    "events.setDayPlan": {"event": "focus.set", "keep": ["skills"]},
}


def _start_with(i: dict[str, Any]) -> str:
    found = next((k for k in START_KINDS if isinstance(i.get(k), str)), None)
    return re.sub(r"Id$", "", found) if found is not None else "unknown"


def _collect_ids(source: Any, into: dict[str, Any], nested: bool = False) -> None:
    if not isinstance(source, dict):
        return
    for key, value in source.items():
        if ID_KEY.fullmatch(key):
            if key in into:
                continue
            if is_id(value) or (isinstance(value, list) and value and all(is_id(v) for v in value)):
                into[key] = value
        elif nested and NESTED_KEY.fullmatch(key) and isinstance(value, (dict, list)):
            if isinstance(value, dict):
                if is_id(value.get("id")) and f"{key}Id" not in into:
                    into[f"{key}Id"] = value["id"]
            elif key.endswith("s") and value and all(is_id(v.get("id") if isinstance(v, dict) else None) for v in value):
                plural = f"{key[:-1]}Ids"
                if plural not in into:
                    into[plural] = [v["id"] for v in value]


def _result_count(result: Any) -> int:
    if isinstance(result, list):
        return len(result)
    if not isinstance(result, dict):
        return 0
    return sum(len(v) for v in result.values() if isinstance(v, list))


def command_event(name: str, data: Any, result: Any) -> dict[str, Any] | None:
    spec = COMMAND_EVENTS.get(name)
    return event_of(spec, data if isinstance(data, dict) else {}, result) if spec else None


def event_of(spec: Mapping[str, Any], i: dict[str, Any], result: Any) -> dict[str, Any]:
    raw: dict[str, Any] = {}
    _collect_ids(i, raw)
    _collect_ids(result, raw, not spec.get("results"))
    if spec.get("resultId") and isinstance(result, dict) and is_id(result.get("id")):
        raw[spec["resultId"]] = result["id"]
    for key in spec.get("keep") or []:
        if key in i:
            raw[key] = i[key]
    if spec.get("count") and isinstance(i.get(spec["count"]), list):
        raw["count"] = _list(i, spec["count"])
    if spec.get("text"):
        value = i.get(spec["text"])
        trimmed = text.trim(value) if isinstance(value, str) else ""
        raw["queryLength"] = text.length(trimmed)
        if spec["text"] == "query":
            raw["atQuery"] = trimmed.startswith("@")
    if spec.get("results"):
        raw["results"] = _result_count(result)
    extra: Callable[[dict[str, Any]], dict[str, Any]] | None = spec.get("extra")
    if extra is not None:
        raw.update(extra(i))
    event = spec["event"]
    return {"name": event(i) if callable(event) else event, "props": clean_props(raw, trusted_keys=True)}
