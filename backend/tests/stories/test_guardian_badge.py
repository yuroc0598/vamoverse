import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.people import book


async def _coach_world(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    teacher_headers = await on_the_phone(teacher)
    made = await api.post(
        "/v1/coach/offerings",
        headers=keyed(teacher_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 10,
            "priceCents": 0,
            "startDate": world.in_days(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    offering = made.json()["offering"]
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["id"]])
    [row] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, teacher_headers, row["slug"], session["id"]


async def _guardian(api: httpx.AsyncClient, name: str) -> tuple[dict, dict]:
    person = await world.player(name)
    return person, await on_the_phone(person)


async def _junior(parent: dict, name: str, birth_year: int) -> dict:
    made = await world.junior(parent, name, birth_year)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [made["id"]])
    return made


async def _card(api: httpx.AsyncClient, headers: dict, slug: str, session_id: str) -> dict:
    seen = await api.get(f"/v1/coaches/{slug}/schedule", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return next(s for s in seen.json()["sessions"] if s["id"] == session_id)


async def test_one_confirmed_child_names_the_first_name(api: httpx.AsyncClient) -> None:
    _, _, slug, session_id = await _coach_world(api)
    parent, phone = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    placed = await book(api, parent, session_id, playerIds=[leo["id"]])
    assert placed["booking"]["status"] == "confirmed"
    card = await _card(api, phone, slug, session_id)
    assert card["mine"] == "booked"
    assert card["mineChild"] == {"firstName": "Leo"}


async def test_two_children_or_an_adult_along_never_names(api: httpx.AsyncClient) -> None:
    _, _, slug, session_id = await _coach_world(api)
    parent, phone = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    mia = await _junior(parent, "Mia Cruz", 2015)
    await book(api, parent, session_id, playerIds=[leo["id"], mia["id"]])
    assert (await _card(api, phone, slug, session_id))["mineChild"] is None
    await _db.db.query("DELETE FROM bookings WHERE session_id = $1", [session_id])
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await book(api, parent, session_id, playerIds=[leo["id"], mine["id"]])
    assert (await _card(api, phone, slug, session_id))["mineChild"] is None


async def test_single_pending_rows_keep_the_pill_and_name_only_held_and_offered(api: httpx.AsyncClient) -> None:
    _, _, slug, session_id = await _coach_world(api)
    parent, phone = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    placed = await book(api, parent, session_id, playerIds=[leo["id"]])
    expected = {"held": "booked", "invited": "invited", "waitlisted": "waitlisted", "offered": "offered", "requested": "requested"}
    for status, mine in expected.items():
        await _db.db.query("UPDATE bookings SET status = $2, offer_expires_at = now() + interval '1 hour' WHERE id = $1", [placed["booking"]["id"], status])
        card = await _card(api, phone, slug, session_id)
        assert card["mine"] == mine, status
        assert card["mineChild"] == ({"firstName": "Leo"} if status in ("held", "offered") else None), status
    await _db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [placed["booking"]["id"]])
    assert (await _card(api, phone, slug, session_id))["mine"] is None
    assert (await _card(api, phone, slug, session_id))["mineChild"] is None


async def test_only_the_guardian_gets_the_name(api: httpx.AsyncClient) -> None:
    _, _, slug, session_id = await _coach_world(api)
    parent, phone = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    placed = await book(api, parent, session_id, playerIds=[leo["id"]])
    payer, payer_phone = await _guardian(api, "Pat Payer")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [placed["booking"]["id"], payer["userId"]])
    assert (await _card(api, payer_phone, slug, session_id))["mineChild"] is None
    assert (await _card(api, phone, slug, session_id))["mineChild"] == {"firstName": "Leo"}
    _, stranger_phone = await _guardian(api, "Sam Stranger")
    stranger_card = await _card(api, stranger_phone, slug, session_id)
    assert stranger_card["mine"] is None
    assert stranger_card["mineChild"] is None
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [leo["id"]])
    assert (await _card(api, phone, slug, session_id))["mineChild"] is None


async def test_each_session_is_judged_on_its_own(api: httpx.AsyncClient) -> None:
    _, teacher_headers, slug, session_id = await _coach_world(api)
    parent, phone = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    mia = await _junior(parent, "Mia Cruz", 2015)
    await book(api, parent, session_id, playerIds=[leo["id"]])
    made = await api.post(
        "/v1/coach/offerings",
        headers=keyed(teacher_headers),
        json={
            "kind": "group",
            "title": "Second clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 0,
            "startDate": world.in_days(4),
            "startTime": "11:00",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    [other] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made.json()["offering"]["id"]])
    await book(api, parent, other["id"], playerIds=[mia["id"]])
    assert (await _card(api, phone, slug, session_id))["mineChild"] == {"firstName": "Leo"}
    assert (await _card(api, phone, slug, other["id"]))["mineChild"] == {"firstName": "Mia"}


async def test_anonymous_sees_no_mine_and_no_name(api: httpx.AsyncClient) -> None:
    _, _, slug, session_id = await _coach_world(api)
    parent, _ = await _guardian(api, "Dana Cruz")
    leo = await _junior(parent, "Leo Cruz", 2016)
    await book(api, parent, session_id, playerIds=[leo["id"]])
    seen = await api.get(f"/v1/coaches/{slug}/schedule")
    assert seen.status_code == 200, seen.text[:200]
    raw = seen.text
    assert "Leo" not in raw
    assert "mineChild" not in raw
    assert '"mine"' not in raw
