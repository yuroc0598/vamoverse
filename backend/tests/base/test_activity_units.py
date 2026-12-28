import asyncio
import datetime
import json
from types import SimpleNamespace
from typing import Any

from app.core.activity import sink as activity_sink
from app.core.activity.events import event_of
from app.core.activity.sink import enqueue_activity, flush_activity, hash_id, otlp_body
from app.shared.activity import is_event_name
from tests.operations import all_routes

LEAVES = {
    "signup.completed": "completeOnboarding",
    "password.set": "setPassword",
    "level.set": "setMyLevel",
    "junior.added": "addJunior",
    "junior.removed": "removeJunior",
    "photo.set": "setMyPhoto setPlayerPhoto",
    "photo.removed": "removeMyPhoto removePlayerPhoto",
    "account.deleted": "deleteAccount",
    "search.find": "search",
    "search.players": "searchPeople",
    "search.chat": "searchThreads",
    "provider.viewed": "getCoach",
    "booking.created": "createBooking",
    "booking.approved": "approveBooking",
    "booking.declined": "declineBooking",
    "booking.cancelled": "cancelBooking",
    "booking.moved": "moveBooking",
    "booking.move_answered": "answerBookingMove",
    "invite.accepted": "acceptInvite",
    "invite.declined": "declineInvite",
    "booking.admitted": "admitBooking",
    "booking.added_by_coach": "addPlayerToSession",
    "attendance.marked": "setAttendance",
    "attendance.everyone": "markEveryoneCame markEveryoneCameToEvent",
    "checkout.let_go": "releaseBookingCheckout releaseRegistrationCheckout",
    "registration.created": "registerForEvent",
    "registration.cancelled": "cancelRegistration",
    "registration.withdrawn": "withdrawRegistration",
    "registration.removed": "removeRegistration",
    "registration.moved": "moveRegistration",
    "registration.admitted": "admitRegistration",
    "checkout.opened": "buyPackage openBookingCheckout openRegistrationCheckout payBookingBalance payOrderByCard payRegistrationBalance",
    "payment.sent": "markBookingSent markOrderSent markRegistrationSent",
    "payment.marked_paid": "markBookingPaid markOrderPaid markRegistrationPaid",
    "payment.unmarked": "markBookingNotPaid markRegistrationNotPaid undoMarkBookingPaid undoMarkRegistrationPaid",
    "payment.claim_answered": "answerPaymentCheck answerPaymentClaims",
    "payment.method_changed": "changePayMethod",
    "payment.method_fixed": "changeBookingPaid changeRegistrationPaid",
    "payment.waived": "waiveBookingFee waiveRegistrationFee",
    "refund.sent": "markBookingRefundSent markRegistrationRefundSent",
    "payment.reminded": "remindToPay",
    "invite.page_viewed": "getInvitePage",
    "invite.sent": "sendInvites",
    "invite.contacts_saved": "addClientInvites",
    "client.joined": "joinCoach",
    "client.left": "leaveCoach",
    "client.removed": "removeClient",
    "host.invited": "inviteHost",
    "host.answered": "answerHostInvite",
    "host.allowed": "allowHost",
    "host.denied": "denyHost",
    "connection.requested": "requestConnection",
    "connection.accepted": "acceptConnection",
    "connection.declined": "declineConnection",
    "connection.blocked": "blockConnection",
    "connection.reported": "reportConnection",
    "chat.opened": "startThread",
    "message.sent": "sendMessage",
    "chat.read": "setReadPosition",
    "chat.blocked": "blockThread",
    "chat.unblocked": "unblockThread",
    "chat.reported": "reportThread",
    "chat.muted": "muteThread",
    "chat.notify_set": "updateThreadNotifications",
    "chat.hidden": "hideThread",
    "chat.date_hidden": "hideThreadDate",
    "chat.date_restored": "restoreThreadDate",
    "chat.left": "leaveThread",
    "chat.marked": "markThreadUnread",
    "chat.pinned": "pinThread",
    "chat.unpinned": "unpinThread",
    "chat.pin_moved": "moveThreadPin",
    "chat.mode_set": "setThreadMode",
    "chat.show_name": "setThreadShowName",
    "group.created": "createGroup",
    "group.added": "addToGroup",
    "group.removed": "removeFromGroup",
    "group.renamed": "renameGroup",
    "group.deleted": "deleteGroup",
    "progress.level_set": "setProgressLevel",
    "lesson.skills_tagged": "setBookingSkills",
    "focus.set": "setDayPlan setOfferingSkills setSessionSkills",
    "waitlist.removed": "removeFromWaitlist",
    "lesson.waitlisted": "waitlistLessonRequest",
    "lesson.declined": "declineLessonRequest",
    "lesson.removed": "removeLessonRequest",
    "join.accepted": "acceptJoinRequest",
    "join.waitlisted": "waitlistJoinRequest",
    "join.declined": "declineJoinRequest",
    "lesson.requested": "createLessonRequest",
    "lesson.taken_back": "takeBackLessonRequest",
    "waitlist.left": "leaveWaitlist",
    "offer.declined": "declineOffer",
    "offer.taken": "takeOffer",
    "join.taken_back": "takeBackRequest",
    "registration.day_removed": "removeRegistrationDay takeoffRegistrationDays",
    "registration.declined": "declineRegistrationInvite",
}


def _spec(operation: str) -> dict[str, Any]:
    state = SimpleNamespace(event=None)
    for found in all_routes()[operation].dependencies:
        if found.dependency is not None and found.dependency.__qualname__.startswith("tracks."):
            asyncio.run(found.dependency(SimpleNamespace(state=state)))
    return state.event


