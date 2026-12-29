import datetime
from collections.abc import Iterator
from contextlib import contextmanager

import httpx

from app.core import clock, db
from tests import world
from tests.stories.test_read_fragments import _coach, _hours, _read, iso

NY = "America/New_York"


@contextmanager
def feb_2026() -> Iterator[None]:
    clock.pin(datetime.datetime(2026, 2, 1, 12, tzinfo=datetime.UTC))
    try:
        yield
    finally:
        clock.pin(None)


async def test_fragments_stay_inside_day_across_dst(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=30)
    phone = made["phone"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": w, "startTime": "00:00", "endTime": "23:59"} for w in range(7)])
        for start, end in [("2026-03-02", "2026-03-15"), ("2026-10-26", "2026-11-08")]:
            body = await _read(api, phone, start, end)
            assert len(body["days"]) == 14
            for day in body["days"]:
                assert len(day["occurrences"]) == 1
                for frag in day["occurrences"][0]["fragments"]:
                    assert day["startsAt"] <= frag["startsAt"] and frag["endsAt"] <= day["endsAt"]
                    assert frag["startsAt"].endswith("Z") and frag["endsAt"].endswith("Z")
        spring = await _read(api, phone, "2026-03-08", "2026-03-08")
        fall = await _read(api, phone, "2026-11-01", "2026-11-01")
        spring_hours = (
            datetime.datetime.fromisoformat(spring["days"][0]["endsAt"]) - datetime.datetime.fromisoformat(spring["days"][0]["startsAt"])
        ).total_seconds() // 3600
        fall_hours = (
            datetime.datetime.fromisoformat(fall["days"][0]["endsAt"]) - datetime.datetime.fromisoformat(fall["days"][0]["startsAt"])
        ).total_seconds() // 3600
        assert (spring_hours, fall_hours) == (23, 25)


async def test_spring_forward_span_in_real_minutes(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=30)
    phone = made["phone"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": 0, "startTime": "01:00", "endTime": "04:00"}])
        frag = (await _read(api, phone, "2026-03-08", "2026-03-08"))["days"][0]["occurrences"][0]["fragments"][0]
        assert (frag["startsAt"], frag["endsAt"], frag["startTime"], frag["endTime"], frag["startOffset"], frag["endOffset"]) == (
            "2026-03-08T06:00:00.000Z",
            "2026-03-08T08:00:00.000Z",
            "01:00",
            "04:00",
            None,
            None,
        )


async def test_fall_folds_carry_offsets_only_on_repeated_hour(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=30)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": 0, "startTime": "01:00", "endTime": "02:00"}])
        whole = (await _read(api, phone, "2026-11-01", "2026-11-01"))["days"][0]["occurrences"][0]
        assert (whole["source"]["startsAt"], whole["source"]["endsAt"]) == ("2026-11-01T05:00:00.000Z", "2026-11-01T07:00:00.000Z")
        assert (whole["fragments"][0]["startOffset"], whole["fragments"][0]["endOffset"]) == ("-04:00", None)
        await _hours(api, phone, [{"weekday": 0, "startTime": "00:30", "endTime": "03:00"}])
        await db.db.query(
            "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) "
            "VALUES ('blk_fold', $1, '2026-11-01T05:30:00Z', '2026-11-01T06:15:00Z', false, NULL)",
            [coach_id],
        )
        split = (await _read(api, phone, "2026-11-01", "2026-11-01"))["days"][0]
        assert [(f["startsAt"], f["endsAt"], f["startTime"], f["endTime"], f["startOffset"], f["endOffset"]) for f in split["occurrences"][0]["fragments"]] == [
            ("2026-11-01T04:30:00.000Z", "2026-11-01T05:30:00.000Z", "00:30", "01:30", None, "-04:00"),
            ("2026-11-01T06:15:00.000Z", "2026-11-01T08:00:00.000Z", "01:15", "03:00", "-05:00", None),
        ]
        assert [(b["startsAt"], b["endsAt"]) for b in split["busy"]] == [("2026-11-01T05:30:00.000Z", "2026-11-01T06:15:00.000Z")]


async def test_rule_inside_spring_gap_is_collapsed(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=15)
    phone = made["phone"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": 0, "startTime": "02:10", "endTime": "02:50"}])
        occ = (await _read(api, phone, "2026-03-08", "2026-03-08"))["days"][0]["occurrences"]
        assert len(occ) == 1
        assert occ[0]["collapsed"] is True
        assert occ[0]["source"]["startsAt"] == occ[0]["source"]["endsAt"]
        assert occ[0]["fragments"] == []


async def test_unrepresentable_weekly_time_off_fails_closed(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=30)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": 0, "startTime": "09:00", "endTime": "17:00"}])
        await db.db.query(
            "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) "
            "VALUES ('blk_spring', $1, '2026-03-01T06:00:00Z', '2026-03-01T09:00:00Z', true, NULL)",
            [coach_id],
        )
        body = await _read(api, phone, "2026-03-01", "2026-03-15")
        sundays = [d for d in body["days"] if d["weekday"] == 0]
        assert [(d["date"], d["state"], d["unknownBecause"]) for d in sundays] == [
            ("2026-03-01", "known", None),
            ("2026-03-08", "unknown", "time_off_clock_change"),
            ("2026-03-15", "known", None),
        ]
        assert (sundays[1]["occurrences"], sundays[1]["busy"], sundays[1]["writable"]) == ([], [], False)
        assert len(sundays[0]["busy"]) == 1
        assert [(b["startsAt"], b["endsAt"]) for b in sundays[2]["busy"]] == [("2026-03-15T05:00:00.000Z", "2026-03-15T08:00:00.000Z")]
        await db.db.query("DELETE FROM provider_time_off WHERE provider_id = $1", [coach_id])
        await db.db.query(
            "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) "
            "VALUES ('blk_fall', $1, '2026-10-25T04:00:00Z', '2026-10-25T07:00:00Z', true, NULL)",
            [coach_id],
        )
        fall = await _read(api, phone, "2026-10-25", "2026-11-08")
        fall_sundays = [d for d in fall["days"] if d["weekday"] == 0]
        assert [(d["date"], d["state"], d["unknownBecause"]) for d in fall_sundays] == [
            ("2026-10-25", "known", None),
            ("2026-11-01", "unknown", "time_off_clock_change"),
            ("2026-11-08", "known", None),
        ]


async def test_weekly_time_off_clear_of_change_stays_known(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=30)
    phone = made["phone"]
    with feb_2026():
        await _hours(api, phone, [{"weekday": 0, "startTime": "09:00", "endTime": "17:00"}])
        await db.db.query(
            "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) "
            "VALUES ('blk_noon', $1, '2026-03-01T17:00:00Z', '2026-03-01T18:00:00Z', true, NULL)",
            [made["coach"]["providerId"]],
        )
        body = await _read(api, phone, "2026-03-01", "2026-03-15")
        assert all(d["state"] == "known" for d in body["days"])
        assert [d["busy"][0]["startsAt"] for d in body["days"] if d["weekday"] == 0] == [
            "2026-03-01T17:00:00.000Z",
            "2026-03-08T16:00:00.000Z",
            "2026-03-15T16:00:00.000Z",
        ]


async def test_midnight_straddling_busy_on_both_days(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    with feb_2026():
        zone = "America/Los_Angeles"
        day = world.in_days(2)
        nxt = world.in_days(3)
        await db.db.query(
            "INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, note) VALUES ('blk_straddle', $1, $2, $3, false, NULL)",
            [made["coach"]["providerId"], iso(day, "23:00", zone), iso(nxt, "01:00", zone)],
        )
        body = await _read(api, phone, day, nxt)
        assert [[b["startsBeforeDay"], b["endsAfterDay"]] for d in body["days"] for b in d["busy"]] == [[False, True], [True, False]]
        assert (body["days"][0]["busy"][0]["startsAt"], body["days"][0]["busy"][0]["endsAt"]) == (iso(day, "23:00", zone), iso(nxt, "01:00", zone))


async def test_busy_keys_neutral_calendar_blocks_hide_note(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(2)
    await _hours(api, phone, [{"weekday": (await _read(api, phone, day))["days"][0]["weekday"], "startTime": "13:00", "endTime": "17:00"}])
    read = await _read(api, phone, day)
    assert len(read["days"][0]["busy"]) == 0
    once = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "block-note-r1"},
        json={"date": day, "startTime": "15:00", "endTime": "15:30", "weekly": False, "note": "SECRET-NOTE-9f3a"},
    )
    assert once.status_code == 201, once.text[:200]
    weekly = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "block-note-r2"},
        json={"date": day, "startTime": "09:00", "endTime": "10:00", "weekly": True, "note": "SECRET-NOTE-9f3a weekly"},
    )
    assert weekly.status_code == 201, weekly.text[:200]
    owner = await _read(api, phone, day)
    assert len(owner["days"][0]["busy"]) == 2
    assert all(b["label"] == "Busy" for b in owner["days"][0]["busy"])
    assert sorted(owner["days"][0]["busy"][0].keys()) == [
        "endOffset",
        "endsAfterDay",
        "endsAt",
        "id",
        "label",
        "startOffset",
        "startsAt",
        "startsBeforeDay",
        "weekly",
    ]
    assert [(f["startTime"], f["endTime"]) for f in owner["days"][0]["occurrences"][0]["fragments"]] == [("13:00", "15:00"), ("15:30", "17:00")]
    calendar = (await api.get("/v1/coach/calendar/days", headers=phone, params={"from": day, "to": day})).json()
    assert "SECRET-NOTE" not in str(owner) and "SECRET-NOTE" not in str(calendar)
    assert sorted((b["title"], b["hasNote"]) for b in calendar["days"][0]["blocks"]) == [("Busy", True), ("Busy", True)]
    assert all("note" not in b for b in calendar["days"][0]["blocks"])
    listed = (await api.get("/v1/coach/time-off", headers=phone)).json()
    assert sorted(b["note"] for b in listed["items"]) == ["SECRET-NOTE-9f3a", "SECRET-NOTE-9f3a weekly"]


async def test_unfaithful_span_widened_by_gap_marks_days(api: httpx.AsyncClient) -> None:
    made = await _coach(api, zone=NY, private_minutes=15)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    await db.db.query("UPDATE providers SET gap_minutes = 30 WHERE id = $1", [coach_id])
    week = [{"weekday": w, "startTime": "00:00", "endTime": "23:59"} for w in range(7)]
    with feb_2026():
        await _hours(api, phone, week)
        spring_off = await api.post(
            "/v1/coach/time-off",
            headers={**phone, "Idempotency-Key": "off-wide-spring"},
            json={"date": "2026-03-08", "startTime": "00:10", "endTime": "03:00", "weekly": True, "note": "SECRET-WIDE"},
        )
        assert spring_off.status_code == 201, spring_off.text[:300]
        spring = await _read(api, phone, "2026-03-12", "2026-03-17")
        assert [(d["date"], d["unknownBecause"] if d["state"] == "unknown" else "known") for d in spring["days"]] == [
            ("2026-03-12", "known"),
            ("2026-03-13", "known"),
            ("2026-03-14", "time_off_clock_change"),
            ("2026-03-15", "time_off_clock_change"),
            ("2026-03-16", "known"),
            ("2026-03-17", "known"),
        ]
        assert (spring["days"][2]["occurrences"], spring["days"][2]["busy"]) == ([], [])
        assert "SECRET-WIDE" not in str(spring)
        await db.db.query("UPDATE providers SET gap_minutes = 0 WHERE id = $1", [coach_id])
        narrow = await _read(api, phone, "2026-03-12", "2026-03-17")
        assert [(d["date"], d["unknownBecause"] if d["state"] == "unknown" else "known") for d in narrow["days"]] == [
            ("2026-03-12", "known"),
            ("2026-03-13", "known"),
            ("2026-03-14", "known"),
            ("2026-03-15", "time_off_clock_change"),
            ("2026-03-16", "known"),
            ("2026-03-17", "known"),
        ]
        assert [(f["startTime"], f["endTime"]) for f in narrow["days"][2]["occurrences"][0]["fragments"]] == [("00:00", "23:59")]


async def test_own_bookings_cut_fragments_without_naming(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    zone = "America/Los_Angeles"
    day = world.in_days(2)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "08:00", "endTime": "14:00"}])
    other = await world.coach()
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [made["coach"]["userId"]])
    mine = await world.lesson(
        other, kind="private", capacity=1, title="Zed Secret Lesson", methods=["cash"], priceCents=9000, startDate=day, startTime="10:00", durationMinutes=60
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [mine["offering"]["id"]])
    await world.booked(made["coach"], sessions[0]["id"])
    body = await _read(api, phone, day)
    assert [(f["startTime"], f["endTime"]) for f in body["days"][0]["occurrences"][0]["fragments"]] == [("08:00", "10:00"), ("11:00", "14:00")]
    assert [(o["startsAt"], o["endsAt"]) for o in body["days"][0]["occupied"]] == [(iso(day, "10:00", zone), iso(day, "11:00", zone))]
    assert "Zed Secret" not in str(body)
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1", [sessions[0]["id"]])
    again = await _read(api, phone, day)
    assert [(f["startTime"], f["endTime"]) for f in again["days"][0]["occurrences"][0]["fragments"]] == [("08:00", "14:00")]
