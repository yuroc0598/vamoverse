from datetime import datetime

import httpx

from app.core import db as _db
from app.domains.payments.service.ledger_rows import occurrence_date
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed

ZONE = "America/Los_Angeles"


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    group = await world.lesson(teacher, title="Open doubles", kind="private", capacity=1, priceCents=9000, methods=["venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player("Maya Chen")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(maya)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session["id"]])
    return teacher, maya, made.json()["booking"]["id"]


async def _avatar(user_id: str, name: str) -> None:
    await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [user_id, f"/uploads/{name}.png"])


async def test_stranger_gets_no_rows(api: httpx.AsyncClient) -> None:
    _teacher, maya, _bid = await _world(api)
    await _avatar(maya["userId"], "maya")
    other = await world.coach("Sam Lee")
    stranger = await world.player("Zed Stone")
    for who in (other, stranger):
        body = await money.read(api, who)
        assert body["pending"] == []
        assert body["completed"] == []


async def test_coach_photo_fails_closed(api: httpx.AsyncClient) -> None:
    teacher, maya, _bid = await _world(api)
    await _avatar(teacher["userId"], "alex")

    async def photo() -> str | None:
        return (await money.read(api, maya))["pending"][0]["photoUrl"]

    assert await photo() == "/uploads/alex.png"
    await _db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [teacher["userId"]])
    assert await photo() is None
    await _db.db.query("UPDATE users SET deleted_at = NULL WHERE id = $1", [teacher["userId"]])
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [teacher["userId"]])
    assert await photo() is None
    await _db.db.query("UPDATE users SET adult_confirmed_at = now() WHERE id = $1", [teacher["userId"]])
    assert await photo() == "/uploads/alex.png"
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], teacher["userId"]])
    assert await photo() is None
    await _db.db.query("DELETE FROM user_blocks")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    assert await photo() is None


async def test_parent_client_sees_own_photo(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    dave = await world.player("Dave Kim")
    await api.post("/v1/bookings", headers=keyed(await on_the_phone(dave)), json={"sessionId": (await money.lesson(teacher))["session"]})
    kid = await world.junior(dave, "Noah Kim", world.now_utc().year - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    group = await world.lesson(teacher, title="Junior group", kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="juniors")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(dave)), json={"sessionId": session["id"], "playerIds": [kid["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session["id"]])
    await _avatar(dave["userId"], "dave")
    await _db.db.query("UPDATE players SET avatar_url = '/api/photos/noah' WHERE id = $1", [kid["id"]])
    rows = [r for r in (await money.read(api, teacher))["pending"] if r["person"] == "Dave"]
    assert len(rows) > 0
    for row in rows:
        assert row["photoUrl"] == "/uploads/dave.png"
    assert "/api/photos/noah" not in str(rows)


def test_occurrence_weekday_ignores_viewer_zone() -> None:
    dated = {"startsAt": None, "timezone": None, "firstDay": "2026-12-21"}
    assert occurrence_date(dated, datetime(2026, 1, 1), ZONE) == "Mon, Dec 21"
    assert occurrence_date(dated, datetime(2026, 1, 1), "Pacific/Kiritimati") == "Mon, Dec 21"
    assert occurrence_date({"startsAt": datetime(2026, 12, 5, 4), "timezone": ZONE, "firstDay": None}, datetime(1970, 1, 1), "UTC") == "Fri, Dec 4"
    assert occurrence_date({"startsAt": datetime(2026, 12, 5, 18), "timezone": ZONE, "firstDay": None}, datetime(1970, 1, 1), "UTC") == "Sat, Dec 5"


def test_true_payment_date_in_viewer_zone() -> None:
    none = {"startsAt": None, "timezone": None, "firstDay": None}
    paid = datetime(2026, 12, 5, 3, 30)
    assert occurrence_date(none, paid, ZONE) == "Fri, Dec 4"
    assert occurrence_date(none, paid, "UTC") == "Sat, Dec 5"
    assert occurrence_date(none, paid, "Asia/Tokyo") == "Sat, Dec 5"


async def test_pending_rows_carry_photo_or_initials(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    group = await world.lesson(teacher, title="Fremont Open", kind="group", capacity=8, priceCents=3000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    names = ["Maya Chen", "Ken Ito", "Sam Lee", "Sarah Park", "Dave Kim"]
    people = [await world.player(name) for name in names]
    for index, person in enumerate(people):
        [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        made = await api.post(
            "/v1/bookings", headers=keyed(await on_the_phone(person)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "cash"}
        )
        assert made.status_code == 201, made.text[:300]
        await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [person["userId"], f"/api/photos/pho_{index:032d}"])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session["id"]])
    await _avatar(teacher["userId"], "alex")
    rows = (await money.read(api, teacher))["pending"]
    assert sorted(r["person"] for r in rows) == ["Dave", "Ken", "Maya", "Sam", "Sarah"]
    for row in rows:
        assert row["what"] == "Fremont Open"
        assert len(row["photoUrl"]) > len("/api/photos/")
    assert len({r["photoUrl"] for r in rows}) == 5
