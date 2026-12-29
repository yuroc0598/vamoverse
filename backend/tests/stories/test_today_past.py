import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.test_read_fragments import _hours, _read, iso

LA = "America/Los_Angeles"
MINIMUM = 60


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, hitting_minutes = 45, timezone = $2, rate_private_cents = 9000 WHERE id = $1", [coach["providerId"], LA]
    )
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-todaypast-1"}, json={"name": "Central Park Courts"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": phone}


async def test_today_first_fragment_rounds_up_to_half_hour(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    await _hours(api, phone, [{"weekday": w, "startTime": "00:00", "endTime": "23:59"} for w in range(7)])
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-today-1"}, json={"name": "Court 1"})
    assert saved.status_code == 201
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [made["coach"]["providerId"]]))[0]["slug"]
    today = world.now_la().date().isoformat()
    t0 = clock.ms(world.now_utc())
    body = await _read(api, phone, today, today)
    t1 = clock.ms(world.now_utc())
    frags = body["days"][0]["occurrences"][0]["fragments"] if body["days"][0]["occurrences"] else []
    cands: set[str] = set()
    for t in (t0, t1):
        hour, minute = (int(x) for x in time_.zoned_parts(clock.from_ms(t), LA)["time"].split(":"))
        earliest = hour * 60 + minute + 1
        first = -(-earliest // 30) * 30
        if first + MINIMUM <= 23 * 60 + 59:
            cands.add(f"{first // 60:02d}:{first % 60:02d}")
    if not cands:
        assert frags == []
    else:
        assert frags and frags[0]["startTime"] in cands
        assert all(int(f["startTime"][3:]) % 30 == 0 for f in frags)
    found = await api.get(f"/v1/coaches/{slug}/open-times", headers=phone, params={"from": today, "days": 1})
    assert found.status_code == 200
    slots = [s for d in found.json()["days"] if d["date"] == today for s in d["slots"]]
    if not frags:
        assert slots == []
    else:
        now_min = hour * 60 + minute
        (fh, fm) = (int(x) for x in frags[0]["startTime"].split(":"))
        (eh, em) = (int(x) for x in frags[0]["endTime"].split(":"))
        start = max(-(-(now_min + 1) // 60) * 60, fh * 60 + fm)
        if start + 60 <= eh * 60 + em:
            assert slots and all(s["startsAt"][14:16] == "00" for s in slots)
            assert min(s["startsAt"] for s in slots) >= frags[0]["startsAt"]
        else:
            assert slots == []


async def test_past_occurrence_refused_distinctly(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(3)
    past_day = world.in_days(-10)
    before = await _read(api, phone, day)
    created = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-past-1"},
        json={
            "date": day,
            "recurrence": "weekly",
            "court": {"mode": "default"},
            "revision": before["revision"],
            "startsAt": iso(day, "18:00", LA),
            "endsAt": iso(day, "19:00", LA),
        },
    )
    assert created.status_code == 201
    rule = (await db.db.query("SELECT id FROM provider_hours WHERE provider_id = $1", [coach_id]))[0]
    removed = await api.post(
        f"/v1/coach/availability/r:{rule['id']}@{past_day}/remove",
        headers={**phone, "Idempotency-Key": "rm-past-1"},
        json={
            "scope": "once",
            "visible": {"startsAt": iso(day, "18:00", LA), "endsAt": iso(day, "19:00", LA)},
            "revision": created.json()["revision"],
            "range": {"from": past_day, "to": past_day},
        },
    )
    assert refusal(removed) == (409, "conflict", "target_past")


async def test_remove_once_succeeds_over_booked_lesson(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day, world.in_days(10))
    created = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-booked-1"},
        json={
            "date": day,
            "recurrence": "weekly",
            "court": {"mode": "default"},
            "revision": before["revision"],
            "range": {"from": day, "to": world.in_days(10)},
            "startsAt": iso(day, "18:00", LA),
            "endsAt": iso(day, "20:00", LA),
        },
    )
    assert created.status_code == 201
    lesson = await world.lesson(made["coach"], title="Evening group", kind="group", capacity=8, startDate=day, methods=["cash"], priceCents=5000)
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [session["id"], iso(day, "18:00", LA), iso(day, "19:00", LA)])
    player = await world.player("Lane Player")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [player["userId"]])
    await world.booked(player, session["id"])
    fresh = await _read(api, phone, day, world.in_days(10))
    occ = fresh["days"][0]["occurrences"][0]
    removed = await api.post(
        f"/v1/coach/availability/{occ['key']}/remove",
        headers={**phone, "Idempotency-Key": "rm-booked-1"},
        json={
            "scope": "once",
            "visible": {"startsAt": occ["fragments"][0]["startsAt"], "endsAt": occ["fragments"][0]["endsAt"]},
            "revision": fresh["revision"],
            "range": {"from": day, "to": world.in_days(10)},
        },
    )
    assert removed.json()["unchanged"] is False


async def test_past_days_carry_no_occurrences(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    past_day = world.in_days(-10)
    before = await _read(api, phone, day)
    created = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-past-2"},
        json={
            "date": day,
            "recurrence": "weekly",
            "court": {"mode": "default"},
            "revision": before["revision"],
            "startsAt": iso(day, "18:00", LA),
            "endsAt": iso(day, "19:00", LA),
        },
    )
    assert created.status_code == 201
    body = await _read(api, phone, past_day, past_day)
    assert (body["days"][0]["past"], body["days"][0]["occurrences"]) == (True, [])


def _pin_at(day: str, wall: str):
    return time_.zoned_to_utc(day, wall, LA)


async def test_snap_cuts_and_hides_short_tail(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    await db.db.query("UPDATE providers SET gap_minutes = 0 WHERE id = $1", [made["coach"]["providerId"]])
    day = world.in_days(3)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "15:00", "endTime": "20:00"}])
    for wall, want in [("15:09", [["15:30", "20:00"]]), ("18:50", [["19:00", "20:00"]]), ("19:05", [])]:
        clock.pin(_pin_at(day, wall))
        try:
            body = await _read(api, phone, day, day)
        finally:
            clock.pin(None)
        frags = next(d for d in body["days"] if d["date"] == day)["occurrences"][0]["fragments"]
        assert [(f["startTime"], f["endTime"]) for f in frags] == [(s, e) for s, e in want]
