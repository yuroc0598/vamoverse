from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), noah["id"], leo["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def test_unreported_whole_bill_asks_received_without_ways(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(8), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash", "zelle"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    ledger = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    assert len(ledger["pending"]) == 1
    [row] = ledger["pending"]
    [got_it] = [a for a in row["actions"] if a["key"] == "gotIt"]
    assert got_it.get("methods") is None
    assert got_it["confirm"].startswith("Received $300 from Dave for Winter Junior Camp (Noah and Leo), ")
    assert got_it["confirm"].endswith("?")
    assert " by " not in got_it["confirm"]
