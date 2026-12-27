from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _teacher() -> tuple[dict, dict[str, str]]:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, player_id: str, method: str) -> str:
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session_id, "playerIds": [player_id], "method": method})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def _session(teacher: dict, day: str, time: str, **wish) -> str:
    lesson = await world.lesson(teacher, startDate=day, startTime=time, **wish)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return session["id"]


async def _preview(api: httpx.AsyncClient, coach: dict[str, str], day: str) -> dict:
    seen = await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def test_mixed_day_counts_maya_once(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    day = (date.today() + timedelta(days=5)).isoformat()
    maya = await world.player("Maya Chen")
    [maya_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    sam = await world.player("Sam Rivera")
    [sam_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [sam["userId"]])
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2014)
    leo = await world.junior(dave, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    mine, sam_mine, dave_mine = await on_the_phone(maya), await on_the_phone(sam), await on_the_phone(dave)
    private = await _session(teacher, day, "09:00", kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all")
    klass = await _session(teacher, day, "11:00", kind="group", capacity=6, priceCents=2500, methods=["cash"], audience="adults")
    juniors = await _session(teacher, day, "16:00", kind="group", capacity=6, priceCents=7500, methods=["venmo"], audience="juniors")
    maya_private = await _book(api, mine, private, maya_player["id"], "cash")
    maya_class = await _book(api, mine, klass, maya_player["id"], "cash")
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_maya_private', $1, $2, 'booking', 'req_maya_private_1')",
        [maya["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_maya_class', $1, $2, 'booking', 'req_maya_class_1')",
        [maya["userId"], teacher["providerId"]],
    )
    await db.db.query("UPDATE bookings SET order_id = 'ord_maya_private' WHERE id = $1", [maya_private])
    await db.db.query("UPDATE bookings SET order_id = 'ord_maya_class' WHERE id = $1", [maya_class])
    await _book(api, sam_mine, klass, sam_player["id"], "cash")
    noah_bid = await _book(api, dave_mine, juniors, noah["id"], "venmo")
    leo_bid = await _book(api, dave_mine, juniors, leo["id"], "venmo")
    for bid in (noah_bid, leo_bid):
        sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(dave_mine), json={"method": "venmo"})
        assert sent.is_success, sent.text[:300]
    preview = await _preview(api, coach, day)
    assert preview["told"] == 3, preview["told"]
    assert preview["question"]["told"] == {"count": 3, "unit": "family", "names": ["Dave", "Maya", "Sam"]}
    [maya_row] = [f for f in preview["question"]["families"] if f["name"] == "Maya"]
    assert sorted(line["amountCents"] for line in maya_row["lines"] if line["way"] == "open") == [2500, 9000]
    assert "You’ll refund 1 family who paid by Venmo yourself." in preview["text"]


async def test_adults_only_day_stays_per_player(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    day = (date.today() + timedelta(days=6)).isoformat()
    maya = await world.player("Maya Chen")
    [maya_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    sam = await world.player("Sam Rivera")
    [sam_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [sam["userId"]])
    mine, sam_mine = await on_the_phone(maya), await on_the_phone(sam)
    private = await _session(teacher, day, "09:00", kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="adults")
    klass = await _session(teacher, day, "11:00", kind="group", capacity=6, priceCents=2500, methods=["cash"], audience="adults")
    maya_private = await _book(api, mine, private, maya_player["id"], "cash")
    maya_class = await _book(api, mine, klass, maya_player["id"], "cash")
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_maya_private', $1, $2, 'booking', 'req_maya_private_1')",
        [maya["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_maya_class', $1, $2, 'booking', 'req_maya_class_1')",
        [maya["userId"], teacher["providerId"]],
    )
    await db.db.query("UPDATE bookings SET order_id = 'ord_maya_private' WHERE id = $1", [maya_private])
    await db.db.query("UPDATE bookings SET order_id = 'ord_maya_class' WHERE id = $1", [maya_class])
    await _book(api, sam_mine, klass, sam_player["id"], "cash")
    preview = await _preview(api, coach, day)
    assert preview["told"] == 2, preview["told"]
    assert preview["question"]["told"]["unit"] == "player"
    assert sorted(f["name"] for f in preview["question"]["families"]) == ["Maya Chen", "Sam Rivera"]
