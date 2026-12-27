from uuid import uuid4

import httpx

from app.core import db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events as host_events_svc
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_event_quote_without_players_is_400(api: httpx.AsyncClient) -> None:
    actor = await world.coach()
    assert actor["providerId"] is not None
    made = await host_events_svc.create_event(
        db.db,
        actor["providerId"],
        actor,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Summer Camp",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["cash"],
                "options": [{"label": "Open", "priceCents": 1000, "capacity": 8}],
            }
        ),
    )
    await host_events_svc.publish_event(db.db, actor, made["event"]["id"])
    missing = await api.post("/v1/quotes", json={"eventId": made["event"]["id"]})
    assert refusal(missing) == (400, "bad_request", "players_required")


async def test_claim_answer_for_unknown_check_is_404(api: httpx.AsyncClient) -> None:
    coach = _new(await on_the_phone(await world.coach()))
    assert (await api.post("/v1/coach/money/checks/chk_nope/answer", headers=coach, json={"got": True})).status_code == 404
