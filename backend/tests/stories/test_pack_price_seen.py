from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages
from tests import world
from tests.api.people import on_the_phone, refusal


async def _pack(price: int = 50000) -> tuple[dict[str, str], str, dict]:
    coach = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_pack', venmo_handle = 'coachvenmo' WHERE id = $1",
        [coach["providerId"]],
    )
    buyer = await world.player("Pat Parent")
    pack = await packages.add_package(
        db.db,
        coach["providerId"],
        NewPackage.model_validate({"name": "10 lessons", "credits": 10, "priceCents": price, "kinds": ["private"], "durationMinutes": 60}),
    )
    return await on_the_phone(buyer), pack["id"], buyer


async def _buy(api: httpx.AsyncClient, mine: dict[str, str], pack_id: str, body: dict, key: str | None = None) -> httpx.Response:
    return await api.post(f"/v1/packages/{pack_id}/purchases", headers={**mine, "Idempotency-Key": key or uuid4().hex}, json=body)


async def _bought() -> int:
    [row] = await db.db.query("SELECT count(*) AS n FROM package_purchases")
    return row["n"]


@pytest.mark.parametrize("method", ["card", "venmo", "cash"])
@pytest.mark.parametrize("price", [60000, 40000])
async def test_a_changed_price_stops_the_purchase(api: httpx.AsyncClient, database: db.Db, method: str, price: int) -> None:
    mine, pack_id, _ = await _pack()
    await db.db.query("UPDATE packages SET price_cents = $2 WHERE id = $1", [pack_id, price])
    refused = await _buy(api, mine, pack_id, {"method": method, "seenCents": 50000})
    assert refusal(refused) == (409, "conflict", "amount_changed")
    error = refused.json()["error"]
    assert error["details"]["amountCents"] == price
    assert error["message"] == f"10 lessons now costs ${price // 100}, not $500. Nothing was bought."
    assert await _bought() == 0
    again = await _buy(api, mine, pack_id, {"method": method, "seenCents": price})
    assert again.status_code == 201, again.text[:300]
    assert await _bought() == 1


async def test_the_same_price_or_none_buys_as_before(api: httpx.AsyncClient, database: db.Db) -> None:
    mine, pack_id, _ = await _pack()
    shown = await _buy(api, mine, pack_id, {"method": "venmo", "seenCents": 50000})
    assert shown.status_code == 201 and shown.json()["message"] == "Thanks. Alex is told you sent $500."
    older = await _buy(api, mine, pack_id, {"method": "cash"})
    assert older.status_code == 201, older.text[:300]


async def test_a_repeated_purchase_answers_the_first_one_after_a_new_price(api: httpx.AsyncClient, database: db.Db) -> None:
    mine, pack_id, _ = await _pack()
    first = await _buy(api, mine, pack_id, {"method": "venmo", "seenCents": 50000}, key="buy-seen-0001")
    await db.db.query("UPDATE packages SET price_cents = 60000 WHERE id = $1", [pack_id])
    second = await _buy(api, mine, pack_id, {"method": "venmo", "seenCents": 50000}, key="buy-seen-0001")
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["purchase"] == second.json()["purchase"]
    assert await _bought() == 1
