from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


async def _open_times(api: httpx.AsyncClient) -> tuple[str, str]:
    teacher = await world.coach("Otto New")
    await db.db.query(
        "UPDATE providers SET safety_status = 'none', venmo_handle = 'otto-coach', private_minutes = 60, rate_private_cents = 8000 WHERE id = $1",
        [teacher["providerId"]],
    )
    phone = await on_the_phone(teacher)
    await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={
            "date": day,
            "startsAt": clock.iso(time_.zoned_to_utc(day, "09:00", read["timezone"])),
            "endsAt": clock.iso(time_.zoned_to_utc(day, "12:00", read["timezone"])),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
        },
    )
    assert added.status_code == 201, added.text[:200]
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher["providerId"], row["slug"]


async def _book(api: httpx.AsyncClient, who: dict[str, str], slug: str, player_id: str | None = None) -> httpx.Response:
    found = (await api.get(f"/v1/coaches/{slug}/open-times", headers=who)).json()
    slot = next(slot for day in found["days"] for slot in day["slots"])
    body = {"slotToken": slot["slotToken"], "method": "venmo"} | ({"playerId": player_id} if player_id else {})
    return await api.post("/v1/open-times/book", headers={**who, "Idempotency-Key": uuid4().hex}, json=body)


async def test_a_new_coach_without_the_safety_check_says_why_a_child_cannot_book(api: httpx.AsyncClient, database: db.Db) -> None:
    provider_id, slug = await _open_times(api)
    parent = await world.player("Dave Kim")
    noah = (await world.junior(parent, "Noah Kim", 2015))["id"]
    mine = await on_the_phone(parent)
    refused = await _book(api, mine, slug, noah)
    error = refused.json()["error"]
    assert (refused.status_code, error["message"], error["details"]["reason"]) == (403, "Otto can’t teach players under 18 yet.", "safety_required")
    assert (await db.db.query("SELECT count(*)::int AS n FROM bookings"))[0]["n"] == 0
    assert (await _book(api, mine, slug)).status_code == 201
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider_id])
    assert (await _book(api, mine, slug, noah)).status_code == 201


@pytest.mark.parametrize("why", ["paused", "court"])
async def test_other_early_refusals_stay_behind_the_general_sentence(api: httpx.AsyncClient, database: db.Db, why: str) -> None:
    provider_id, slug = await _open_times(api)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider_id])
    mine = await on_the_phone(await world.player("Maya Chen"))
    found = (await api.get(f"/v1/coaches/{slug}/open-times", headers=mine)).json()
    slot = next(slot for day in found["days"] for slot in day["slots"])
    if why == "court":
        await db.db.query("UPDATE courts SET active = false WHERE provider_id = $1", [provider_id])
    else:
        await db.db.query("UPDATE providers SET private_minutes = 90 WHERE id = $1", [provider_id])
    refused = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": slot["slotToken"], "method": "venmo"})
    error = refused.json()["error"]
    assert (refused.status_code, error["message"], error["details"]["reason"]) == (409, "That time was just taken. Pick another time.", "time_unavailable")
