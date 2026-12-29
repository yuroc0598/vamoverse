import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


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


async def test_activity_is_title_alone(api: httpx.AsyncClient) -> None:
    teacher, maya, _bid = await _world(api)
    [coach_row] = (await money.read(api, teacher))["pending"]
    assert (coach_row["side"], coach_row["person"], coach_row["what"]) == ("receive", "Maya", "Open doubles")
    assert "·" not in coach_row["what"]
    [mine] = (await money.read(api, maya))["pending"]
    assert (mine["side"], mine["person"], mine["what"]) == ("pay", "Alex", "Open doubles")


async def test_photos_follow_the_counterparty(api: httpx.AsyncClient) -> None:
    teacher, maya, _bid = await _world(api)
    [mine] = (await money.read(api, maya))["pending"]
    assert mine["photoUrl"] is None
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/alex.png' WHERE id = $1", [teacher["userId"]])
    [mine] = (await money.read(api, maya))["pending"]
    assert mine["photoUrl"] == "/uploads/alex.png"
    [payer] = await _db.db.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/maya.png' WHERE id = $1", [payer["id"]])
    [coach_row] = (await money.read(api, teacher))["pending"]
    assert coach_row["photoUrl"] == "/uploads/maya.png"


async def test_debits_use_the_true_minus(api: httpx.AsyncClient) -> None:
    _, maya, _bid = await _world(api)
    [mine] = (await money.read(api, maya))["pending"]
    assert mine["amountCents"] == -9000
    assert mine["amountText"].startswith("−")


async def test_one_occurrence_date_never_a_range(api: httpx.AsyncClient) -> None:
    _, maya, _bid = await _world(api)
    [mine] = (await money.read(api, maya))["pending"]
    assert "–" not in mine["whenText"] and "–" not in mine["dateText"]
    assert mine["whenText"] == mine["dateText"]


async def test_junior_booking_shows_parent_photo(api: httpx.AsyncClient) -> None:

    teacher = await money.coach()
    group = await world.lesson(teacher, title="Open doubles", kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="juniors")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", int(world.today()[:4]) - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(dave)), json={"sessionId": session["id"], "playerIds": [kid["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session["id"]])
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/dave.png' WHERE id = $1", [dave["userId"]])
    await _db.db.query("UPDATE players SET avatar_url = '/api/photos/junior7' WHERE id = $1", [kid["id"]])
    [row] = (await money.read(api, teacher))["pending"]
    assert (row["side"], row["person"], row["photoUrl"]) == ("receive", "Dave", "/uploads/dave.png")
    assert "junior7" not in str(row)


async def test_completed_keeps_names_and_photos(api: httpx.AsyncClient) -> None:
    teacher, maya, bid = await _world(api)
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/maya.png' WHERE display_name = 'Maya Chen'")
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/alex.png' WHERE id = $1", [teacher["userId"]])
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    [received] = [r for month in (await money.read(api, teacher))["completed"] for r in month["rows"] if r.get("ref") == bid]
    assert (received["side"], received["person"], received["what"], received["photoUrl"]) == ("receive", "Maya", "Open doubles", "/uploads/maya.png")
    [paid] = [r for month in (await money.read(api, maya))["completed"] for r in month["rows"] if r.get("ref") == bid]
    assert (paid["side"], paid["person"], paid["what"], paid["photoUrl"]) == ("pay", "Alex", "Open doubles", "/uploads/alex.png")


async def test_payer_photo_fails_closed(api: httpx.AsyncClient) -> None:
    teacher, _maya, _bid = await _world(api)
    [payer] = await _db.db.query("SELECT id FROM users WHERE display_name = 'Maya Chen'")
    await _db.db.query("UPDATE users SET avatar_url = '/uploads/maya.png' WHERE id = $1", [payer["id"]])

    async def photo() -> str | None:
        return (await money.read(api, teacher))["pending"][0]["photoUrl"]

    assert await photo() == "/uploads/maya.png"
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [payer["id"]])
    assert await photo() is None
    await _db.db.query("UPDATE users SET adult_confirmed_at = now() WHERE id = $1", [payer["id"]])
    assert await photo() == "/uploads/maya.png"
    await _db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [payer["id"]])
    assert await photo() is None
    await _db.db.query("UPDATE users SET deleted_at = NULL WHERE id = $1", [payer["id"]])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], payer["id"]])
    assert await photo() is None
    await _db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1", [teacher["userId"]])
    assert await photo() == "/uploads/maya.png"


async def test_card_refund_row_is_a_signed_debit(api: httpx.AsyncClient) -> None:
    teacher = await money.coach(api, card=True)
    group = await world.lesson(teacher, title="Open doubles", kind="private", capacity=1, priceCents=9000, methods=["card"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player("Maya Chen")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(maya)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": made.json()["checkoutUrl"].split("id=")[1]})
    bid = made.json()["booking"]["id"]
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(await on_the_phone(maya)), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    rows = [r for month in (await money.read(api, teacher))["completed"] for r in month["rows"]]
    refunds = [r for r in rows if r["amountCents"] < 0]
    assert len(refunds) == 1
    assert refunds[0]["amountText"].startswith("−")
