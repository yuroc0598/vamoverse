from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.notifications.service import dispatcher as text_dispatcher
from app.domains.notifications.service.dispatcher import deliver_invite_texts
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people

JO = "+14155550142"


def _number(n: int) -> str:
    return f"+1415555{1000 + n:04}"


async def _create(api: httpx.AsyncClient, coach: dict, **changes) -> dict:
    wish = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["cash"],
        "startDate": world.in_days(4),
        "startTime": "07:00",
        "durationMinutes": 60,
        "holidays": "keep",
        "allowOverlap": True,
        **changes,
    }
    made = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=wish)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def _pending(api: httpx.AsyncClient, coach: dict) -> list:
    page = await api.get("/v1/coach/invite-page", headers=coach)
    assert page.status_code == 200, page.text[:300]
    return page.json()["pending"]


async def _clients(api: httpx.AsyncClient, coach: dict) -> list:
    crew = await api.get("/v1/coach/clients", headers=coach, params={"limit": 50})
    assert crew.status_code == 200, crew.text[:300]
    return crew.json()["items"]


async def _code(teacher: dict) -> str:
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    return row["code"]


async def _join(api: httpx.AsyncClient, person: dict, code: str) -> dict:
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code})
    assert joined.status_code in (200, 201), joined.text[:300]
    return joined.json()


async def _verify(user_id: str, phone: str) -> None:
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [user_id, phone])


def _texts(monkeypatch: pytest.MonkeyPatch) -> list:
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    return calls


