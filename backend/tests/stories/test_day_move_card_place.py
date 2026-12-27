from datetime import timedelta

import httpx

from app.core import clock, db
from app.core.ids import new_id
from tests import world
from tests.api.people import on_the_phone


async def test_day_move_card_shows_the_event_place(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    mine = await on_the_phone(parent)
    event = await world.camp(teacher, locationName="Fremont Tennis Center")
    await world.registered(parent, event)
    [day] = await db.db.query("SELECT id, starts_at, ends_at FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event["event"]["id"]])
    change_id = new_id("chg")
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by) VALUES ($1, 'class', 'coach', $2, $3, $4)",
        [change_id, teacher["userId"], teacher["providerId"], clock.business_now() + timedelta(days=2)],
    )
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ($1, $2, $3, '{time}', $4, $5, $4 + interval '1 hour', $5 + interval '1 hour')",
        [new_id("mdt"), change_id, day["id"], day["starts_at"], day["ends_at"]],
    )
    seen = await api.get(f"/v1/move-requests/{change_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:400]
    [date] = seen.json()["dates"]
    assert (date["old"]["place"], date["new"]["place"]) == ("Fremont Tennis Center", "Fremont Tennis Center")


async def test_day_move_card_prefers_the_event_court(api: httpx.AsyncClient) -> None:
    from tests.stories.conftest import keyed

    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(parent)
    court = await api.post("/v1/coach/courts", headers=keyed(coach), json={"name": "Center Court"})
    assert court.status_code in (200, 201), court.text[:300]
    event = await world.camp(teacher, locationName="Fremont Tennis Center", courtId=court.json()["id"])
    await world.registered(parent, event)
    [day] = await db.db.query("SELECT id, starts_at, ends_at FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event["event"]["id"]])
    change_id = new_id("chg")
    await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by) VALUES ($1, 'class', 'coach', $2, $3, $4)",
        [change_id, teacher["userId"], teacher["providerId"], clock.business_now() + timedelta(days=2)],
    )
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, day_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ($1, $2, $3, '{time}', $4, $5, $4 + interval '1 hour', $5 + interval '1 hour')",
        [new_id("mdt"), change_id, day["id"], day["starts_at"], day["ends_at"]],
    )
    seen = await api.get(f"/v1/move-requests/{change_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:400]
    [date] = seen.json()["dates"]
    assert (date["old"]["place"], date["new"]["place"]) == ("Center Court", "Center Court")
