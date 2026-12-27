from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _keyed(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def test_roster_rows_carry_only_live_day_labels(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=11)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=_keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=_keyed(coach))).is_success
    option_id = created.json()["options"][0]["id"]
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=_keyed(mine),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 201, made.text[:300]
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3, days
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert len(rows[0]["dayLabels"]) == 3, rows[0].get("dayLabels")
    preview = (await api.get(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel-preview", headers=coach)).json()
    gone = await api.post(
        f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel",
        headers=_keyed(coach),
        json={"reasonKey": "weather", "version": preview["question"]["version"]},
    )
    assert gone.status_code == 200, gone.text[:300]
    [noah_reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, noah["id"]])
    off = await api.post(f"/v1/registrations/{noah_reg['id']}/days/{days[1]['id']}/cancel", headers=_keyed(mine))
    assert off.status_code == 200, off.text[:300]
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    by_name = {r["playerName"]: r["dayLabels"] for r in rows}
    assert len(by_name["Noah Kim"]) == 1, by_name
    assert len(by_name["Leo Kim"]) == 2, by_name
    assert by_name["Noah Kim"][0] == by_name["Leo Kim"][1], by_name