def _event(operation: str, given: dict[str, Any], answer: Any) -> dict[str, Any]:
    return event_of(_spec(operation), given, answer)


def test_what_people_do_leaves_an_event_with_the_same_name_as_ever() -> None:
    found: dict[str, list[str]] = {}
    for operation in all_routes():
        spec = _spec(operation)
        if spec:
            found.setdefault(_event(operation, {}, {})["name"], []).append(operation)
    assert {event: " ".join(sorted(names)) for event, names in found.items()} == LEAVES
    assert all(is_event_name(event) for event in LEAVES)


def test_an_event_keeps_ids_and_chosen_fields_counts_lists_and_never_keeps_text() -> None:
    wish = {"sessionId": "ses_1a", "playerIds": ["ply_2b", "ply_3c"], "method": "venmo", "requestId": "6f1c9a52-1111-4222-8333-944455556666"}
    assert _event("createBooking", wish, {"booking": {"id": "bkg_4d"}}) == {
        "name": "booking.created",
        "props": {"sessionId": "ses_1a", "playerIds": ["ply_2b", "ply_3c"], "bookingId": "bkg_4d", "method": "venmo", "repeat": False},
    }
    assert _event("createBooking", {"sessionId": "ses_1a", "requestPlayerIds": ["ply_2b"]}, {})["name"] == "booking.requested"
    assert _event("createBooking", {"sessionId": "ses_1a", "waitlistPlayerIds": ["ply_2b"]}, {})["name"] == "booking.waitlisted"
    sent = _event("sendMessage", {"threadId": "cnv_9z", "body": "SENTINEL text"}, {"id": "msg_1"})
    assert sent == {"name": "message.sent", "props": {"threadId": "cnv_9z"}}
    found = _event("searchPeople", {"query": "@maya"}, {"players": [{"id": "usr_1"}, {"id": "usr_2"}]})
    assert found == {"name": "search.players", "props": {"queryLength": 5, "atQuery": True, "results": 2}}
    asked = _event("requestConnection", {"userId": "usr_5e", "note": "Hi from the club"}, {})
    assert asked == {"name": "connection.requested", "props": {"userId": "usr_5e", "withNote": True}}
    opened = _event("startThread", {"offeringId": "off_7g"}, {"threadId": "cnv_8h"})
    assert opened == {"name": "chat.opened", "props": {"offeringId": "off_7g", "threadId": "cnv_8h", "with": "offering"}}
    grown = _event("completeOnboarding", {"displayName": "Maya", "adult": True, "offersCoaching": False, "kids": [{"displayName": "Leo"}]}, {})
    assert grown == {"name": "signup.completed", "props": {"adult": True, "offersCoaching": False, "count": 1}}
    looked = _event("search", {"q": "ana", "days": 6, "what": ["private", "camp"], "maxPriceCents": 5000, "area": "Fremont"}, {"items": [{"id": "x"}]})
    assert looked == {"name": "search.find", "props": {"maxPriceCents": 5000, "queryLength": 3, "results": 1, "what": ["private", "camp"], "days": [6]}}
    assert _event("setPlayerPhoto", {"playerId": "ply_1", "image": "abc"}, {})["props"] == {"playerId": "ply_1", "forJunior": True}
    assert _event("removeMyPhoto", {}, {})["props"] == {"forJunior": False}


def test_cloud_format_hashes_every_id_with_the_salt() -> None:
    body = otlp_body(
        [
            {
                "ts": datetime.datetime(2026, 12, 2, 18, 0, 0, tzinfo=datetime.UTC),
                "source": "ios",
                "kind": "event",
                "name": "booking.created",
                "userId": "usr_abc123",
                "ok": True,
                "props": {"playerIds": ["ply_kid1", "ply_kid2"], "bookingId": "bkg_77", "method": "card"},
            }
        ],
        "salt-1",
        "production",
    )
    text = json.dumps(body)
    for raw in ["usr_abc123", "ply_kid1", "ply_kid2", "bkg_77"]:
        assert raw not in text
    assert hash_id("ply_kid1", "salt-1") in text
    assert hash_id("ply_kid1", "salt-1") != hash_id("ply_kid1", "salt-2")
    [record] = body["resourceLogs"][0]["scopeLogs"][0]["logRecords"]
    assert record["timeUnixNano"] == "1796234400000000000"
    assert record["severityText"] == "INFO"
    assert record["body"] == {"stringValue": "booking.created"}
    assert {"key": "props.method", "value": {"stringValue": "card"}} in record["attributes"]


async def test_file_sink_writes_one_json_line_per_row(tmp_path: Any, monkeypatch: Any) -> None:
    file = tmp_path / "a.jsonl"
    monkeypatch.setenv("LOG_SINK", "file")
    monkeypatch.setenv("LOG_FILE", str(file))
    activity_sink._rows.clear()
    lunch = datetime.datetime.fromisoformat("2026-12-02T18:00:00").replace(tzinfo=datetime.UTC)
    enqueue_activity({"ts": lunch, "source": "web", "kind": "tap", "name": "me.editName", "props": {"count": 1}})
    enqueue_activity({"ts": lunch, "source": "web", "kind": "screen", "name": "screen", "screen": "find"})
    await flush_activity()
    lines = [json.loads(line) for line in file.read_text().strip().split("\n")]
    assert [(line["kind"], line["name"], line.get("screen"), (line.get("props") or {}).get("count")) for line in lines] == [
        ("tap", "me.editName", None, 1),
        ("screen", "screen", "find", None),
    ]
