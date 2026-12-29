import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _pack(api: httpx.AsyncClient, teacher: dict) -> str:
    saved = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "10 group sessions", "credits": 10, "priceCents": 50000, "kinds": ["group"]},
    )
    assert saved.status_code == 201, saved.text[:200]
    return saved.json()["id"]


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher, _coach = await people.coach()
    await people.pay_methods(api, _coach, cash=False)
    pack_id = await _pack(api, teacher)
    buyer = await world.player("Maya Buyer")
    return teacher, buyer, pack_id


async def test_venmo_buy_tells_the_coach_once(api: httpx.AsyncClient) -> None:
    teacher, buyer, pack_id = await _world(api)
    bought = await api.post(
        f"/v1/packages/{pack_id}/purchases", headers={**keyed(await on_the_phone(buyer)), "Idempotency-Key": "pack-req-notice-1"}, json={"method": "venmo"}
    )
    assert bought.status_code == 201, bought.text[:200]
    notes = await _db.db.query("SELECT kind, title FROM notifications WHERE user_id = $1 AND kind = 'package.sold' ORDER BY created_at", [teacher["userId"]])
    assert [(n["kind"], n["title"]) for n in notes] == [("package.sold", "Pack sold: 10 group sessions")]
    assert bought.json()["purchase"]["id"] is not None


async def test_second_tap_makes_no_second_purchase(api: httpx.AsyncClient) -> None:
    teacher, buyer, pack_id = await _world(api)
    headers = {**keyed(await on_the_phone(buyer)), "Idempotency-Key": "pack-req-dup-1234"}
    first = await api.post(f"/v1/packages/{pack_id}/purchases", headers=headers, json={"method": "venmo"})
    assert first.status_code == 201, first.text[:200]
    second = await api.post(f"/v1/packages/{pack_id}/purchases", headers=headers, json={"method": "venmo"})
    assert second.json()["purchase"]["id"] == first.json()["purchase"]["id"]
    [count] = await _db.db.query("SELECT count(*)::int AS n FROM package_purchases WHERE owner_user_id = $1", [buyer["userId"]])
    assert count["n"] == 1
    [notes] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'package.sold'", [teacher["userId"]])
    assert notes["n"] == 1


async def test_mine_lists_pending_and_clears_after_got_it(api: httpx.AsyncClient) -> None:
    teacher, buyer, pack_id = await _world(api)
    bought = await api.post(
        f"/v1/packages/{pack_id}/purchases", headers={**keyed(await on_the_phone(buyer)), "Idempotency-Key": "pack-req-mine-1"}, json={"method": "venmo"}
    )
    assert bought.status_code == 201, bought.text[:200]
    mine = await api.get("/v1/package-purchases", headers=keyed(await on_the_phone(buyer)))
    [row] = [r for r in mine.json()["items"] if r["id"] == bought.json()["purchase"]["id"]]
    assert (row["name"], row["status"], row["payMethod"], row["providerName"], row["priceCents"]) == (
        "10 group sessions",
        "pending",
        "venmo",
        "Alex Rivera",
        50000,
    )
    paid = await api.post(f"/v1/coach/package-purchases/{bought.json()['purchase']['id']}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert paid.status_code == 200, paid.text[:200]
    mine = await api.get("/v1/package-purchases", headers=keyed(await on_the_phone(buyer)))
    assert [r for r in mine.json()["items"] if r["id"] == bought.json()["purchase"]["id"]] == []
