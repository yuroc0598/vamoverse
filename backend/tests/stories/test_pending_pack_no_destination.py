from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _pending_destination(api: httpx.AsyncClient, viewer: dict, ref: str) -> object:
    ledger = await api.get("/v1/money/ledger", headers=await on_the_phone(viewer))
    assert ledger.status_code == 200, ledger.text[:300]
    rows = [r for r in ledger.json()["pending"] if r["ref"] == ref]
    assert len(rows) == 1, ledger.json()["pending"]
    return rows[0]["destination"]


async def test_pending_pack_cash_has_no_destination(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    pack = await api.post(
        "/v1/coach/packages", headers=_new(coach), json={"name": "Six group", "credits": 6, "priceCents": 24000, "durationMinutes": 60, "kinds": ["group"]}
    )
    assert pack.status_code == 201, pack.text[:300]
    buyer = await world.player("Maya Chen")
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=_new(await on_the_phone(buyer)), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    purchase_id = bought.json()["purchase"]["id"]
    assert await _pending_destination(api, buyer, purchase_id) is None
    assert await _pending_destination(api, teacher, purchase_id) is None


async def test_pending_camp_and_lesson_keep_destination(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    camp = await world.camp(
        teacher,
        methods=["cash"],
        audience="juniors",
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    made = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=_new(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": camp["options"][0]["id"]}], "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registrations"][0]["id"]
    camp_dest = await _pending_destination(api, dave, reg_id)
    assert isinstance(camp_dest, dict) and camp_dest["kind"] == "event"
    lesson = await world.lesson(teacher, priceCents=9000, methods=["cash"])
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=_new(await on_the_phone(dave)), json={"sessionId": srow["id"], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    lesson_dest = await _pending_destination(api, dave, booking_id)
    assert isinstance(lesson_dest, dict) and lesson_dest["kind"] == "lesson" and str(lesson_dest["path"]).startswith("/b/")
