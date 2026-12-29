from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.chat.service.updates import post_update, render_update
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    outsider = await world.player("Olive Out")
    await world.lesson(coach, capacity=4)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    maya_phone = await on_the_phone(maya)
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": coach["providerId"]})).json()["threadId"]
    group = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "outsider": outsider, "direct": direct, "group": group}


def _moved(w: dict, transition: str) -> dict:
    return {
        "kind": "booking_moved",
        "eventKey": f"booking_moved:bkg_1:{transition}",
        "actor": "coach",
        "target": {"direct": {"providerId": w["coach"]["providerId"], "familyUserId": w["maya"]["userId"]}},
        "params": {
            "item": "Leo's private lesson",
            "coach": "Alex",
            "from": "5 PM",
            "to": "6 PM",
            "day": "Thu, Dec 3",
            "date": " Thu, Dec 3",
            "mine": "Leo's lesson",
        },
        "subject": {"type": "booking", "id": "bkg_1"},
    }


async def _update_rows(thread_id: str) -> list[dict]:
    return await db.db.query(
        "SELECT audience, recipient_user_id AS recipient, body, title, event_key AS key FROM messages "
        "WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience",
        [thread_id],
    )


async def _seen(api: httpx.AsyncClient, phone: dict, thread_id: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    return [m for m in read.json()["messages"] if m.get("kind") == "update" or m.get("update")]


async def test_direct_move_posts_one_row_per_audience(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [w["direct"]])
    result = await post_update(db.db, _moved(w, "t1"))
    assert result == {"posted": ["coach", "others"], "skipped": None}
    rows = await _update_rows(w["direct"])
    assert [(r["audience"], r["recipient"]) for r in rows] == [
        ("coach", w["coach"]["userId"]),
        ("others", w["maya"]["userId"]),
    ]
    assert {r["key"] for r in rows} == {"booking_moved:bkg_1:t1"}
    coach_seen = await _seen(api, await on_the_phone(w["coach"]), w["direct"])
    assert [m.get("update", {}).get("audience", m.get("audience")) for m in coach_seen] != []
    maya_seen = await _seen(api, await on_the_phone(w["maya"]), w["direct"])
    assert len(maya_seen) == 1 and len(coach_seen) == 1


async def test_update_write_is_idempotent_per_transition(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [w["direct"]])
    assert (await post_update(db.db, _moved(w, "t1")))["posted"] != []
    assert await post_update(db.db, _moved(w, "t1")) == {"posted": [], "skipped": "no_member"}
    assert len(await _update_rows(w["direct"])) == 2
    assert (await post_update(db.db, _moved(w, "t2")))["posted"] != []
    assert len(await _update_rows(w["direct"])) == 4


async def test_update_rejects_wrong_thread_scope(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    direct_update = _moved(w, "t1")
    direct_update["target"] = {"conversationId": w["group"]}
    with pytest.raises(ValueError, match="cannot target a group thread"):
        await post_update(db.db, direct_update)
    with pytest.raises(ValueError, match="needs an eventKey"):
        bad = _moved(w, "t1")
        bad["eventKey"] = "bogus"
        await post_update(db.db, bad)


async def test_update_posts_nothing_without_thread_member_or_when_blocked(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_confirmed'", [w["direct"]])
    ghost = dict(_moved(w, "t1"))
    ghost["target"] = {"direct": {"providerId": w["coach"]["providerId"], "familyUserId": w["outsider"]["userId"]}}
    assert await post_update(db.db, ghost) == {"posted": [], "skipped": "no_thread"}
    blocked = await api.put(f"/v1/threads/{w['direct']}/block", headers=await on_the_phone(w["coach"]), json={})
    assert blocked.status_code == 204, blocked.text[:200]
    assert await post_update(db.db, _moved(w, "t2")) == {"posted": [], "skipped": "blocked"}
    assert await _update_rows(w["direct"]) == []


async def test_update_render_rejects_bad_input(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    good = _moved(w, "t1")["params"]
    with pytest.raises(ValueError, match="cannot be posted by"):
        render_update("booking_moved", "provider", good)
    with pytest.raises(ValueError, match="needs"):
        missing = dict(good)
        del missing["to"]
        render_update("booking_moved", "coach", missing)
    with pytest.raises(ValueError, match="does not take"):
        render_update("booking_moved", "coach", {**good, "surprise": "x"})
    with pytest.raises(ValueError, match="unusable values"):
        render_update("booking_moved", "coach", {**good, "to": "x" * 161})


async def test_pair_welcome_once_and_no_updates_in_pair(api: httpx.AsyncClient) -> None:
    abe = await world.player("Abe Lin")
    beth = await world.player("Beth Ray")
    for who in (abe, beth):
        await db.db.query("UPDATE users SET find_visibility = 'everyone' WHERE id = $1", [who["userId"]])
    abe_phone = await on_the_phone(abe)
    asked = await api.post("/v1/connection-requests", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(beth)))
    assert accepted.status_code == 201, accepted.text[:200]
    thread_id = accepted.json()["threadId"]
    welcome = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1 AND kind = 'system' AND system_kind = 'connected'", [thread_id])
    assert welcome[0]["n"] == 1
    reopened = await api.post("/v1/threads", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert reopened.json()["threadId"] == thread_id
    welcome2 = await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1 AND kind = 'system' AND system_kind = 'connected'", [thread_id])
    assert welcome2[0]["n"] == 1


async def test_group_updates_rejected_for_pair_threads(api: httpx.AsyncClient) -> None:

    abe = await world.player("Abe Lin")
    beth = await world.player("Beth Ray")
    abe_phone = await on_the_phone(abe)
    asked = await api.post("/v1/connection-requests", headers=_once(abe_phone), json={"userId": beth["userId"]})
    assert asked.status_code == 201, asked.text[:200]
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=_once(await on_the_phone(beth)))
    assert accepted.status_code == 201, accepted.text[:200]
    thread_id = accepted.json()["threadId"]
    with pytest.raises(ValueError, match="pair"):
        await post_update(
            db.db,
            {
                "kind": "lesson_moved",
                "eventKey": "lesson_moved:ses_1:t1",
                "actor": "coach",
                "target": {"conversationId": thread_id},
                "recipients": "all",
                "params": {"coach": "Alex", "title": "Clinic", "day": "Wed", "from": "3 PM", "to": "4 PM"},
                "subject": {"type": "session", "id": "ses_1"},
            },
        )
    assert await db.db.query("SELECT count(*) AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'", [thread_id]) == [{"n": 0}]


async def test_group_move_excludes_provider_blocked(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    moved = {
        "kind": "lesson_moved",
        "eventKey": "lesson_moved:ses_1:blocked-only",
        "actor": "coach",
        "target": {"conversationId": w["group"]},
        "recipients": "all",
        "params": {"coach": "Alex", "title": "Clinic", "day": "Wed", "from": "3:30 PM", "to": "4:30 PM"},
        "subject": {"type": "session", "id": "ses_1"},
    }
    await db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2), ($1, $3)", [w["coach"]["providerId"], w["maya"]["userId"], w["sam"]["userId"]]
    )
    assert await post_update(db.db, moved) == {"posted": ["coach"], "skipped": None}
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1", [w["coach"]["providerId"]])
    rows = await db.db.query("SELECT audience FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience", [w["group"]])
    assert [r["audience"] for r in rows] == ["coach"]
    assert await _seen(api, await on_the_phone(w["maya"]), w["group"]) == []
    assert await _seen(api, await on_the_phone(w["sam"]), w["group"]) == []


async def test_never_synced_members_lose_notice_for_good(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    await db.db.query(
        "DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id IN ($2, $3)",
        [w["group"], w["maya"]["userId"], w["sam"]["userId"]],
    )
    moved = {
        "kind": "lesson_moved",
        "eventKey": "lesson_moved:ses_9:never-synced",
        "actor": "coach",
        "target": {"conversationId": w["group"]},
        "recipients": "all",
        "params": {"coach": "Alex", "title": "Clinic", "day": "Wed", "from": "3:30 PM", "to": "4:30 PM"},
        "subject": {"type": "session", "id": "ses_9"},
    }
    assert await post_update(db.db, moved) == {"posted": ["coach"], "skipped": None}
    await api.get("/v1/threads", headers=await on_the_phone(w["maya"]))
    await api.get("/v1/threads", headers=await on_the_phone(w["sam"]))
    rows = await db.db.query("SELECT audience FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience", [w["group"]])
    assert [r["audience"] for r in rows] == ["coach"]
