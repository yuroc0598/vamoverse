import httpx

from app.core import db
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone


async def test_manage_card_without_saved_card(api: httpx.AsyncClient) -> None:
    parent = await world.player("Manage Parent")
    mine = await on_the_phone(parent)
    made = await api.post("/v1/me/payment-methods/manage", headers=mine)
    assert made.status_code == 200, made.text[:200]
    body = made.json()
    assert body["saved"] is False
    assert "manage_card" in body["url"]
    assert "4242" not in body["url"] and "visa" not in body["url"]


async def test_manage_card_detach_clears_default(api: httpx.AsyncClient) -> None:
    parent = await world.player("Detach Parent")
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_detach', $1, 'dev', 'visa', '4242', true)",
        [parent["userId"]],
    )
    mine = await on_the_phone(parent)
    assert (await api.post("/v1/me/payment-methods/manage", headers=mine)).json()["saved"] is True
    assert await apply_processor_event(db.db, "evt_detach", {"type": "card.detached", "cardId": "pm_detach"}, "dev") == "processed"
    [row] = await db.db.query("SELECT is_default, brand, last4 FROM payment_methods WHERE id = 'pm_detach'")
    assert (row["is_default"], row["brand"], row["last4"]) == (False, "visa", "4242")
    assert (await api.get("/v1/payments", headers=mine)).json()["cardSaved"] is False
    assert (await api.post("/v1/me/payment-methods/manage", headers=mine)).json()["saved"] is False
    done = await api.post("/api/dev/simulate", json={"action": "manage_card", "id": "cus_detach"})
    assert done.status_code == 200, done.text[:200]
    assert "settings" in done.json()["data"]["redirect"]
