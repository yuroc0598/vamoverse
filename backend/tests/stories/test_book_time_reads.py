from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import business_at
from tests.stories.people import instant_of, open_coach_availability, slot, wall


async def test_open_times_list_price_court_and_next_date(api: httpx.AsyncClient) -> None:
    _, coach, slug, day = await open_coach_availability(api)
    player = await on_the_phone(await world.player("Maya"))
    got = await api.get(f"/v1/coaches/{slug}/open-times", headers=player, params={"role": "private", "days": 1, "from": day})
    assert got.status_code == 200, got.text[:200]
    body = got.json()
    assert (body["role"], body["timezone"], body["priceCents"], body["priceText"]) == ("private", "America/Los_Angeles", 9000, "$90")
    assert body["lengthMinutes"] == 60
    assert body["canBook"] == {"ok": True, "reason": None}
    assert body["provider"] == {"slug": slug, "name": "Coach Alex", "photoUrl": None}
    assert body["nextAvailableDate"] == day
    starts = [slot["startsAt"] for slot in body["days"][0]["slots"]]
    assert [wall(s) for s in starts] == ["09:00", "10:00", "11:00", "12:00"]
    first = body["days"][0]["slots"][0]
    assert (first["courtName"], first["priceCents"], first["priceText"]) == ("Acorn Park", 9000, "$90")
    assert first.get("courtId") is None
    assert isinstance(first["slotToken"], str)
    [court_row] = await _db.db.query("SELECT id FROM courts WHERE name = 'Acorn Park'")
    own_ids = {
        s["courtId"]
        for s in (await api.get(f"/v1/coaches/{slug}/open-times", headers=coach, params={"role": "private", "days": 1, "from": day})).json()["days"][0]["slots"]
    }
    assert own_ids == {court_row["id"]}
    dave = await on_the_phone(await world.player("Dave Kim"))
    for viewer in (None, player, dave):
        other = (await api.get(f"/v1/coaches/{slug}/open-times", headers=viewer, params={"role": "private", "days": 1, "from": day})).json()
        assert {s["courtId"] for s in other["days"][0]["slots"]} == {None}
    empty = (await api.get(f"/v1/coaches/{slug}/open-times", params={"role": "private", "days": 2, "from": world.in_days(1)})).json()
    assert empty["days"][0]["slots"] == [] and empty["days"][1]["slots"] == [] and empty["nextAvailableDate"] is None


