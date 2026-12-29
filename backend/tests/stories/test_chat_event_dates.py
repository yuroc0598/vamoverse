from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_event_row_carries_scheduled_dates_for_entitled_only(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    member = await world.player("Player One")
    outsider = await world.player("Outsider Oz")
    made = await world.camp(coach, audience="adults")
    await world.registered(member, made)
    member_phone = await on_the_phone(member)
    listed = await api.get("/v1/threads", headers=member_phone)
    assert listed.status_code == 200, listed.text[:200]
    rows = listed.json()["items"]
    first = next(t for t in rows if t["kind"] == "event")
    assert first["eventDates"] == {"startDate": made["event"]["startDate"], "endDate": made["event"]["endDate"]}
    assert first["subtitle"]
    coach_listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert next(t for t in coach_listed.json()["items"] if t["id"] == first["id"])["eventDates"] == first["eventDates"]
    out_listed = await api.get("/v1/threads", headers=await on_the_phone(outsider))
    assert all(t["id"] != first["id"] for t in out_listed.json()["items"])
    assert all("eventDates" not in t for t in rows if t["kind"] != "event")
