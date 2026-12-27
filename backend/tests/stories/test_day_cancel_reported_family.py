from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _setup(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, str]:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
    event = await world.camp(
        teacher,
        locationName="Central Park Courts",
        title="Winter Junior Camp",
        audience="all",
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        methods=["venmo"],
        options=[{"label": "Whole camp", "priceCents": 20000}],
    )
    return teacher, await on_the_phone(teacher), event["event"]["id"], event["options"][0]["id"]


async def _dave_order(api: httpx.AsyncClient, event_id: str, option_id: str) -> tuple[dict[str, str], str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    dave = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 201, made.text[:300]
    [order_row] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [made.json()["registrations"][0]["id"]])
    sent = await api.post(f"/v1/orders/{order_row['order_id']}/mark-sent", headers=keyed(dave), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    return dave, leo["id"]


async def test_camp_day_question_reports_once_per_family(api: httpx.AsyncClient) -> None:
    _, coach, event_id, option_id = await _setup(api)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await _dave_order(api, event_id, option_id)
    seen = await api.get(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["question"]["reportedPayments"] == [{"name": "Dave", "amountCents": 20000}]


async def test_day_question_sums_lesson_and_camp_per_family(api: httpx.AsyncClient) -> None:
    teacher, coach, event_id, option_id = await _setup(api)
    dave, leo_id = await _dave_order(api, event_id, option_id)
    lesson_day = (date.today() + timedelta(days=5)).isoformat()
    lesson = await world.lesson(
        teacher, kind="group", capacity=6, priceCents=4000, methods=["venmo"], audience="juniors", startDate=lesson_day, startTime="18:00"
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=keyed(dave), json={"sessionId": session["id"], "playerIds": [leo_id], "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    sent = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/mark-sent", headers=keyed(dave), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    seen = await api.get(f"/v1/coach/days/{lesson_day}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["question"]["reportedPayments"] == [{"name": "Dave", "amountCents": 24000}]