async def test_lesson_for_phone_texts_once_then_joins_on_signup(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    teacher, coach = await people.coach()
    made = await _create(api, coach, forPhone="(415) 555-0142", forName="Jo Park")
    assert made["booked"] == 0 and made["booking"] is None
    assert made["offering"]["visibility"] == "invite"
    assert made["onlyFor"]["name"] == "Jo Park" and made["onlyFor"]["playerId"] is None
    await deliver_invite_texts(_db.db, 500)
    invites = [c for c in calls if "Join with this number" in c[1]]
    assert len(invites) == 1 and invites[0][0] == JO
    assert "invite=" in invites[0][1]
    weekly = await _create(
        api,
        coach,
        title="Weekly private",
        forPhone=JO,
        forName="Jo Park",
        startTime="09:00",
        repeatWeekdays=[world.api_weekday(world.in_days(9))],
        endDate=world.in_days(30),
    )
    await deliver_invite_texts(_db.db, 500)
    assert len([c for c in calls if "Join with this number" in c[1]]) == 1
    assert [p["name"] for p in await _pending(api, coach)] == ["Jo Park"]
    assert await _db.db.query("SELECT 1 FROM bookings WHERE offering_id = ANY($1)", [[made["offering"]["id"], weekly["offering"]["id"]]]) == []
    jo = await world.player("Jo Park")
    await _verify(jo["userId"], JO)
    assert (await _join(api, jo, await _code(teacher)))["invitedLessons"] == 2
    assert await _pending(api, coach) == []
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE player_id = $1 AND status = 'invited'", [jo["playerId"]])
    assert row["n"] >= 2
    todo = await api.get("/v1/todo", headers=await on_the_phone(jo))
    assert len([c for c in todo.json()["cards"] if c["kind"] in ("invite", "invite_series")]) == 2
    assert (await _join(api, jo, await _code(teacher)))["invitedLessons"] == 0
    await deliver_invite_texts(_db.db, 500)
    assert len([c for c in calls if "Join with this number" in c[1]]) == 1


async def test_other_or_unverified_number_gets_nothing(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _texts(monkeypatch)
    teacher, coach = await people.coach()
    await _create(api, coach, forPhone=JO, forName="Jo Park")
    other = await world.player("Sam Lee")
    await _verify(other["userId"], "+14155550199")
    assert (await _join(api, other, await _code(teacher)))["invitedLessons"] == 0
    stranger = await world.player("Jo Park")
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = NULL WHERE id = $1", [stranger["userId"], JO])
    refused = await api.post("/v1/me/coaches", headers=await on_the_phone(stranger), json={"code": await _code(teacher)})
    assert refused.status_code == 403 and refused.json()["error"]["details"]["reason"] == "phone_not_verified"
    assert [p["name"] for p in await _pending(api, coach)] == ["Jo Park"]
    assert await _db.db.query("SELECT delivered_at FROM offering_phone_invites") == [{"delivered_at": None}]
    jo = await world.player("Jo Park")
    await _verify(jo["userId"], "+14155550188")
    await _db.db.query("UPDATE users SET phone = NULL WHERE id = $1", [stranger["userId"]])
    await _verify(jo["userId"], JO)
    assert (await _join(api, jo, await _code(teacher)))["invitedLessons"] == 1


async def test_booking_elsewhere_keeps_the_waiting_invite(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _texts(monkeypatch)
    teacher, coach = await people.coach()
    await _create(api, coach, forPhone=JO, forName="Jo Park")
    session = await people.series(teacher, title="Drills", capacity=4)
    jo = await world.player("Jo Park")
    await _verify(jo["userId"], JO)
    await people.book(api, jo, session)
    assert [p["name"] for p in await _pending(api, coach)] == ["Jo Park"]
    assert (await _join(api, jo, await _code(teacher)))["invitedLessons"] == 1
    assert await _pending(api, coach) == []


async def test_for_lesson_validates_person_number_name_and_kind(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    maya = await world.player("Maya Chen")

    async def denied(**changes) -> str:
        wish = {
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "07:00",
            "durationMinutes": 60,
            **changes,
        }
        made = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=wish)
        assert made.status_code == 400, made.text[:200]
        return made.json()["error"]["details"]["reason"]

    assert await denied(forPhone=JO, forName="Jo", forPlayerId=maya["playerId"]) == "for_one_person"
    assert await denied(forPhone="555-01", forName="Jo") == "invalid_phone"
    assert await denied(forPhone=JO) == "name_required"
    assert await denied(forPhone=JO, forName="Jo", kind="group", capacity=4) == "student_kind"
    listed = await api.get("/v1/coach/offerings", headers=coach, params={"kind": "lessons"})
    assert listed.json()["current"] == []
    assert await _pending(api, coach) == []


async def test_connected_account_gets_invite_with_typed_name(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    teacher, maya = await people.connected_coach_and_player()
    coach = await on_the_phone(teacher)
    await _verify(maya["userId"], JO)
    await _create(api, coach, forPhone="415-555-0142", forName="Jo Park")
    await deliver_invite_texts(_db.db, 500)
    assert [c for c in calls if "Join with this number" in c[1]] == []
    [booking] = await _db.db.query("SELECT id, status, player_name AS name FROM bookings WHERE player_id = $1", [maya["playerId"]])
    assert booking["status"] == "invited" and booking["name"] == "Jo Park"
    todo = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert any(c["kind"] == "invite" for c in todo.json()["cards"])
    assert [p["name"] for p in await _pending(api, coach)] == ["Jo Park"]
    assert await _clients(api, coach) == []
    assert (await api.get(f"/v1/coach/clients/{maya['playerId']}", headers=coach)).status_code == 404
    accepted = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers=await on_the_phone(maya), json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert [c["playerId"] for c in await _clients(api, coach)] == [maya["playerId"]]
    assert await _pending(api, coach) == []


async def test_unconnected_account_gets_notice_and_join_connects(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    teacher, coach = await people.coach()
    maya = await world.player("Maya Chen")
    await _verify(maya["userId"], JO)
    await _create(api, coach, forPhone=JO, forName="Maya")
    await deliver_invite_texts(_db.db, 500)
    assert [c for c in calls if "Join with this number" in c[1]] == []
    assert await _db.db.query("SELECT 1 FROM bookings WHERE player_id = $1", [maya["playerId"]]) == []
    [notice] = await _db.db.query("SELECT title, link FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'", [maya["userId"]])
    assert notice["title"] == "Alex Rivera set up a lesson for you" and notice["link"].endswith(f"?invite={await _code(teacher)}")
    assert (await _join(api, maya, await _code(teacher)))["invitedLessons"] == 1
    assert await _db.db.query("SELECT source FROM connections") == [{"source": "phone_invite"}]
    todo = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert any(c["kind"] == "invite" for c in todo.json()["cards"])
    await _create(api, coach, forPhone=JO, forName="Maya", startTime="11:00")
    assert await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'", [maya["userId"]]) == [{"n": 1}]


async def test_reply_hides_identity_for_every_account_state(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    teachers = [await world.coach(name) for name in ("Alex Rivera", "Sam Okafor", "Lee Park", "Ana Ruiz")]
    maya = await world.player("Maya Chen")
    await _verify(maya["userId"], JO)

    asked = await request_connection(_db.db, maya, teachers[0]["userId"], None)
    await accept_request(_db.db, teachers[0], asked["requestId"])
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teachers[2]["providerId"], maya["userId"]])
    replies = []
    for i, teacher in enumerate(teachers):
        number = JO if i < 3 else "+14155550143"
        replies.append(await _create(api, await on_the_phone(teacher), forPhone=number, forName="Jo Park"))
    shapes = [
        repr({"booked": r["booked"], "booking": r["booking"], "onlyFor": {**r["onlyFor"], "phoneText": None, "text": None}, "keys": sorted(r.keys())})
        for r in replies
    ]
    assert len(set(shapes)) == 1
    for r in replies:
        assert "Maya" not in repr(r) and maya["playerId"] not in repr(r)
    await deliver_invite_texts(_db.db, 500)
    assert [c[0] for c in calls if "Join with this number" in c[1]] == ["+14155550143"]
    assert await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'", [maya["userId"]]) == [{"n": 1}]
    assert await _db.db.query(
        "SELECT o.provider_id AS provider FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.player_id = $1", [maya["playerId"]]
    ) == [{"provider": teachers[0]["providerId"]}]


async def test_for_player_must_be_connected_and_clients_only_on_accept(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    maya = await world.player("Maya Chen")
    denied = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "07:00",
            "durationMinutes": 60,
            "forPlayerId": maya["playerId"],
        },
    )
    assert denied.status_code == 403 and denied.json()["error"]["details"]["reason"] == "not_connected"

    asked = await request_connection(_db.db, maya, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    made = await _create(api, coach, forPlayerId=maya["playerId"])
    assert made["booked"] == 1 and made["booking"]["status"] == "invited"
    assert made["onlyFor"]["playerId"] == maya["playerId"] and made["onlyFor"]["name"] == "Maya Chen"
    assert await _clients(api, coach) == []
    accepted = await api.post(f"/v1/bookings/{made['booking']['id']}/accept-invite", headers=await on_the_phone(maya), json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert [c["playerId"] for c in await _clients(api, coach)] == [maya["playerId"]]


async def test_invite_names_guardian_for_child_and_player_for_adult(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])

    maya = await world.player("Maya Chen")
    asked = await request_connection(_db.db, maya, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    adult = await _create(api, coach, forPlayerId=maya["playerId"])
    assert adult["onlyFor"]["playerId"] == maya["playerId"] and adult["onlyFor"]["bookerName"] == "Maya Chen"
    dave = await world.player("Dave Kim")
    [leo] = await people.kids(dave, ("Leo Kim",), "green_ball")
    asked = await request_connection(_db.db, dave, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    child = await _create(api, coach, forPlayerId=leo["id"], startTime="09:00")
    assert child["onlyFor"]["playerId"] == leo["id"] and child["onlyFor"]["bookerName"] == "Dave Kim"


async def test_kid_pick_hides_details_and_clients_only_on_accept(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])

    dave = await world.player("Dave Kim")
    [leo] = await people.kids(dave, ("Leo Kim",), "green_ball")
    denied = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "07:00",
            "durationMinutes": 60,
            "forPlayerId": leo["id"],
        },
    )
    assert denied.status_code == 403 and denied.json()["error"]["details"]["reason"] == "not_connected"
    asked = await request_connection(_db.db, dave, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    made = await _create(api, coach, forPlayerId=leo["id"])
    assert made["onlyFor"] == {
        "playerId": leo["id"],
        "name": "Leo Kim",
        "text": "Only Leo Kim can see this lesson",
        "phoneText": None,
        "bookerName": "Dave Kim",
    }
    assert "green_ball" not in repr(made) and "2014" not in repr(made)
    assert await _clients(api, coach) == []
    accepted = await api.post(f"/v1/bookings/{made['booking']['id']}/accept-invite", headers=await on_the_phone(dave), json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert [c["playerId"] for c in await _clients(api, coach)] == [leo["id"]]


async def test_blocked_connection_cannot_be_picked(api: httpx.AsyncClient) -> None:
    teacher, maya = await people.connected_coach_and_player()
    coach = await on_the_phone(teacher)
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    denied = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "07:00",
            "durationMinutes": 60,
            "forPlayerId": maya["playerId"],
        },
    )
    assert denied.status_code == 403, denied.text[:200]
    listed = await api.get("/v1/coach/offerings", headers=coach, params={"kind": "lessons"})
    assert listed.json()["current"] == []


async def test_empty_for_is_open_time(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    made = await _create(api, coach)
    assert made["onlyFor"] is None and made["booked"] == 0
    assert made["offering"]["visibility"] != "invite"
    assert await _pending(api, coach) == []


async def test_one_text_per_coach_and_number_per_30_days(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    _, coach = await people.coach()
    await _create(api, coach, forPhone=JO, forName="Jo Park")
    [invite] = await _pending(api, coach)
    removed = await api.delete(f"/v1/coach/client-invites/{invite['id']}", headers=coach)
    assert removed.status_code == 204, removed.text[:200]
    assert await _pending(api, coach) == []
    await _create(api, coach, forPhone=JO, forName="Jo Park", startTime="10:00")
    assert [p["name"] for p in await _pending(api, coach)] == ["Jo Park"]
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 1
    await _db.db.query("UPDATE invite_texts SET texted_at = now() - interval '31 days'")
    await _create(api, coach, forPhone=JO, forName="Jo Park", startTime="12:00")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 2


async def test_coach_and_number_daily_caps(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    _, coach = await people.coach()
    for i in range(11):
        await _create(api, coach, forPhone=_number(i), forName=f"Player {i}", startTime=f"{6 + i:02}:00")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 10
    assert len(await _pending(api, coach)) == 11
    calls.clear()
    for name in ("Sam Okafor", "Lee Park", "Ana Ruiz", "Kim Diaz"):
        teacher = await world.coach(name)
        await _create(api, await on_the_phone(teacher), forPhone=JO, forName="Jo Park")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 3


async def test_capped_coach_leaves_number_texts_for_others(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _texts(monkeypatch)
    _, coach = await people.coach()
    for i in range(10):
        await _create(api, coach, forPhone=_number(i), forName=f"Player {i}", startTime=f"{6 + i:02}:00")
    for i in range(3):
        await _create(api, coach, forPhone=JO, forName="Jo Park", startTime=f"{17 + i}:02")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 10
    calls.clear()
    for name in ("Sam Okafor", "Lee Park", "Ana Ruiz"):
        teacher = await world.coach(name)
        await _create(api, await on_the_phone(teacher), forPhone=JO, forName="Jo Park")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 3


async def test_failed_text_retries_with_next_lesson(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []
    state = {"fail": True}

    async def flaky(to: str, body: str) -> bool:
        calls.append((to, body))
        if state["fail"]:
            state["fail"] = False
            return False
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", flaky)
    _, coach = await people.coach()
    await _create(api, coach, forPhone=JO, forName="Jo Park")
    await deliver_invite_texts(_db.db, 500)
    assert await _db.db.query("SELECT count(*)::int AS n FROM invite_texts") == [{"n": 0}]
    assert await _db.db.query("SELECT count(*)::int AS n FROM invite_text_queue") == [{"n": 0}]
    await _create(api, coach, forPhone=JO, forName="Jo Park", startTime="10:00")
    await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 2
    assert await _db.db.query("SELECT count(*)::int AS n FROM invite_texts") == [{"n": 1}]
