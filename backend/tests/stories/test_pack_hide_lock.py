import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _card_pack(api: httpx.AsyncClient) -> tuple[dict, str, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach),
        json={"name": "Five group", "credits": 5, "priceCents": 18000, "durationMinutes": 60, "kinds": ["group"]},
    )
    assert pack.status_code == 201, pack.text[:200]
    return teacher, pack.json()["id"], coach


async def test_hidden_pack_refuses_a_new_buy(api: httpx.AsyncClient) -> None:
    _, package_id, coach = await _card_pack(api)
    hidden = await api.patch(f"/v1/coach/packages/{package_id}", headers=coach, json={"active": False})
    assert hidden.status_code == 200, hidden.text[:200]
    person = await on_the_phone(await world.player("Sam Buyer"))
    denied = await api.post(f"/v1/packages/{package_id}/purchases", headers=person, json={"method": "cash"})
    assert refusal(denied)[0:2] == (404, "not_found"), denied.text[:200]


async def test_checkout_open_before_the_hide_takes_no_money(api: httpx.AsyncClient) -> None:
    _, package_id, coach = await _card_pack(api)
    person = await on_the_phone(await world.player("Sam Buyer"))
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=person, json={"method": "card"})
    assert bought.status_code == 201, bought.text[:200]
    payment = re.search(r"id=(pay_[0-9a-f]+)", bought.json()["checkoutUrl"]).group(1)
    hidden = await api.patch(f"/v1/coach/packages/{package_id}", headers=coach, json={"active": False})
    assert hidden.status_code == 200, hidden.text[:200]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [paid] = await _db.db.query("SELECT status, quote_outcome->>'ok' AS ok FROM payments WHERE id = $1", [payment])
    assert (paid["status"], paid["ok"]) == ("canceled", "false")
    purchases = await _db.db.query("SELECT status FROM package_purchases WHERE package_id = $1", [package_id])
    assert "active" not in [p["status"] for p in purchases]
    credits = await api.get("/v1/credits", headers=person)
    assert credits.json()["items"] == []
