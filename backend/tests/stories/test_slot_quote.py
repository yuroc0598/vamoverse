import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal


def clock_iso(day: str, at: str, zone: str) -> str:
    return clock.iso(time_.zoned_to_utc(day, at, zone))


async def _coach_with_slot(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, takes_cash = true, timezone = 'America/Los_Angeles' WHERE id = $1",
        [coach["providerId"]],
    )
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-quote-1"}, json={"name": "Court 1"})
    assert saved.status_code == 201, saved.text[:200]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    zone = read["timezone"]
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-quote-1"},
        json={
            "date": day,
            "startsAt": clock_iso(day, "09:00", zone),
            "endsAt": clock_iso(day, "12:00", zone),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
        },
    )
    assert added.status_code == 201, added.text[:200]
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]]))[0]["slug"]
    court_id = (await db.db.query("SELECT id FROM courts WHERE provider_id = $1", [coach["providerId"]]))[0]["id"]
    player = await world.player("Quote Fan")
    return {"slug": slug, "day": day, "phone": await on_the_phone(player), "coach_phone": phone, "court_id": court_id}


async def test_quote_methods_totals_suggested_credits_bookable(api: httpx.AsyncClient) -> None:
    made = await _coach_with_slot(api)
    found = await api.get(f"/v1/coaches/{made['slug']}/open-times", headers=made["phone"], params={"from": made["day"], "days": 1})
    assert found.status_code == 200
    slots = [s for d in found.json()["days"] if d["date"] == made["day"] for s in d["slots"]]
    assert slots
    quoted = await api.post("/v1/open-times/quote", headers=made["phone"], json={"slotToken": slots[0]["slotToken"]})
    assert quoted.status_code == 200
    body = quoted.json()
    assert body["priceCents"] == 9000
    assert slots[0]["courtId"] is None
    coach_open = await api.get(f"/v1/coaches/{made['slug']}/open-times", headers=made["coach_phone"], params={"from": made["day"], "days": 1})
    own_slots = [s for d in coach_open.json()["days"] if d["date"] == made["day"] for s in d["slots"]]
    assert own_slots and own_slots[0]["courtId"] == made["court_id"]
    assert body["payOptions"] == [{"method": "cash", "priceCents": 9000, "processingFeeCents": 0, "totalCents": 9000, "cardTiming": None}]
    assert (body["suggestedMethod"], body["credits"], body["bookable"]) == ("cash", 0, True)
    anon = await api.post("/v1/open-times/quote", json={"slotToken": slots[0]["slotToken"]})
    assert (anon.status_code, anon.json()["suggestedMethod"], anon.json()["credits"], anon.json()["bookable"]) == (200, None, 0, True)
    broken = await api.post("/v1/open-times/quote", headers=made["phone"], json={"slotToken": "broken.token.bad-signature-here"})
    assert refusal(broken)[0:2] == (409, "conflict")
