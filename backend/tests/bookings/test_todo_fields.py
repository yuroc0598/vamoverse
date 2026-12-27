from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.core import db
from app.core.ids import new_id
from app.domains.bookings.service import todo_fields as fields_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).isoformat().replace("+00:00", "Z")


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _junior(parent, name: str, birth_year: int):
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return junior


async def test_todo_fields_cover_every_card_kind(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE users SET avatar_url = 'https://cdn.example.com/alex.jpg' WHERE id = $1", [teacher["userId"]])
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10, priceCents=4000, methods=["cash"])
    session_id = await _session_id(group["offering"]["id"])
    [session] = await db.db.query(
        "SELECT starts_at AS s, timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id]
    )
    noah = await _junior(parent, "Noah", 2016)
    leo = await _junior(parent, "Leo", 2017)
    placed = await world.booked(parent, session_id, playerIds=[noah["id"]])
    booking_id = placed["booking"]["id"]
    placed_leo = await world.booked(parent, session_id, playerIds=[leo["id"]])
    leo_booking_id = placed_leo["booking"]["id"]
    await db.db.query("UPDATE bookings SET pay_method = 'cash' WHERE id = ANY($1)", [[booking_id, leo_booking_id]])
    camp = await world.camp(teacher, audience="all")
    wish = {"optionId": camp["options"][0]["id"], "playerId": noah["id"], "photoConsent": True}
    placed_reg = await register_family(db.db, parent, camp["event"]["id"], NewRegistration.model_validate(wish), new_id("ord"), None)
    reg_id = placed_reg["registration"]["id"]
    soon = _iso(datetime.now(UTC) + timedelta(hours=2))
    starts = _iso(session["s"])

    move = {
        "changeId": "chg_1",
        "version": "v_a1",
        "kind": "class",
        "askedBy": "coach",
        "askedByName": "Alex Rivera",
        "state": "open",
        "appliedBy": None,
        "endReason": None,
        "endedBy": None,
        "replacedBy": None,
        "reason": {"key": "court_availability", "label": "Court availability"},
        "note": None,
        "ifDeclined": None,
        "answerBy": soon,
        "coachAnswer": None,
        "dates": [
            {
                "sessionId": session_id,
                "title": "Group lesson",
                "timezone": "America/Los_Angeles",
                "kind": "group",
                "changes": ["time"],
                "state": "open",
                "old": {"startsAt": starts, "endsAt": starts, "place": "Fremont Tennis Center"},
                "new": {"startsAt": starts, "endsAt": starts, "place": "Fremont Tennis Center"},
                "bookings": [
                    {"bookingId": booking_id, "playerId": noah["id"], "state": "booked", "back": {"totalCents": 5680}, "clashes": []},
                    {"bookingId": "bkg_leo", "playerId": leo["id"], "state": "booked", "back": {"totalCents": 5680}, "clashes": []},
                ],
            }
        ],
        "players": [
            {"playerId": noah["id"], "name": "Noah Kim", "answer": "pending", "allowed": ["answer"]},
            {"playerId": leo["id"], "name": "Leo Kim", "answer": "pending", "allowed": ["answer"]},
        ],
        "counts": {"accepted": 0, "declined": 0, "pending": 2, "total": 2},
        "allowed": ["answer"],
    }
    join = {
        "requestId": "bkg_maya",
        "version": "v_r1",
        "requestedAt": "2026-11-30T23:10:00.000Z",
        "state": "open",
        "endReason": None,
        "supersededBy": None,
        "player": {"playerId": noah["id"], "name": "Noah Kim", "level": "NTRP 3.5", "levelNote": "needs 4–5", "photoUrl": None},
        "coachName": "Alex Rivera",
        "klass": {
            "sessionId": session_id,
            "title": "Clinic",
            "startsAt": starts,
            "endsAt": starts,
            "place": "Fremont Tennis Center",
            "priceCents": 4500,
            "spotsLeft": 1,
            "capacity": 8,
            "booked": 7,
            "offeredHeld": 0,
        },
        "position": None,
        "seen": {"startsAt": starts, "place": "Fremont Tennis Center", "priceCents": 4500, "cancelWindowHours": 24},
        "changed": None,
        "changedNote": None,
        "acceptAllowed": True,
        "overLimitWouldMake": None,
        "allowed": ["accept", "add_to_waitlist", "decline"],
    }
    lesson = {
        "requestId": "lr_1",
        "version": "v_l1",
        "requestedAt": "2026-11-30T23:10:00.000Z",
        "state": "open",
        "endReason": None,
        "answeredBy": None,
        "answeredRef": None,
        "coach": {"providerId": teacher["providerId"], "name": "Alex Rivera"},
        "askedBy": {"userId": parent["userId"], "name": "Dave Kim"},
        "player": {"playerId": noah["id"], "name": "Noah Kim", "level": "NTRP 3.5", "photoUrl": None, "forChild": "Noah"},
        "kind": "private",
        "lengthMinutes": 60,
        "priceCents": 9000,
        "position": None,
        "invite": None,
        "answeredBooking": None,
        "allowed": ["pick_time", "add_to_waitlist", "decline"],
    }
    offer = {
        "bookingId": booking_id,
        "version": "v_m1",
        "sessionId": session_id,
        "title": "Clinic",
        "startsAt": starts,
        "endsAt": starts,
        "place": "Fremont Tennis Center",
        "player": {"playerId": noah["id"], "name": "Noah Kim", "photoUrl": None},
        "state": "offered",
        "endReason": None,
        "position": 1,
        "waitingCount": 1,
        "offerExpiresAt": soon,
        "priceCents": 4000,
        "allowed": ["take", "give_up"],
    }
    bill = {
        "ref": booking_id,
        "scope": "booking",
        "side": "pay",
        "state": "due",
        "method": "cash",
        "amountCents": 5680,
        "person": "Alex",
        "label": "Pay Alex $56.80",
        "member": {
            "id": booking_id,
            "title": "Clinic",
            "whenText": "soon",
            "startsAt": starts,
            "priceCents": 5500,
            "player": "Noah",
            "counterpartUserId": teacher["userId"],
        },
        "actions": [{"key": "pay"}, {"key": "iPaid"}],
        "destination": {"kind": "lesson", "path": f"/b/{booking_id}"},
    }

    seen = await fields_svc.todo_fields(
        db.db,
        parent,
        [
            {"cardKind": "move", "card": move},
            {"cardKind": "move", "card": {**move, "state": "applied", "appliedBy": "answers"}},
            {"cardKind": "join", "card": join},
            {
                "cardKind": "join",
                "card": {
                    **join,
                    "allowed": ["take_back", "review"],
                    "changed": [{"field": "price", "old": 4500, "new": 6500}],
                    "changedNote": "It now costs $65, not $45.",
                },
            },
            {"cardKind": "join", "card": {**join, "allowed": ["take_back"], "state": "declined", "endReason": "declined"}},
            {"cardKind": "lesson", "card": lesson},
            {"cardKind": "offer", "card": offer},
            {"cardKind": "offer", "card": {**offer, "state": "ended", "endReason": "expired"}},
            {"cardKind": "bill", "card": bill},
            {
                "cardKind": "bill",
                "card": {
                    **bill,
                    "side": "receive",
                    "state": "sent",
                    "actions": [{"key": "gotIt"}],
                    "member": {**bill["member"], "counterpartUserId": parent["userId"]},
                },
            },
            {"cardKind": "bill", "card": {**bill, "state": "sent", "actions": []}},
            {
                "cardKind": "bill",
                "card": {
                    "ref": reg_id,
                    "scope": "registration",
                    "side": "pay",
                    "state": "due",
                    "method": "venmo",
                    "amountCents": 15000,
                    "person": "Alex",
                    "label": "Pay Alex $150",
                    "member": {"id": reg_id, "title": "Summer Camp", "counterpartUserId": teacher["userId"]},
                    "actions": [{"key": "pay"}],
                    "destination": {"kind": "camp", "locationName": "Central Park Courts", "path": f"/r/{reg_id}"},
                },
            },
            {
                "cardKind": "bill",
                "card": {
                    "status": {"ref": "ord_1", "scope": "order", "side": "pay", "state": "due"},
                    "ref": "ord_1",
                    "scope": "order",
                    "side": "pay",
                    "state": "due",
                    "amountCents": 8000,
                    "person": "Alex",
                    "members": [{"kind": "booking", "id": booking_id}, {"kind": "booking", "id": leo_booking_id}],
                    "member": {"id": booking_id, "counterpartUserId": teacher["userId"]},
                    "actions": [{"key": "pay"}],
                    "destination": {"kind": "order", "path": "/o/ord_1"},
                },
            },
            {
                "cardKind": "bill",
                "card": {
                    "ref": "pur_1",
                    "scope": "purchase",
                    "side": "pay",
                    "state": "due",
                    "amountCents": 90000,
                    "person": "Alex",
                    "member": {"id": "pur_1", "ownerName": "Dave Kim", "counterpartUserId": teacher["userId"]},
                    "actions": [{"key": "pay"}],
                    "destination": {"kind": "pack", "path": "/p/pur_1"},
                },
            },
            {"cardKind": "attendance", "card": {"sessionId": session_id}},
        ],
    )

    assert [f["group"] for f in seen] == [
        "reply",
        "done",
        "reply",
        "reply",
        "done",
        "reply",
        "reply",
        "done",
        "pay",
        "confirm",
        "done",
        "pay",
        "pay",
        "pay",
        "tasks",
    ]
    assert seen[0]["dueAt"] == soon
    assert seen[0]["dueSoon"] is True
    assert seen[0]["days"][0]["changed"] is False
    [provider] = await db.db.query("SELECT timezone AS tz FROM providers WHERE id = $1", [teacher["providerId"]])
    assert [f["timeZone"] for f in seen] == [
        "America/Los_Angeles",
        "America/Los_Angeles",
        session["tz"],
        session["tz"],
        session["tz"],
        None,
        session["tz"],
        session["tz"],
        session["tz"],
        session["tz"],
        session["tz"],
        session["tz"],
        session["tz"],
        provider["tz"],
        session["tz"],
    ]
    assert seen[0]["sessionKind"] == "group"
    assert seen[0]["amount"] == {"text": "$113.60", "cents": 11360}
    assert seen[0]["reason"] == {"key": "court_availability", "label": "Court availability"}
    assert seen[0]["allowed"] == ["answer"]
    assert seen[0]["change"] == move
    assert seen[1]["dueAt"] is None
    assert seen[2]["dueAt"] == starts
    assert seen[2]["sessionKind"] == "group"
    assert seen[2]["amount"] == {"text": "$45", "cents": 4500}
    assert (seen[2]["level"], seen[2]["levelNeeds"], seen[2]["spotsLeft"], seen[2]["sentAt"]) == (
        "NTRP 3.5",
        "needs 4–5",
        1,
        "2026-11-30T23:10:00.000Z",
    )
    assert seen[2]["days"][0]["changed"] is False
    assert seen[3]["note"] == "It now costs $65, not $45."
    assert seen[5]["dueAt"] is None
    assert seen[5]["sessionKind"] == "lesson"
    assert seen[5]["days"] == []
    assert seen[6]["dueAt"] == soon
    assert seen[6]["dueSoon"] is True
    assert seen[6]["amount"] == {"text": "$40", "cents": 4000}
    assert seen[8]["dueAt"] == starts
    assert seen[8]["sessionKind"] == "group"
    assert seen[8]["people"] == [{"playerId": noah["id"], "name": "Noah Kim"}]
    assert seen[8]["amount"] == {"text": "$56.80", "cents": 5680}
    assert seen[8]["allowed"] == ["pay", "iPaid"]
    assert seen[8]["payee"] == {"name": "Alex Rivera", "photoUrl": "https://cdn.example.com/alex.jpg"}
    assert seen[9]["payee"] == {"name": "Dave Kim", "photoUrl": None}
    assert seen[11]["sessionKind"] == "camp"
    assert seen[11]["people"] == [{"playerId": noah["id"], "name": "Noah Kim"}]
    assert seen[11]["dueAt"] is not None
    assert len(seen[11]["days"]) >= 1
    assert seen[11]["payee"] == {"name": "Alex Rivera", "photoUrl": "https://cdn.example.com/alex.jpg"}
    assert seen[12]["people"] == [{"playerId": noah["id"], "name": "Noah Kim"}, {"playerId": leo["id"], "name": "Leo Kim"}]
    assert seen[12]["dueAt"] == starts
    assert seen[12]["amount"] == {"text": "$80", "cents": 8000}
    assert seen[13]["dueAt"] is None
    assert seen[13]["people"] == [{"playerId": None, "name": "Dave Kim"}]
    assert seen[13]["payee"] == {"name": "Alex Rivera", "photoUrl": "https://cdn.example.com/alex.jpg"}
    assert seen[14]["sessionKind"] == "group"
    assert seen[14]["people"] == [{"playerId": noah["id"], "name": "Noah Kim"}, {"playerId": leo["id"], "name": "Leo Kim"}]
    assert seen[14]["allowed"] == []
    assert seen[14]["days"][0]["changed"] is False
    assert await fields_svc.todo_fields(db.db, parent, []) == []
