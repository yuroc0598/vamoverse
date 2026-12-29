from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people
from tests.stories.conftest import keyed


async def _family(api: httpx.AsyncClient, name: str, kids: tuple[str, str]) -> tuple[dict, list[str]]:
    parent = await world.player(name)
    juniors = await people.kids(parent, kids)
    return parent, [j["id"] for j in juniors]


async def _book_two(api: httpx.AsyncClient, parent: dict, session_id: str, kid_ids: list[str]) -> dict:
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": kid_ids},
        timeout=120.0,
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def test_lapsed_order_releases_without_charge(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await money.coach(api, card=True)
    made = await world.lesson(
        teacher,
        title="Duo",
        capacity=2,
        audience="juniors",
        priceCents=3000,
        methods=["card"],
        cardTiming="at_booking",
        startDate=world.in_days(2),
        startTime="18:00",
    )
    [sid] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    first_parent, first_kids = await _family(api, "Dave Kim", ("Noah Kim", "Leo Kim"))
    first = await _book_two(api, first_parent, sid["id"], first_kids)
    assert first["checkoutUrl"]
    assert [b["status"] for b in first["bookings"]] == ["held", "held"]
    released = await api.post(
        f"/v1/bookings/{first['bookings'][0]['id']}/release-checkout",
        headers={**keyed(await on_the_phone(first_parent)), "Idempotency-Key": uuid4().hex},
        json={},
        timeout=120.0,
    )
    assert released.status_code in (200, 201, 204), released.text[:300]
    second_parent, second_kids = await _family(api, "Sam Okafor", ("Ava Patel", "Mia Wong"))
    second = await _book_two(api, second_parent, sid["id"], second_kids)
    await people.pay_checkout(api, second["checkoutUrl"])
    await people.pay_checkout(api, first["checkoutUrl"])
    states = await database.query("SELECT status, payment_status FROM bookings WHERE id = ANY($1::text[])", [[b["id"] for b in first["bookings"]]])
    assert [(s["status"], s["payment_status"]) for s in states] == [("expired", "due"), ("expired", "due")]
    pays = await database.query("SELECT status, refunded_cents AS c FROM payments WHERE order_id = $1", [first["order"]["id"]])
    assert [(p["status"], p["c"]) for p in pays] == [("canceled", 0), ("canceled", 0)]
    notes = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.refunded'", [first_parent["userId"]])
    assert notes == []
