from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _camp, _coach, _family


async def _coach_with_ways(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr', zelle_contact = 'alex@x.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _ipaid(api: httpx.AsyncClient, parent: dict, card_id: str) -> dict | None:
    todo = await api.get("/v1/todo", headers=await on_the_phone(parent))
    assert todo.status_code == 200, todo.text[:200]
    [card] = [c for c in todo.json()["cards"] if c["id"] == card_id]
    found = [a for a in card["actions"] if a["key"] == "iPaid"]
    return found[0] if found else None


async def test_cash_lesson_ipaid_offers_venmo_zelle(api: httpx.AsyncClient) -> None:
    teacher = await _coach_with_ways(api)
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Ways", priceCents=9000, methods=["venmo", "zelle", "cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[noah["id"]], method="cash")
    ipaid = await _ipaid(api, parent, f"pay:{made['booking']['id']}")
    assert ipaid is not None
    assert ipaid["methods"] == ["venmo", "zelle"] and ipaid["defaultMethod"] is None


async def test_cash_camp_ipaid_offers_venmo_zelle(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle", "cash"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    todo = await api.get("/v1/todo", headers=keyed(parent_headers))
    assert todo.status_code == 200, todo.text[:200]
    [card] = [c for c in todo.json()["cards"] if c["kind"] == "pay"]
    [ipaid] = [a for a in card["actions"] if a["key"] == "iPaid"]
    assert ipaid["methods"] == ["venmo", "zelle"] and ipaid["defaultMethod"] is None


async def test_cash_only_coach_has_no_ipaid(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Cash only", priceCents=9000, methods=["cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[noah["id"]], method="cash")
    ipaid = await _ipaid(api, parent, f"pay:{made['booking']['id']}")
    assert ipaid is None


async def test_each_ipaid_way_is_accepted_by_mark_sent(api: httpx.AsyncClient) -> None:
    teacher = await _coach_with_ways(api)
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Ways", priceCents=9000, methods=["venmo", "zelle", "cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    bids = [(await world.booked(parent, srow["id"], playerIds=[noah["id"]], method="cash"))["booking"]["id"] for _ in ("venmo", "zelle")]
    ipaid = await _ipaid(api, parent, f"pay:{bids[0]}")
    assert ipaid is not None
    for bid, way in zip(bids, ipaid["methods"], strict=True):
        sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex}, json={"method": way})
        assert sent.status_code == 200, sent.text[:300]
