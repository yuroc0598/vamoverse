from typing import get_args

from pydantic import TypeAdapter

from app.core import db
from app.core.paging import PageRequest
from app.domains.chat.service.reading import list_messages
from app.domains.chat.service.thread_events import thread_events
from app.domains.chat.service.threads import direct_thread, event_thread, offering_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput, ThreadEvents, UpdateKind
from tests import world


async def _world(database: db.Db) -> dict:
    teacher = await world.coach("Alex Paths")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Paths")
    noah = await world.junior(parent, "Noah Paths", 2015)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, title="Paths", kind="group", audience="all", capacity=8)
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    [kid] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], noah["id"]])
    [own] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], mine["id"]])
    await database.query("UPDATE bookings SET status = 'invited' WHERE id = $1", [kid["id"]])
    camp = await world.camp(teacher, title="Path Camp", audience="juniors")
    await world.registered(parent, camp, playerId=noah["id"])
    [reg] = await database.query("SELECT id, event_id AS event, option_id AS option FROM event_registrations WHERE player_id = $1", [noah["id"]])
    [day] = await database.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [reg["event"]])
    thread_id = await direct_thread(database, teacher["providerId"], parent["userId"])
    series_id = await offering_thread(database, teacher["providerId"], lesson["offering"]["id"])
    camp_id = await event_thread(database, reg["event"])
    return {
        "teacher": teacher,
        "parent": parent,
        "thread": thread_id,
        "series": series_id,
        "camp": camp_id,
        "session": session["id"],
        "kid": kid["id"],
        "own": own["id"],
        "event": reg["event"],
        "option": reg["option"],
        "reg": reg["id"],
        "day": day["id"],
    }


async def _post(
    database: db.Db, w: dict, kind: str, actor: str, params: dict, subject: dict, target: dict | None = None, recipients: list | None = None
) -> None:
    payload: PostUpdateInput = {
        "kind": kind,  # type: ignore[typeddict-item]
        "eventKey": f"{kind}:{subject['id']}:{kind[:4]}{len(params)}",
        "actor": actor,  # type: ignore[typeddict-item]
        "target": target or {"direct": {"providerId": w["teacher"]["providerId"], "familyUserId": w["parent"]["userId"]}},
        "params": params,
        "subject": subject,  # type: ignore[typeddict-item]
    }
    if recipients is not None:
        payload["recipients"] = recipients
    await post_update(database, payload)


def _paths(messages: list) -> dict[str, tuple]:
    out: dict[str, tuple] = {}
    for m in messages:
        if m["update"] is not None:
            action = m["update"]["action"]
            second = m["update"]["secondAction"]
            out.setdefault(m["update"]["kind"], []).append((action["path"] if action else None, second["path"] if second else None))
    return out


