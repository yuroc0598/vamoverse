import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


def _year_ago(n: int) -> int:
    return int(world.today()[:4]) - n


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    patched = await api.patch("/v1/coach/pay-methods", headers=headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    return teacher, headers


async def _camp(api: httpx.AsyncClient, headers: dict, age_min: int, age_max: int) -> tuple[str, str]:
    made = await api.post(
        "/v1/host/events",
        headers=keyed(headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": age_min,
            "ageMax": age_max,
            "schedule": {"startDate": world.in_days(20), "endDate": world.in_days(22), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:200]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(headers), json={})
    assert published.status_code in (200, 201), published.text[:200]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    return event_id, option_id


async def _junior(parent: dict, name: str, birth: str) -> dict:
    made = await world.junior(parent, name, int(birth[:4]))
    await _db.db.query("UPDATE players SET birth_date = $2, tier = 'green_ball' WHERE id = $1", [made["id"], birth])
    return made


async def _page(api: httpx.AsyncClient, headers: dict, event_id: str) -> dict:
    seen = await api.get(f"/v1/events/{event_id}", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_camp_page_greys_out_a_kid_outside_the_age_range(api: httpx.AsyncClient) -> None:
    _, coach_headers = await _coach(api)
    event_id, _ = await _camp(api, coach_headers, 8, 14)
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    leo = await _junior(parent, "Leo Kim", f"{_year_ago(6)}-12-31")
    noah = await _junior(parent, "Noah Kim", f"{_year_ago(12)}-01-01")
    page = await _page(api, phone, event_id)
    assert [m["displayName"] for m in page["family"]] == ["Noah Kim", "Leo Kim"]
    young = next(m for m in page["family"] if m["id"] == leo["id"])
    assert young["state"] == "not_eligible"
    assert young["attend"] == "hidden"
    assert re.match(r"^Leo is \d\. This camp is for ages 8–14\.$", young["attendText"] or "")
    old = next(m for m in page["family"] if m["id"] == noah["id"])
    assert old["state"] == "pick"
    assert old["attend"] == "pick"


async def test_family_order_refuses_a_kid_outside_the_range_naming_them_once(api: httpx.AsyncClient) -> None:
    _, coach_headers = await _coach(api)
    event_id, option_id = await _camp(api, coach_headers, 10, 14)
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    leo = await _junior(parent, "Leo Kim", f"{_year_ago(7)}-12-31")
    noah = await _junior(parent, "Noah Kim", f"{_year_ago(12)}-01-01")
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={
            "optionId": option_id,
            "photoConsent": True,
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
        },
    )
    status, code, reason = refusal(signed)
    assert (status, code) == (403, "forbidden")
    assert reason == "too_young"
    assert signed.json()["error"]["details"]["playerId"] == leo["id"]
    assert "Leo is " in signed.json()["error"]["message"] and "10–14" in signed.json()["error"]["message"]
