from zoneinfo import ZoneInfo

import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal


def iso(day: str, at: str, zone: str) -> str:
    return clock.iso(time_.zoned_to_utc(day, at, zone))


async def _coach(
    api: httpx.AsyncClient, zone: str = "America/Los_Angeles", private_minutes: int | None = 60, hitting_minutes: int | None = 45, gap: int = 0
) -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET private_minutes = $2, hitting_minutes = $3, gap_minutes = $4, timezone = $5 WHERE id = $1",
        [coach["providerId"], private_minutes, hitting_minutes, gap, zone],
    )
    phone = await on_the_phone(coach)
    return {"coach": coach, "phone": phone}


async def _hours(api: httpx.AsyncClient, phone: dict, hours: list) -> None:
    saved = await api.put("/v1/coach/hours", headers=phone, json={"hours": hours})
    assert saved.status_code == 200, saved.text[:200]


async def _read(api: httpx.AsyncClient, phone: dict, day: str, to: str | None = None, **params) -> dict:
    read = await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": to or day, **params})
    assert read.status_code == 200, read.text[:200]
    return read.json()


async def test_fragments_cut_by_booking_gap_and_minimum(api: httpx.AsyncClient) -> None:
    made = await _coach(api, gap=15)
    phone = made["phone"]
    day = world.in_days(2)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "08:00", "endTime": "13:00"}])
    await world.lesson(
        made["coach"], kind="private", capacity=1, title="Private", methods=["cash"], priceCents=9000, startDate=day, startTime="10:00", durationMinutes=60
    )
    body = await _read(api, phone, day)
    assert body["timezone"] == "America/Los_Angeles"
    assert (body["days"][0]["state"], body["days"][0]["past"]) == ("known", False)
    occ = body["days"][0]["occurrences"]
    assert len(occ) == 1 and occ[0]["collapsed"] is False
    assert (occ[0]["source"]["startTime"], occ[0]["source"]["endTime"]) == ("08:00", "13:00")
    assert [(f["startsAt"], f["endsAt"], f["startTime"], f["endTime"], f["clipped"]) for f in occ[0]["fragments"]] == [
        (iso(day, "08:00", "America/Los_Angeles"), iso(day, "09:45", "America/Los_Angeles"), "08:00", "09:45", True),
        (iso(day, "11:15", "America/Los_Angeles"), iso(day, "13:00", "America/Los_Angeles"), "11:15", "13:00", True),
    ]
    assert body["gapMinutes"] == 15
    assert (body["minimum"]["role"], body["minimum"]["minutes"]) == ("private", 60)
    assert body["capabilities"]["create"] == {"allowed": False, "blockedBy": ["courts_none_listed"]}
    assert body["capabilities"]["edit"]["allowed"] is False
    assert body["capabilities"]["remove"]["allowed"] is False


