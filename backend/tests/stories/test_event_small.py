import re

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _coach(api: httpx.AsyncClient, payouts: bool = False) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    if payouts:
        await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
        await db.db.query(
            "UPDATE providers SET stripe_account_id = 'acct_small1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [coach["providerId"]]
        )
    return {"coach": coach, "phone": await on_the_phone(coach)}


async def test_event_price_from_min_option(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=made["phone"], json={"venmoHandle": "alex-rivera-tennis"})
    camp = await world.camp(
        made["coach"],
        kind="camp",
        title="Price Camp",
        audience="juniors",
        methods=["venmo"],
        capacity=20,
        schedule={"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All 3 days", "priceCents": 24000}, {"label": "Single day", "priceCents": 8500}],
    )
    detail = await api.get(f"/v1/host/events/{camp['event']['id']}", headers=made["phone"])
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["priceFromCents"] == 8500


async def test_day_plan_round_trip(api: httpx.AsyncClient) -> None:
    made = await _coach(api, payouts=True)
    camp = await world.camp(
        made["coach"],
        title="Winter Junior Camp",
        kind="camp",
        audience="juniors",
        methods=["card", "venmo"],
        capacity=10,
        ageMin=8,
        ageMax=14,
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "All three days", "priceCents": 24000}],
    )
    detail = (await api.get(f"/v1/host/events/{camp['event']['id']}", headers=made["phone"])).json()
    assert len(detail["days"]) > 0
    assert {k: detail["days"][0][k] for k in ("plan", "planSkills", "planNote")} == {"plan": None, "planSkills": [], "planNote": None}
    posted = await api.post(
        f"/v1/host/events/{camp['event']['id']}/days/{detail['days'][0]['id']}/plan/post",
        headers=made["phone"],
        json={"skills": ["volley", "strategy"], "note": "Serves and point play."},
    )
    assert posted.status_code == 200, posted.text[:200]
    assert posted.json()["plan"] == "volley, strategy. Serves and point play."
    again = (await api.get(f"/v1/host/events/{camp['event']['id']}", headers=made["phone"])).json()
    assert {k: again["days"][0][k] for k in ("plan", "planSkills", "planNote")} == {
        "plan": "volley, strategy. Serves and point play.",
        "planSkills": ["volley", "strategy"],
        "planNote": "Serves and point play.",
    }


async def test_public_schedule_courts_and_username(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-public-01"}, json={"name": "Fremont Tennis Center"})
    assert saved.status_code == 201, saved.text[:200]
    assert saved.json()["name"] == "Fremont Tennis Center"
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    page = await api.get(f"/v1/coaches/{row['slug']}/schedule")
    assert page.status_code == 200, page.text[:200]
    body = page.json()
    assert body["courts"] == [{"id": saved.json()["id"], "name": "Fremont Tennis Center"}]
    assert re.fullmatch(r"[a-z0-9._]{3,20}", body["provider"]["username"])