async def test_family_never_gets_coach_pages(database: db.Db) -> None:
    w = await _world(database)
    await database.query(
        "DELETE FROM messages WHERE conversation_id = ANY($1::text[]) AND update_kind = ANY($2::text[])",
        [[w["thread"], w["series"], w["camp"]], ["booking_confirmed", "camp_signed_up"]],
    )
    series = {"conversationId": w["series"]}
    camp = {"conversationId": w["camp"]}
    cu, du = w["teacher"]["userId"], w["parent"]["userId"]
    both = [cu, du]
    B = {"type": "booking", "id": w["own"]}
    B9 = {"family": "Dave", "item": "Paths", "amount": "$9", "coach": "Alex"}
    R = {"type": "registration", "id": w["reg"]}
    C = {"type": "change", "id": "chg_none"}
    S = {"type": "session", "id": w["session"]}
    D = {"type": "event_day", "id": w["day"]}
    K = {"type": "booking", "id": w["kid"]}
    P = {"family": "Dave", "item": "Paths", "coach": "Alex", "who": "Noah"}
    await _post(database, w, "invite", "coach", P, K)
    await _post(database, w, "booking_confirmed", "coach", {"family": "Dave", "item": "Paths", "coach": "Alex", "when": "soon"}, B)
    await _post(database, w, "booking_moved", "coach", {"item": "Paths", "coach": "Alex", "from": "A", "to": "B", "day": "Mon", "mine": "mine"}, B)
    await _post(database, w, "booking_cancelled", "coach", {"item": "Paths", "coach": "Alex", "when": "Mon", "mine": "mine"}, B)
    await _post(database, w, "booking_cancelled_family", "family", {"who": "Dave", "item": "a", "itemSelf": "b", "when": "Mon", "whoId": du}, B)
    await _post(database, w, "join_request", "coach", {"asker": "Alex", "verb": "ok", "item": "x", "itemSelf": "y", "askerId": cu}, B)
    await _post(database, w, "invite", "coach", P, R)
    await _post(database, w, "booking_cancelled_family", "family", {"who": "Dave", "item": "a", "itemSelf": "b", "when": "Mon", "whoId": du}, R)
    await _post(database, w, "payment_sent", "family", {**B9, "method": "cash"}, B)
    await _post(database, w, "payment_received", "coach", B9, B)
    await _post(database, w, "refund", "coach", B9, B)
    await _post(database, w, "dispute", "coach", B9, B)
    await _post(database, w, "payment_remind", "coach", B9, B)
    await _post(database, w, "waitlist", "system", {"family": "Dave", "position": "3", "item": "Paths"}, B)
    await _post(database, w, "pack_bought", "family", {"who": "Dave", "item": "Ten privates", "whoId": du}, {"type": "purchase", "id": "pur_1"})
    await _post(database, w, "change_request", "coach", {"asker": "A", "verb": "v", "item": "x", "itemSelf": "y", "tail": "t", "askerId": cu}, C)
    await _post(database, w, "change_ended", "coach", {"text": "It ended."}, C)
    await _post(database, w, "camp_cancelled", "coach", {"camp": "Path Camp"}, B)
    await _post(database, w, "lesson_moved", "coach", {"coach": "Alex", "title": "P", "day": "Mon", "from": "A", "to": "B"}, S, series, both)
    await _post(database, w, "camp_day_cancelled", "coach", {"coach": "Alex", "title": "P", "day": "Mon"}, D, camp, both)
    await _post(database, w, "camp_day_plan", "coach", {"coach": "Alex", "title": "P", "day": "Mon", "text": "Run"}, D, camp, both)
    await _post(database, w, "waitlist_left", "family", {"who": "Dave", "item": "Paths", "day": "Mon", "whoId": du}, S)
    await _post(database, w, "court_changed", "coach", {"coach": "Alex", "title": "P", "day": "Mon’s ", "where": "C1 at Fremont"}, S, series, both)
    await _post(database, w, "lesson_cancelled", "coach", {"coach": "Alex", "title": "P", "day": "Mon"}, S, series, both)
    await _post(
        database, w, "pack_bought_cash", "family", {"who": "Dave", "item": "Ten privates", "amount": "$300", "whoId": du}, {"type": "purchase", "id": "pur_2"}
    )
    await _post(database, w, "change_answer", "family", {"who": "Dave", "answer": "accepted X", "answerSelf": "accepted X", "whoId": du}, C)
    await _post(database, w, "invite_cancelled", "coach", {"coach": "Alex", "when": "soon", "coachId": cu}, B)
    await _post(database, w, "admitted", "coach", {"kid": "Noah", "item": "Paths", "when": "Sat, Dec 26 at 6 PM", "amount": "$40"}, B)
    await _post(database, w, "invite_declined", "family", {"who": "Dave", "when": "soon", "whoId": du}, B)
    await _post(
        database,
        w,
        "invite_reminder",
        "coach",
        {"coach": "Alex", "family": "Dave", "item": "Paths", "day": "Mon", "answerBy": "Tue"},
        B,
    )
    gone = {"coach": "Alex", "methods": "Venmo", "title": "Path Camp", "coachTail": ". Dave can pay by card.", "familyTail": ", so pay by card."}
    await _post(database, w, "pay_method_gone", "coach", gone, R)
    lrq = {"type": "lesson_request", "id": "lrq_1"}
    await _post(database, w, "lesson_request", "family", {"asker": "Dave", "verb": "asked for", "item": "x", "itemSelf": "y", "askerId": du}, lrq)
    await _post(
        database,
        w,
        "cohost_invite",
        "coach",
        {"inviter": "Alex", "invitee": "Dave", "title": "Path Camp", "inviterId": cu, "inviteeId": du},
        {"type": "invite", "id": "hst_paths1"},
    )
    await _post(database, w, "camp_took_off", "coach", {"coach": "Alex", "who": "Noah", "item": "Path Camp", "when": "Mon, Dec 21 at 9 AM"}, R)
    await _post(database, w, "camp_signed_up", "family", {"who": "Noah and Leo", "item": "Path Camp", "when": "Dec 28–30"}, R)

    async def _all(me: dict) -> dict[str, tuple]:
        merged: dict[str, tuple] = {}
        for thread_id in (w["thread"], w["series"], w["camp"]):
            seen = await list_messages(database, me, thread_id, PageRequest(50, "", None))
            for kind, pairs in _paths(seen["messages"]).items():
                merged.setdefault(kind, []).extend(pairs)
        return merged

    coach_paths = await _all(w["teacher"])
    family_paths = await _all(w["parent"])
    assert coach_paths["invite"][0] == (f"/sessions/{w['session']}", None)
    assert family_paths["invite"][0] == (f"/b/{w['kid']}", None)
    assert family_paths["invite"][1] == (f"/e/{w['event']}?option={w['option']}", None)
    assert coach_paths["invite"][1] == (f"/events/{w['event']}?option={w['option']}", None)
    assert coach_paths["invite_cancelled"] == [(f"/sessions/{w['session']}", None)]
    assert family_paths["invite_cancelled"] == [(f"/b/{w['own']}", None)]
    assert coach_paths["admitted"] == [(f"/sessions/{w['session']}", None)]
    assert family_paths["admitted"] == [(f"/b/{w['own']}", None)]
    assert coach_paths["invite_declined"] == [(f"/sessions/{w['session']}", None)]
    assert family_paths["invite_declined"] == [(f"/b/{w['own']}", None)]
    assert coach_paths["invite_reminder"] == [(f"/sessions/{w['session']}", None)]
    assert family_paths["invite_reminder"] == [(f"/b/{w['own']}", None)]
    assert coach_paths["booking_confirmed"] == [(f"/sessions/{w['session']}", None)]
    assert family_paths["booking_confirmed"] == [(f"/b/{w['own']}", None)]
    assert family_paths["join_request"] == [(f"/b/{w['own']}", None)]
    assert family_paths["camp_day_cancelled"] == [(f"/r/{w['reg']}?day={w['day']}", None)]
    assert family_paths["waitlist_left"] == [(f"/s/{w['session']}", None)]
    assert coach_paths["waitlist_left"] == [(f"/sessions/{w['session']}", None)]
    assert coach_paths["camp_took_off"] == [(f"/events/{w['event']}", None)]
    assert family_paths["camp_took_off"] == [(f"/e/{w['event']}", None)]
    assert coach_paths["camp_signed_up"] == [(f"/events/{w['event']}", None)]
    assert family_paths["camp_signed_up"] == [(f"/e/{w['event']}", None)]
    posted = {
        "invite",
        "invite_cancelled",
        "admitted",
        "invite_declined",
        "invite_reminder",
        "pay_method_gone",
        "booking_confirmed",
        "booking_moved",
        "booking_cancelled",
        "booking_cancelled_family",
        "join_request",
        "payment_sent",
        "payment_received",
        "refund",
        "dispute",
        "payment_remind",
        "waitlist",
        "pack_bought",
        "pack_bought_cash",
        "change_request",
        "change_answer",
        "change_ended",
        "camp_cancelled",
        "lesson_moved",
        "lesson_cancelled",
        "court_changed",
        "camp_day_cancelled",
        "camp_day_plan",
        "waitlist_left",
        "lesson_request",
        "cohost_invite",
        "camp_took_off",
        "camp_signed_up",
    }
    kinds = set(get_args(UpdateKind))
    assert not kinds - posted, f"no example for {sorted(kinds - posted)[0]}"
    assert not posted - kinds, f"unknown kind {sorted(posted - kinds)[0]}"
    for kind, pairs in family_paths.items():
        for action, second in pairs:
            assert action is None or not action.startswith("/sessions/"), kind
            assert action is None or not action.startswith("/events/"), kind
            assert second is None or not second.startswith("/sessions/"), kind
            assert second is None or not second.startswith("/events/"), kind
    coach_events = await thread_events(database, w["teacher"], w["thread"])
    family_events = await thread_events(database, w["parent"], w["thread"])
    for events in (coach_events, family_events):
        TypeAdapter(ThreadEvents).validate_python(events)
    [recap] = [r for r in coach_events["recap"] if r["kind"] == "booking_confirmed"]
    assert recap["action"] == {"label": "View booking", "path": f"/sessions/{w['session']}"}
    [recap] = [r for r in family_events["recap"] if r["kind"] == "booking_confirmed"]
    assert recap["action"] == {"label": "View booking", "path": f"/b/{w['own']}"}