async def test_short_fragments_dropped_unclipped_kept(api: httpx.AsyncClient) -> None:
    made = await _coach(api, private_minutes=90)
    phone = made["phone"]
    day = world.in_days(3)
    await _hours(
        api,
        phone,
        [
            {"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "10:00"},
            {"weekday": world.api_weekday(day), "startTime": "13:00", "endTime": "15:00"},
        ],
    )
    occ = (await _read(api, phone, day))["days"][0]["occurrences"]
    assert [(o["source"]["startTime"], len(o["fragments"])) for o in occ] == [("09:00", 0), ("13:00", 1)]
    assert occ[1]["fragments"][0]["clipped"] is False


async def test_past_days_empty_today_clipped(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone="America/New_York", private_minutes=30)
    phone = made["phone"]
    await _hours(api, phone, [{"weekday": 1, "startTime": "09:00", "endTime": "17:00"}])
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-past-1"}, json={"name": "Acorn"})
    assert saved.status_code == 201
    body = await _read(api, phone, world.in_days(-3), world.in_days(-2))
    assert all(d["past"] is True and d["occurrences"] == [] for d in body["days"])
    today = world.now_utc().astimezone(ZoneInfo("America/New_York")).date().isoformat()
    now = world.now_utc()
    body = await _read(api, phone, today, today)
    for occ in body["days"][0]["occurrences"]:
        for frag in occ["fragments"]:
            assert frag["startsAt"] >= clock.iso(now)


async def test_missing_length_is_typed_prerequisite(api: httpx.AsyncClient) -> None:
    made = await _coach(api, private_minutes=None)
    phone = made["phone"]
    day = world.in_days(2)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00"}])
    body = await _read(api, phone, day)
    assert body["prerequisite"] == {"step": "offer", "reason": "length_missing", "role": "private"}
    assert (body["days"][0]["state"], body["days"][0]["unknownBecause"], body["days"][0]["occurrences"]) == ("unknown", "length_missing", [])
    assert body["minimum"]["minutes"] is None
    assert "length_missing" in body["capabilities"]["create"]["blockedBy"]


async def test_role_required_never_falls_back(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET offers_hitting = true, private_minutes = 60, hitting_minutes = 30, timezone = 'America/Los_Angeles' WHERE id = $1",
        [coach["providerId"]],
    )
    phone = await on_the_phone(coach)
    day = world.in_days(2)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "09:45"}])
    none = await _read(api, phone, day)
    assert none["prerequisite"] == {"step": "offer", "reason": "role_required", "role": None}
    assert none["days"][0]["occurrences"] == []
    coaching = await _read(api, phone, day, role="private")
    assert coaching["days"][0]["occurrences"][0]["fragments"] == []
    assert (coaching["minimum"]["role"], coaching["minimum"]["minutes"]) == ("private", 60)
    hitting = await _read(api, phone, day, role="hitting")
    assert len(hitting["days"][0]["occurrences"][0]["fragments"]) == 1
    assert (hitting["minimum"]["role"], hitting["minimum"]["minutes"]) == ("hitting", 30)
    await db.db.query("UPDATE providers SET hitting_minutes = NULL WHERE id = $1", [coach["providerId"]])
    missing = await _read(api, phone, day, role="hitting")
    assert missing["prerequisite"] == {"step": "offer", "reason": "length_missing", "role": "hitting"}


async def test_unoffered_role_and_bad_ranges_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    bad_role = await api.get("/v1/coach/availability", headers=phone, params={"from": world.in_days(0), "to": world.in_days(0), "role": "hitting"})
    assert refusal(bad_role)[2] == "role_not_offered"
    long = await api.get("/v1/coach/availability", headers=phone, params={"from": world.in_days(0), "to": world.in_days(60)})
    assert refusal(long)[2] == "range_invalid"
    inverted = await api.get("/v1/coach/availability", headers=phone, params={"from": world.in_days(3), "to": world.in_days(1)})
    assert refusal(inverted)[2] == "range_invalid"


async def test_courts_resolve_default_first_explicit_by_id(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(2)
    other = world.api_weekday(world.in_days(3))
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00"}])
    empty = await _read(api, phone, day)
    assert empty["courts"]["state"] == "confirmed_empty"
    assert empty["days"][0]["occurrences"][0]["court"] == {"intent": "default", "state": "none_listed", "id": None, "name": None}
    assert empty["days"][0]["occurrences"][0]["fragments"][0]["bookable"] is False
    assert "courts_none_listed" in empty["capabilities"]["create"]["blockedBy"]
    acorn = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-a1"}, json={"name": "Acorn Park"})).json()
    beta = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-b1"}, json={"name": "Beta Club"})).json()
    await _hours(
        api,
        phone,
        [
            {"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00"},
            {"weekday": other, "startTime": "09:00", "endTime": "12:00", "courtId": beta["id"]},
        ],
    )
    both = await _read(api, phone, day, world.in_days(3))
    assert [c["name"] for c in both["courts"]["list"]] == ["Acorn Park", "Beta Club"]
    assert both["days"][0]["occurrences"][0]["court"] == {"intent": "default", "state": "resolved", "id": acorn["id"], "name": "Acorn Park"}
    assert both["days"][1]["occurrences"][0]["court"] == {"intent": "explicit", "state": "resolved", "id": beta["id"], "name": "Beta Club"}
    assert both["days"][0]["occurrences"][0]["fragments"][0]["bookable"] is True
