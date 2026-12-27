from uuid import uuid4

import httpx
import pytest_asyncio

from app.core import db
from app.domains.chat.service.threads import direct_thread
from app.main import app
from tests import world
from tests.api.people import HERE, on_the_phone
from tests.coverage import recorded


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _coach(name: str = "Alex Invite"):
    teacher = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    return row["id"]


_FEEDERS: dict[str, str] = {}


async def _ensure_client(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> None:
    if parent["userId"] in _FEEDERS:
        return
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    feeder_sid = await _session_id(feeder["offering"]["id"])
    phone = await on_the_phone(parent)
    body: dict = {"sessionId": feeder_sid, "playerIds": [player_id]} if player_id != await _self_player_id(parent["userId"]) else {"sessionId": feeder_sid}
    first = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert first.status_code == 201, first.text[:200]
    _FEEDERS[parent["userId"]] = feeder_sid


async def _invite(api: httpx.AsyncClient, teacher, parent: dict, session_id: str, player_id: str) -> str:
    await _ensure_client(api, teacher, parent, player_id)
    made = await api.post(f"/v1/coach/sessions/{session_id}/players", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id})
    assert made.status_code == 201, made.text[:200]
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["id"]


async def _camp_invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> str:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    await _ensure_client(api, teacher, parent, player_id)
    data = {
        "kind": "camp",
        "title": "Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(4), "endDate": world.in_days(6), "startTime": "09:00", "endTime": "12:00"},
        "locationName": "Central Park Courts",
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": 5000}],
    }
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made['event']['id']}/options/{made['options'][0]['id']}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": player_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["registrationId"]


async def _lines(thread_id: str) -> list[tuple]:
    rows = await db.db.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind IN ('invite_cancelled', 'invite_declined')"
        " ORDER BY created_at, audience",
        [thread_id],
    )
    return [(r["audience"], r["body"]) for r in rows]


async def _thread(teacher, parent: dict) -> str:
    return await direct_thread(db.db, teacher["providerId"], parent["userId"])


async def _self_player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def test_take_back_private_posts_both_sides(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Invite")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(await on_the_phone(teacher)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"] == f"You cancelled the invitation for {lines['coach'].split('for ', 1)[1]}"
    assert lines["coach"].startswith("You cancelled the invitation for ") and " at " in lines["coach"]
    assert lines["others"].startswith("Alex cancelled the invitation for ") and " at " in lines["others"]


