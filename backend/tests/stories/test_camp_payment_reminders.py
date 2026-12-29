from datetime import datetime
from datetime import timedelta as _delta
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.domains.events.service import reminders as reminders_svc
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import camper, card_coach


async def test_owed_signups_remind_then_auto_remind(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    start = world.in_days(1)
    end = world.in_days(5)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Owed Camp",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole week", "priceCents": 40000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"][0]["id"]

    maya_headers, maya_player = await camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": option_id, "playerId": maya_player, "photoConsent": True, "method": "cash"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registration"]["id"]

    money = (await api.get("/v1/coach/money/summary", headers=coach_headers)).json()
    assert [e["registrationId"] for e in money["owedEvents"]] == [reg_id]
    assert money["owedEvents"][0]["amountCents"] == 40000 and money["owedEvents"][0]["canRemind"] is True
    assert money["owedCents"] == 40000

    first = await api.post("/v1/coach/money/reminders", headers=keyed(coach_headers), json={"registrationId": reg_id})
    assert first.is_success, first.text[:200]
    again = await api.post("/v1/coach/money/reminders", headers=keyed(coach_headers), json={"registrationId": reg_id})
    assert (again.status_code, again.json()["error"]["details"]["reason"]) == (409, "already_reminded")

    await database.query(
        "UPDATE event_days SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days', date = date - 7 WHERE event_id = $1",
        [event_id],
    )
    await database.query("UPDATE payment_reminders SET sent_at = now() - interval '5 days'")
    [last] = await database.query("SELECT max(ends_at) AS e FROM event_days WHERE event_id = $1", [event_id])

    la_day = last["e"].astimezone(ZoneInfo("America/Los_Angeles")).date() + _delta(days=1)
    slot = datetime(la_day.year, la_day.month, la_day.day, 9, 0, tzinfo=ZoneInfo("America/Los_Angeles"))
    assert await reminders_svc.enqueue_registration_reminders(database, slot + _delta(seconds=60)) == 1
    auto = await database.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'payment.reminder'")
    assert auto[0]["n"] == 2
