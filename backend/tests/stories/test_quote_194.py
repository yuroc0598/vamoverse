import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _leveled_class(mia_utr: int, leo_utr: int, method: str) -> tuple[str, dict[str, str], str, str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    mia = await world.junior(parent, "Mia Kim", 2016)
    leo = await world.junior(parent, "Leo Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'intermediate', utr_singles = $1 WHERE id = $2", [mia_utr, mia["id"]])
    await db.db.query("UPDATE players SET tier = 'intermediate', utr_singles = $1 WHERE id = $2", [leo_utr, leo["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=3500, methods=["cash"], audience="juniors", startTime="18:00")
    await db.db.query("UPDATE offerings SET level_system = 'utr', level_min = 3, level_max = 6 WHERE id = $1", [lesson["offering"]["id"]])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return row["id"], await on_the_phone(parent), mia["id"], leo["id"], method


async def test_194_quote_holds_approval_players_for_once_in(api: httpx.AsyncClient) -> None:
    session_id, mine, mia_id, leo_id, method = await _leveled_class(9, 9, "card")
    quote = await api.post("/v1/quotes", headers=mine, json={"sessionId": session_id, "playerIds": [mia_id, leo_id], "method": method})
    assert quote.status_code == 200, quote.text[:300]
    body = quote.json()
    assert [p["status"] for p in body["players"]] == ["needsOk", "needsOk"]
    assert [p["lessons"] for p in body["players"]] == [0, 0]
    assert (body["totalCents"], body["lines"], body["feeText"]) == (0, [], None)
    assert body["onceIn"] == {
        "playerIds": [mia_id, leo_id],
        "lines": [{"label": "Mia", "amountText": "$35"}, {"label": "Leo", "amountText": "$35"}],
        "totalCents": 7000,
        "totalText": "$70",
    }


async def test_194_quote_splits_bookable_and_approval_players(api: httpx.AsyncClient) -> None:
    session_id, mine, mia_id, leo_id, method = await _leveled_class(4, 9, "cash")
    quote = await api.post("/v1/quotes", headers=mine, json={"sessionId": session_id, "playerIds": [mia_id, leo_id], "method": method})
    assert quote.status_code == 200, quote.text[:300]
    body = quote.json()
    assert [p["status"] for p in body["players"]] == ["ok", "needsOk"]
    assert [p["lessons"] for p in body["players"]] == [1, 0]
    assert (body["totalCents"], body["totalText"]) == (3500, "$35")
    assert body["onceIn"] == {
        "playerIds": [leo_id],
        "lines": [{"label": "Leo", "amountText": "$35"}],
        "totalCents": 3500,
        "totalText": "$35",
    }


async def test_194_quote_has_no_once_in_without_approval_players(api: httpx.AsyncClient) -> None:
    session_id, mine, mia_id, leo_id, method = await _leveled_class(4, 4, "cash")
    quote = await api.post("/v1/quotes", headers=mine, json={"sessionId": session_id, "playerIds": [mia_id, leo_id], "method": method})
    assert quote.status_code == 200, quote.text[:300]
    body = quote.json()
    assert [p["status"] for p in body["players"]] == ["ok", "ok"]
    assert (body["totalCents"], body["totalText"], body["onceIn"]) == (7000, "$70", None)
