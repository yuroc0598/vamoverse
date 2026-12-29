import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_package_payment_is_no_receipt_but_real_lesson_is(api: httpx.AsyncClient) -> None:
    teacher = await money.coach(api, card=True)
    saved = await api.post(
        "/v1/coach/packages",
        headers=keyed(await on_the_phone(teacher)),
        json={"name": "Group pack", "credits": 4, "priceCents": 8000, "kinds": ["group"]},
    )
    assert saved.status_code == 201, saved.text[:200]
    pack_id = saved.json()["id"]
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all")
    credit_group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all", acceptsCredits=True)
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    credit_session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [credit_group["offering"]["id"]]))[0]
    pat = await world.player("Pat Lee")
    phone = await on_the_phone(pat)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers={**keyed(phone), "Idempotency-Key": "pack-rcpt-1"}, json={"method": "card"})
    assert bought.status_code == 201, bought.text[:200]
    mine = (await api.get("/v1/payments", headers=keyed(phone))).json()
    assert mine["receipts"] == [] and mine["payments"] == []
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": bought.json()["checkoutUrl"].split("id=")[1]})
    mine = (await api.get("/v1/payments", headers=keyed(phone))).json()
    assert mine["receipts"] == []
    assert [(p["purpose"], p["status"]) for p in mine["payments"]] == [("package", "succeeded")]
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [pat["userId"]])
    prepaid = await api.post("/v1/bookings", headers=keyed(phone), json={"sessionId": credit_session["id"], "playerIds": [player["id"]], "useCredit": True})
    assert prepaid.status_code == 201, prepaid.text[:300]
    assert (await api.get("/v1/payments", headers=keyed(phone))).json()["receipts"] == []
    lesson = await api.post("/v1/bookings", headers=keyed(phone), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "card"})
    assert lesson.status_code == 201, lesson.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": lesson.json()["checkoutUrl"].split("id=")[1]})
    mine = (await api.get("/v1/payments", headers=keyed(phone))).json()
    assert len(mine["receipts"]) == 1
    [receipt] = mine["receipts"]
    assert (receipt["title"], receipt["providerName"], receipt["link"]) == ("Clinic · Pat", "Alex Rivera", f"/b/{lesson.json()['booking']['id']}")
    assert sorted(p["purpose"] for p in mine["payments"]) == ["booking", "package"]
    stranger = await world.player("Dave Kim")
    other = (await api.get("/v1/payments", headers=keyed(await on_the_phone(stranger)))).json()
    assert other["receipts"] == [] and other["payments"] == []