async def test_take_back_private_for_child(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Dave Invite")
    kid = await world.junior(parent, "Leo Invite", 2016)
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), kid["id"])
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(await on_the_phone(teacher)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert "for Leo for " in lines["coach"] and lines["coach"].startswith("You cancelled the invitation for Leo for ")
    assert lines["others"].startswith("Alex cancelled the invitation for Leo for ")


async def test_take_back_class_date_names_title(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Class")
    lesson = await world.lesson(teacher, title="Saturday Match Play (4.0)", kind="group", capacity=8)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(await on_the_phone(teacher)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("You cancelled the invitation to Saturday Match Play, ") and "(4.0)" not in lines["coach"]
    assert lines["others"].startswith("Alex cancelled the invitation to Saturday Match Play, ")


async def test_decline_private_posts_both_sides(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Decline")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    done = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_new(await on_the_phone(parent)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("Maya declined your invitation for ") and " at " in lines["coach"]
    assert lines["others"].startswith("You declined the invitation for ") and " at " in lines["others"]


async def test_decline_private_for_child(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Dave Decline")
    kid = await world.junior(parent, "Leo Decline", 2016)
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), kid["id"])
    done = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_new(await on_the_phone(parent)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("Dave declined your invitation for Leo, ")
    assert lines["others"].startswith("You declined the invitation for Leo, ")


async def test_decline_class_date_names_title(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Series1")
    lesson = await world.lesson(teacher, title="Saturday Match Play", kind="group", capacity=8)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    done = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_new(await on_the_phone(parent)), json={})
    assert done.status_code == 200, done.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("Maya declined your invitation to Saturday Match Play, ")
    assert lines["others"].startswith("You declined the invitation to Saturday Match Play, ")


async def test_series_decline_posts_one_line(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Series4")
    lesson = await world.lesson(
        teacher, title="Saturday Match Play (4.0)", kind="group", capacity=8, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(31)
    )
    sessions = await db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > now() ORDER BY starts_at, id LIMIT 4", [lesson["offering"]["id"]]
    )
    assert len(sessions) == 4
    thread_id = await _thread(teacher, parent)
    mine = await _self_player_id(parent["userId"])
    first = await _invite(api, teacher, parent, sessions[0]["id"], mine)
    for session in sessions[1:]:
        await _invite(api, teacher, parent, session["id"], mine)
    done = await api.post(f"/v1/bookings/{first}/decline-invite", headers=_new(await on_the_phone(parent)), json={"allInSeries": True})
    assert done.status_code == 200, done.text[:200]
    lines = await _lines(thread_id)
    assert len(lines) == 2
    bodies = dict(lines)
    assert bodies["coach"].startswith("Maya declined your invitation to Saturday Match Play, 4 dates, ") and "(4.0)" not in bodies["coach"]
    assert bodies["others"].startswith("You declined the invitation to Saturday Match Play, 4 dates, ")


async def test_second_decline_writes_nothing_more(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Twice")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    phone = await on_the_phone(parent)
    first = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_new(phone), json={})
    assert first.status_code == 200, first.text[:200]
    again = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_new(phone), json={})
    assert again.status_code == 409, again.text[:200]
    assert len(await _lines(thread_id)) == 2


async def test_block_closes_invite_without_line(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service.blocks import end_everything_between

    teacher, parent = await _coach(), await world.player("Maya Blocked")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    await end_everything_between(db.db, teacher["userId"], parent["userId"])
    assert await _lines(thread_id) == []


async def test_expired_invite_posts_no_line(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Maya Past")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    thread_id = await _thread(teacher, parent)
    session_id = await _session_id(lesson["offering"]["id"])
    await _invite(api, teacher, parent, session_id, await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() - interval '30 minutes' WHERE id = $1", [session_id])
    assert await _lines(thread_id) == []


async def test_camp_invite_lines(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Dave Camp")
    kid = await world.junior(parent, "Leo Camp", 2017)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    thread_id = await _thread(teacher, parent)
    gone = await _camp_invite(api, teacher, parent, kid["id"])
    taken = await api.post(f"/v1/host/registrations/{gone}/cancel-invite", headers=_new(await on_the_phone(teacher)))
    assert taken.status_code == 200, taken.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("You cancelled the invitation for Leo to Junior Camp, ")
    assert lines["others"].startswith("Alex cancelled the invitation for Leo to Junior Camp, ")
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1", [thread_id])
    left = await _camp_invite(api, teacher, parent, kid["id"])
    no = await api.post(f"/v1/registrations/{left}/decline", headers=_new(await on_the_phone(parent)), json={})
    assert no.status_code == 200, no.text[:200]
    lines = dict(await _lines(thread_id))
    assert lines["coach"].startswith("Dave declined your invitation for Leo to Junior Camp, ")
    assert lines["others"].startswith("You declined the invitation for Leo to Junior Camp, ")


async def test_invite_starts_chat_between_strangers(api: httpx.AsyncClient) -> None:
    from app.core.paging import PageRequest
    from app.domains.chat.service.reading import list_messages

    teacher, parent = await _coach(), await world.player("Omar Stranger")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    assert await db.db.query("SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2", [teacher["providerId"], parent["userId"]]) == []
    booking_id = await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    [thread] = await db.db.query("SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2", [teacher["providerId"], parent["userId"]])
    cards = await db.db.query(
        "SELECT update_kind FROM messages WHERE conversation_id = $1 AND update_kind = 'invite' AND subject_id = $2", [thread["id"], booking_id]
    )
    assert len(cards) == 2
    for me in (teacher, parent):
        seen = await list_messages(db.db, me, thread["id"], PageRequest(20, "", None))
        assert any((m["update"] or {}).get("kind") == "invite" for m in seen["messages"])


async def test_invite_after_block_starts_no_chat(database: db.Db) -> None:
    from app.domains.bookings.service.booking_updates import post_invite_update

    teacher = await world.coach("Alex Blocker")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Omar Blocked")
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    [session] = await database.query(
        'SELECT s.id, s.starts_at AS "startsAt", o.title, o.kind, o.timezone, s.provider_id AS "providerId", u.display_name AS "providerName"'
        " FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id"
        " WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id LIMIT 1",
        [lesson["offering"]["id"]],
    )
    [me] = await database.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], method="cash")
    [booking] = await database.query(
        'SELECT b.id, b.player_id AS "playerId", p.display_name AS "playerName", b.booked_by_user_id AS "bookedByUserId"'
        " FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.player_id = $2",
        [session["id"], me["id"]],
    )
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], parent["userId"]])
    lite = {"id": booking["id"], "playerId": booking["playerId"], "playerName": booking["playerName"], "bookedByUserId": booking["bookedByUserId"]}
    sess = {
        "providerId": session["providerId"],
        "providerName": session["providerName"],
        "title": session["title"],
        "kind": session["kind"],
        "startsAt": session["startsAt"],
        "timezone": session["timezone"],
    }
    await database.query("DELETE FROM conversations WHERE provider_id = $1 AND direct_user_id = $2", [teacher["providerId"], parent["userId"]])
    assert await post_invite_update(database, lite, sess) is False
    assert await database.query("SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2", [teacher["providerId"], parent["userId"]]) == []


async def test_invite_for_child_starts_chat_with_parent(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Dave Child")
    kid = await world.junior(parent, "Leo Child", 2016)
    lesson = await world.lesson(teacher, title="Private", kind="private", capacity=1)
    await _invite(api, teacher, parent, await _session_id(lesson["offering"]["id"]), kid["id"])
    [thread] = await db.db.query("SELECT id, direct_user_id FROM conversations WHERE provider_id = $1 AND kind = 'direct'", [teacher["providerId"]])
    assert thread["direct_user_id"] == parent["userId"]
