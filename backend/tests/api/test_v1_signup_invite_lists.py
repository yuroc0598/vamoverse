from uuid import uuid4

import httpx

from app.core import db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events as host_events_svc
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _cash(option_id: str, player_id: str) -> dict[str, object]:
    return {"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "cash"}


async def test_open_camp_invite_lists_upcoming_until_it_ends(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    parent = await world.player("Pat Parent")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    first = await world.junior(parent, "Kid One", 2015)
    second = await world.junior(parent, "Tot Two", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    assert coach["providerId"] is not None
    detail = await host_events_svc.create_event(
        db.db,
        coach["providerId"],
        coach,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Invite Camp",
                "audience": "all",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["cash"],
                "options": [{"label": "All in", "priceCents": 500}],
            }
        ),
    )
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    coach_headers = await on_the_phone(coach)
    parent_headers = await on_the_phone(parent)
    placed = await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent_headers), json=_cash(option_id, first["id"]))
    assert placed.status_code == 201, placed.text[:300]
    signed_id = placed.json()["registration"]["id"]
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=_new(coach_headers), json={"playerId": second["id"]})
    assert invited.status_code == 201, invited.text[:300]
    registration_id = invited.json()["registrationId"]

    upcoming = (await api.get("/v1/registrations", headers=parent_headers, params={"scope": "upcoming"})).json()
    assert {row["id"] for row in upcoming["items"]} == {signed_id, registration_id}
    assert next(row for row in upcoming["items"] if row["id"] == registration_id)["status"] == "invited"
    assert (await api.get("/v1/registrations", headers=parent_headers, params={"scope": "past"})).json()["items"] == []

    await db.db.query(
        "UPDATE event_days SET date = date - 20, starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' WHERE event_id = $1",
        [event_id],
    )
    assert (await api.get("/v1/registrations", headers=parent_headers, params={"scope": "upcoming"})).json()["items"] == []
    ended = (await api.get("/v1/registrations", headers=parent_headers, params={"scope": "past"})).json()
    assert {row["id"] for row in ended["items"]} == {signed_id, registration_id}
    assert next(row for row in ended["items"] if row["id"] == registration_id)["status"] == "invited"
