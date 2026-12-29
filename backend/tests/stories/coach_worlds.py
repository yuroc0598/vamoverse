import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def coach_who_takes_cash(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def student_series(api: httpx.AsyncClient, teacher: dict, headers: dict, leo_id: str) -> tuple[str, int]:
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
            "visibility": "invite",
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    offering_id = created.json()["offering"]["id"]
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    ids = []
    for session in sessions:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo_id})
        assert invited.status_code == 201, invited.text[:300]
        ids.append(invited.json()["bookingId"])
    return offering_id, ids[0]


async def camp_with_two_groups(api: httpx.AsyncClient, teacher: dict, headers: dict, two_capacity: int | None = 1, audience: str = "adults") -> dict:
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Camp",
            "audience": audience,
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [
                {"label": "Whole camp", "priceCents": 30000},
                {"label": "Two days", "priceCents": 20000, "capacity": two_capacity, "dates": [start, world.in_days(11)]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    options = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"]

    async def join(name: str, option_id: str) -> tuple[dict, str]:
        person, _ = await help.player(name)
        [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=await on_the_phone(person),
            json={
                "optionId": option_id,
                "playerId": mine["id"],
                "entries": [{"playerId": mine["id"], "optionId": option_id}],
                "photoConsent": True,
                "method": "cash",
            },
        )
        assert signed.status_code == 201, signed.text[:300]
        return person, signed.json()["registrations"][0]["id"]

    return {"eventId": event_id, "whole": options[0]["id"], "two": options[1]["id"], "join": join}