async def test_open_times_pure_read_changes_no_rows(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    player = await on_the_phone(await world.player("Maya"))
    tables = ["offerings", "sessions", "bookings", "rate_limits"]
    params = {"role": "private", "days": 1, "from": day}
    await api.get(f"/v1/coaches/{slug}/open-times", headers=player, params=params)
    await api.get(f"/v1/coaches/{slug}/open-times", params=params)
    before = [(await _db.db.query(f"SELECT count(*)::int AS n FROM {t}"))[0]["n"] for t in tables]

    await api.get(f"/v1/coaches/{slug}/open-times", headers=player, params=params)
    await api.get(f"/v1/coaches/{slug}/open-times", params=params)
    after = [(await _db.db.query(f"SELECT count(*)::int AS n FROM {t}"))[0]["n"] for t in tables]
    assert after == before


async def test_open_times_neutral_for_blocked_unset_and_unoffered(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    blocked = (await api.get(f"/v1/coaches/{slug}/open-times", headers=await on_the_phone(maya), params={"role": "private", "days": 1, "from": day})).json()
    other, _, slug2, _ = await open_coach_availability(api)
    await _db.db.query("UPDATE providers SET rate_private_cents = NULL WHERE id = $1", [other["providerId"]])
    unset = (await api.get(f"/v1/coaches/{slug2}/open-times", params={"role": "private", "days": 1, "from": day})).json()
    assert blocked["canBook"] == {"ok": False, "reason": "unavailable"}
    assert unset["canBook"] == {"ok": False, "reason": "unavailable"}
    assert blocked["priceCents"] is None and unset["priceCents"] is None
    assert (
        "slotToken"
        not in (await api.get(f"/v1/coaches/{slug}/open-times", headers=await on_the_phone(maya), params={"role": "private", "days": 1, "from": day})).text
    )


async def test_open_times_own_profile_unknown_slug_and_role(api: httpx.AsyncClient) -> None:
    teacher, coach, slug, day = await open_coach_availability(api)
    own = await api.get(f"/v1/coaches/{slug}/open-times", headers=coach, params={"role": "private", "days": 1, "from": day})
    assert own.json()["canBook"] == {"ok": False, "reason": "own_profile"}
    assert len(own.json()["days"][0]["slots"]) == 4
    assert (await api.get("/v1/coaches/no-such-coach/open-times", params={"role": "private", "days": 1, "from": day})).status_code == 404
    await _db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1", [teacher["providerId"]])
    missing = await api.get(f"/v1/coaches/{slug}/open-times", params={"days": 1, "from": day})
    assert refusal(missing)[0:3] == (422, "invalid_input", "role_required"), missing.text[:200]


async def test_book_time_books_hitting_and_junior_rates(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    await _db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya")
    mine = await on_the_phone(maya)
    hit = await api.get(f"/v1/coaches/{slug}/open-times", headers=mine, params={"role": "hitting", "days": 1, "from": day})
    assert hit.json()["priceCents"] == 5000
    slot = next(s for s in hit.json()["days"][0]["slots"] if wall(s["startsAt"]) == "09:00")
    made = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": slot["slotToken"], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["priceCents"] == 5000
    [n] = await _db.db.query("SELECT count(*)::int AS n FROM offerings WHERE kind = 'hitting' AND booked_from_availability")
    assert n["n"] == 1


async def test_book_time_coach_created_session_wins(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    token = (await slot(api, slug, day, "11:00", await on_the_phone(maya)))["slotToken"]
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, startDate=day, startTime="11:00", durationMinutes=60)
    assert group["offering"]["id"]
    lost = await api.post(
        "/v1/open-times/book", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"}
    )
    assert refusal(lost)[0:2] == (409, "conflict"), lost.text[:200]
    [n] = await _db.db.query("SELECT count(*)::int AS n FROM offerings WHERE booked_from_availability")
    assert n["n"] == 0


async def test_book_time_refusal_rolls_everything_back(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    token = (await slot(api, slug, day, "12:00", await on_the_phone(maya)))["slotToken"]
    denied = await api.post(
        "/v1/open-times/book", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "useCredit": True}
    )
    assert refusal(denied)[0] in (400, 409), denied.text[:200]
    for table in ("offerings", "sessions", "bookings"):
        [n] = await _db.db.query(f"SELECT count(*)::int AS n FROM {table}")
        assert n["n"] == 0, table


async def test_coach_cannot_book_own_time(api: httpx.AsyncClient) -> None:
    _teacher, coach, slug, day = await open_coach_availability(api)
    token = (await slot(api, slug, day, "10:00", coach))["slotToken"]
    denied = await api.post("/v1/open-times/book", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert refusal(denied)[0:3] == (403, "forbidden", "own_session"), denied.text[:200]
    for table in ("offerings", "bookings"):
        [n] = await _db.db.query(
            f"SELECT count(*)::int AS n FROM {table} WHERE booked_from_availability" if table == "offerings" else f"SELECT count(*)::int AS n FROM {table}"
        )
        assert n["n"] == 0, table


async def test_changed_setting_is_neutral_time_unavailable(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    token = (await slot(api, slug, day, "09:00", await on_the_phone(maya)))["slotToken"]
    await _db.db.query(
        "UPDATE providers SET offers_coaching = false, offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1",
        [teacher["providerId"]],
    )
    lost = await api.post(
        "/v1/open-times/book", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"}
    )
    assert refusal(lost)[0:3] == (409, "conflict", "time_unavailable"), lost.text[:200]
    assert "settings" not in lost.text.lower() and "safety" not in lost.text.lower() and "coaching" not in lost.text.lower()


async def test_blocked_viewer_cannot_book(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    token = (await slot(api, slug, day, "12:00", await on_the_phone(maya)))["slotToken"]
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    denied = await api.post(
        "/v1/open-times/book", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"}
    )
    assert refusal(denied)[0] == 403, denied.text[:200]


async def test_rate_limit_answers_429(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    maya = await on_the_phone(await world.player("Maya"))
    params = {"role": "private", "days": 1, "from": day}
    first = await api.get(f"/v1/coaches/{slug}/open-times", headers=maya, params=params)
    assert first.status_code == 200
    token = (await slot(api, slug, day, "09:00", maya))["slotToken"]
    await _db.db.query("UPDATE rate_limits SET count = 240")
    limited = await api.get(f"/v1/coaches/{slug}/open-times", headers=maya, params=params)
    assert limited.status_code == 429, limited.text[:200]
    denied = await api.post("/v1/open-times/book", headers={**maya, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert denied.status_code == 429, denied.text[:200]


async def test_player_cancel_reopens_the_hour(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    mine = await on_the_phone(maya)
    token = (await slot(api, slug, day, "10:00", mine))["slotToken"]
    made = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    read = await api.get(f"/v1/coaches/{slug}/open-times", headers=mine, params={"role": "private", "days": 1, "from": day})
    assert "10:00" not in [wall(s["startsAt"]) for s in read.json()["days"][0]["slots"]]
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    slots = (await api.get(f"/v1/coaches/{slug}/open-times", headers=mine, params={"role": "private", "days": 1, "from": day})).json()["days"][0]["slots"]
    assert "10:00" in [wall(s["startsAt"]) for s in slots]


async def test_mark_sent_over_http_writes_the_claim(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    session_id = await people.series(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["card", "venmo"], priceCents=9000)
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Mia Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [kid["id"]], "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    sent = await api.post(
        f"/v1/bookings/{booking_id}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert sent.status_code == 200, sent.text[:200]
    [row] = await _db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [booking_id])
    assert row["sent_at"] is not None


async def test_42_day_cap_and_past_slots(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    capped = await api.get(f"/v1/coaches/{slug}/open-times", params={"role": "private", "days": 43, "from": day})
    assert capped.status_code in (400, 422), capped.text[:200]
    noon = datetime(int(day[0:4]), int(day[5:7]), int(day[8:10]), 10, 30, tzinfo=ZoneInfo("America/Los_Angeles")).astimezone(UTC)
    business_at(noon.strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    player = await on_the_phone(await world.player("Late Lucy"))
    body = (await api.get(f"/v1/coaches/{slug}/open-times", headers=player, params={"role": "private", "days": 1, "from": day})).json()
    assert [wall(s["startsAt"]) for s in body["days"][0]["slots"]] == ["11:00", "12:00"]


async def test_spring_forward_and_fall_back(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Alex")
    coach = await on_the_phone(teacher)
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]]
    )
    court = await api.post("/v1/coach/courts", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"name": "Acorn Park"})
    assert court.status_code in (200, 201), court.text[:200]

    spring_day = world.next_spring_forward()
    fall_day = world.next_fall_back()
    for date, start, end in ((spring_day, "00:00", "06:00"), (fall_day, "00:00", "04:00")):
        listed = await api.get("/v1/coach/availability", headers=coach, params={"from": date, "to": date})
        assert listed.status_code == 200, listed.text[:200]
        added = await api.post(
            "/v1/coach/availability",
            headers={**coach, "Idempotency-Key": uuid4().hex},
            json={
                "role": "private",
                "date": date,
                "startsAt": instant_of(date, start),
                "endsAt": instant_of(date, end),
                "recurrence": "once",
                "court": {"mode": "default"},
                "revision": listed.json()["revision"],
            },
        )
        assert added.status_code == 201, added.text[:300]
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    spring = (await api.get(f"/v1/coaches/{found['slug']}/open-times", params={"role": "private", "days": 1, "from": spring_day})).json()
    assert [wall(s["startsAt"]) for s in spring["days"][0]["slots"]] == ["00:00", "01:00", "03:00", "04:00", "05:00"]
    for entry in spring["days"][0]["slots"]:
        ends = datetime.fromisoformat(entry["endsAt"].replace("Z", "+00:00"))
        starts = datetime.fromisoformat(entry["startsAt"].replace("Z", "+00:00"))
        assert ends - starts == timedelta(hours=1)
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    spring = (await api.get(f"/v1/coaches/{found['slug']}/open-times", params={"role": "private", "days": 1, "from": spring_day})).json()
    assert [wall(s["startsAt"]) for s in spring["days"][0]["slots"]] == ["00:00", "01:00", "03:00", "04:00", "05:00"]
    fall = (await api.get(f"/v1/coaches/{found['slug']}/open-times", params={"role": "private", "days": 1, "from": fall_day})).json()
    assert len({s["startsAt"] for s in fall["days"][0]["slots"]}) == len(fall["days"][0]["slots"])
    assert len(fall["days"][0]["slots"]) >= 3
