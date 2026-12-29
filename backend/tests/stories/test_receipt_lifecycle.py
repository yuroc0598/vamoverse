import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _room(api: httpx.AsyncClient) -> tuple[dict, str, str, str]:
    teacher, coach_headers = await people.coach()
    await people.connect_card(api, teacher)
    patched = await api.patch("/v1/coach/pay-methods", headers=keyed(coach_headers), json={"venmoHandle": "alex-tennis"})
    assert patched.status_code == 200, patched.text[:200]
    saved = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "10 private lessons", "credits": 10, "priceCents": 80000, "validDays": 180, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert saved.status_code == 201, saved.text[:200]
    pack_id = saved.json()["id"]
    first = await world.lesson(
        teacher, title="Private lesson", kind="private", capacity=1, priceCents=9000, methods=["card", "venmo"], audience="adults", acceptsCredits=True
    )
    second = await world.lesson(
        teacher,
        title="Private lesson",
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["card", "venmo"],
        audience="adults",
        acceptsCredits=True,
        startTime="19:30",
    )
    [lesson] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [first["offering"]["id"]])
    [other] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [second["offering"]["id"]])
    return teacher, pack_id, lesson["id"], other["id"]


async def _mine(api: httpx.AsyncClient, viewer: dict) -> dict:
    got = await api.get("/v1/payments", headers=keyed(await on_the_phone(viewer)))
    assert got.status_code == 200, got.text[:200]
    return got.json()


async def test_package_lifecycle_never_fabricates_receipts(api: httpx.AsyncClient) -> None:
    _teacher, pack_id, lesson_id, other_id = await _room(api)
    pat = await world.player("Pat Lee")
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(await on_the_phone(pat)), json={"method": "card"})
    assert bought.status_code == 201, bought.text[:200]
    assert bought.json()["checkoutUrl"] is not None
    mine = await _mine(api, pat)
    assert mine["receipts"] == [] and mine["payments"] == []
    await people.pay_checkout(api, bought.json()["checkoutUrl"])
    mine = await _mine(api, pat)
    assert mine["receipts"] == []
    assert [(p["purpose"], p["status"]) for p in mine["payments"]] == [("package", "succeeded")]
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [pat["userId"]])
    prepaid = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(pat)), json={"sessionId": other_id, "playerIds": [player["id"]], "useCredit": True}
    )
    assert prepaid.status_code == 201, prepaid.text[:300]
    assert prepaid.json()["booking"]["paymentStatus"] == "credit"
    assert (await _mine(api, pat))["receipts"] == []
    lesson = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(pat)), json={"sessionId": lesson_id, "playerIds": [player["id"]], "method": "card"}
    )
    assert lesson.status_code == 201, lesson.text[:300]
    await people.pay_checkout(api, lesson.json()["checkoutUrl"])
    mine = await _mine(api, pat)
    assert len(mine["receipts"]) == 1
    [receipt] = mine["receipts"]
    assert receipt["title"] == "Private lesson · Pat" and receipt["how"] == "Card"
    assert receipt["link"] == f"/b/{lesson.json()['booking']['id']}"
    assert sorted(p["purpose"] for p in mine["payments"]) == ["booking", "package"]


async def test_targetless_card_payment_is_no_receipt(api: httpx.AsyncClient) -> None:
    _teacher, _pack, lesson_id, _other = await _room(api)
    pat = await world.player("Pat Target")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [pat["userId"]])
    lesson = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(pat)), json={"sessionId": lesson_id, "playerIds": [player["id"]], "method": "card"}
    )
    assert lesson.status_code == 201, lesson.text[:300]
    await people.pay_checkout(api, lesson.json()["checkoutUrl"])
    assert len((await _mine(api, pat))["receipts"]) == 1
    await _db.db.query("UPDATE payments SET booking_id = NULL WHERE booking_id = $1", [lesson.json()["booking"]["id"]])
    mine = await _mine(api, pat)
    assert mine["receipts"] == []
    assert len(mine["payments"]) == 1
