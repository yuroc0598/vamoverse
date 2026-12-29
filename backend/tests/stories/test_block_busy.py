import datetime
from collections.abc import Iterator
from contextlib import contextmanager

import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal

SECRET = "SECRET-NOTE-7c1e"


@contextmanager
def feb_2026() -> Iterator[None]:
    clock.pin(datetime.datetime(2026, 2, 1, 12, tzinfo=datetime.UTC))
    try:
        yield
    finally:
        clock.pin(None)


async def _coach(api: httpx.AsyncClient, zone: str = "America/Los_Angeles") -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1", [coach["providerId"], zone])
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-block"}, json={"name": "Acorn Park"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": phone}


def _span(day: str, zone: str, start: str, end: str) -> dict:
    return {
        "startsAt": clock.iso(time_.zoned_to_utc(day, start, zone)),
        "endsAt": clock.iso(time_.zoned_to_utc(day, end, zone)),
    }


async def _read(api: httpx.AsyncClient, phone: dict, day: str, to: str | None = None) -> dict:
    read = await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": to or day})
    assert read.status_code == 200, read.text[:200]
    return read.json()


async def _block(api: httpx.AsyncClient, phone: dict, day: str, start: str, end: str, zone: str, revision: int, **over) -> httpx.Response:
    return await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": f"block-{day}-{start}-{over.get('note', 'n')}"},
        json={"date": day, "recurrence": "once", "revision": revision, **_span(day, zone, start, end), **over},
    )


async def test_block_stores_bumps_returns_day_without_note(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    done = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"], note=f"  {SECRET}  ")
    assert done.status_code == 201, done.text[:200]
    body = done.json()
    assert (body["unchanged"], body["revision"]) == (False, before["revision"] + 1)
    assert [(b["label"], b.get("weekly"), b["startsAt"], b["endsAt"]) for b in body["days"][0]["busy"]] == [
        ("Busy", False, clock.iso(time_.zoned_to_utc(day, "10:00", zone)), clock.iso(time_.zoned_to_utc(day, "11:00", zone)))
    ]
    assert SECRET not in done.text
    listed = await api.get("/v1/coach/time-off", headers=phone)
    assert listed.json()["items"][0]["note"] == SECRET
    feed = await api.get("/v1/coach/calendar/days", headers=phone, params={"from": day, "to": day})
    assert SECRET not in feed.text


async def test_weekly_block_shows_every_week(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    until = world.in_days(17)
    done = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-weekly-1"},
        json={
            "date": day,
            "recurrence": "weekly",
            "until": until,
            "revision": before["revision"],
            "range": {"from": day, "to": world.in_days(24)},
            **_span(day, zone, "10:00", "11:00"),
        },
    )
    assert done.status_code == 201, done.text[:200]
    counts = [len(d["busy"]) for d in done.json()["days"]]
    assert counts == [1 if i in (0, 7, 14) else 0 for i in range(22)]


async def test_blank_note_is_none_long_note_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    done = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"], note="   ")
    assert done.status_code == 201, done.text[:200]
    listed = await api.get("/v1/coach/time-off", headers=phone)
    assert listed.json()["items"][0]["note"] is None
    long = await _block(api, phone, day, "13:00", "14:00", zone, done.json()["revision"], note="x" * 201)
    assert refusal(long)[0:2] == (422, "invalid_input")


async def test_block_needs_no_length_or_court(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    await db.db.query("UPDATE providers SET private_minutes = NULL WHERE id = $1", [coach["providerId"]])
    await db.db.query("DELETE FROM courts WHERE provider_id = $1", [coach["providerId"]])
    day = world.in_days(3)
    before = await _read(api, phone, day)
    assert before["capabilities"]["block"] == {"allowed": True, "blockedBy": []}
    assert (before["days"][0]["state"], before["days"][0]["blockable"]) == ("unknown", False)
    done = await _block(api, phone, day, "10:00", "11:00", before["timezone"], before["revision"])
    assert done.status_code == 201, done.text[:200]
    assert len(done.json()["days"][0]["busy"]) == 1


async def test_past_day_not_blockable_passed_start_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    yesterday = world.in_days(-1)
    read = await _read(api, phone, world.in_days(-2), world.in_days(-2))
    assert read["days"][0]["blockable"] is False
    zone = read["timezone"]
    done = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-past-1"},
        json={"date": yesterday, "recurrence": "once", "revision": 0, **_span(yesterday, zone, "10:00", "11:00")},
    )
    assert refusal(done) == (422, "invalid_input", "start_passed")
    assert (await api.get("/v1/coach/time-off", headers=phone)).json()["items"] == []


async def test_block_gates_alignment_first_without_days(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    gate = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-align-1"},
        json={"date": day, "recurrence": "once", "revision": before["revision"], **_span(day, zone, "10:00", "11:00"), "startsAt": f"{day}T17:00:30.000Z"},
    )
    status, code, reason = refusal(gate)
    assert (status, code, reason) == (422, "invalid_input", "not_minute_aligned")
    assert "days" not in (gate.json()["error"].get("details") or {})
    bad_end = await _block(api, phone, day, "10:00", "09:00", zone, before["revision"])
    assert refusal(bad_end)[2] == "end_before_start"
    assert bad_end.json()["error"]["message"] == "Pick an end time after the start."
    wrong_scope = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"], until=world.in_days(17))
    assert refusal(wrong_scope)[2] == "scope_unsupported"
    early = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-early-1"},
        json={"date": day, "recurrence": "weekly", "until": world.in_days(9), "revision": before["revision"], **_span(day, zone, "10:00", "11:00")},
    )
    assert refusal(early)[2] == "until_too_early"
    assert early.json()["error"]["message"] == "Pick a date at least one week after the first block."
    ok = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-week-ok"},
        json={"date": day, "recurrence": "weekly", "until": world.in_days(10), "revision": before["revision"], **_span(day, zone, "15:00", "16:00")},
    )
    assert ok.json()["unchanged"] is False


async def test_block_stale_revision_retry_writes_once(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    first = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"])
    assert first.status_code == 201
    retry = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-retry-x"},
        json={"date": day, "recurrence": "once", "revision": before["revision"], **_span(day, zone, "10:00", "11:00")},
    )
    status, code, reason = refusal(retry)
    assert (status, code, reason) == (409, "conflict", "stale_revision")
    assert retry.json()["error"]["details"]["revision"] == before["revision"] + 1
    assert len((await api.get("/v1/coach/time-off", headers=phone)).json()["items"]) == 1


async def test_block_overlaps_name_busy_available_session(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    first = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"])
    assert first.status_code == 201
    busy = await _block(api, phone, day, "10:30", "11:30", zone, first.json()["revision"])
    assert refusal(busy)[2] == "overlaps_busy"
    assert busy.json()["error"]["message"].startswith("This overlaps Busy at 10:00 AM")
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "avail-for-block"},
        json={"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": first.json()["revision"], **_span(day, zone, "13:00", "15:00")},
    )
    assert added.status_code == 201, added.text[:200]
    avail = await _block(api, phone, day, "14:00", "14:30", zone, added.json()["revision"])
    assert refusal(avail)[2] == "overlaps_available"
    assert avail.json()["error"]["message"] == "This overlaps Available at 1:00 PM."
    await world.lesson(
        coach, kind="private", capacity=1, title="Maya private lesson", methods=["cash"], priceCents=9000, startDate=day, startTime="17:00", durationMinutes=60
    )
    booked = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-vs-lesson"},
        json={"date": day, "recurrence": "once", "revision": added.json()["revision"], **_span(day, zone, "17:30", "18:00")},
    )
    details = booked.json()["error"]["details"]
    assert (refusal(booked)[2], details["kind"], details["title"]) == ("overlaps_booked", "booked", "Maya private lesson")


async def test_block_never_names_other_coach_lesson(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    other = await world.coach()
    lesson = await world.lesson(
        other,
        kind="private",
        capacity=1,
        title="Zed Secret Lesson",
        methods=["cash"],
        priceCents=9000,
        startDate=world.in_days(3),
        startTime="12:00",
        durationMinutes=60,
    )
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [made["coach"]["userId"]])
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(made["coach"], sessions[0]["id"])
    day = world.in_days(3)
    before = await _read(api, phone, day)
    done = await _block(api, phone, day, "12:15", "12:45", before["timezone"], before["revision"])
    details = done.json()["error"]["details"]
    assert (refusal(done)[2], details["title"]) == ("overlaps_busy", "Busy")
    assert "Zed Secret" not in done.text and "Other" not in done.text


async def test_weekly_block_horizon_names_later_date(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    later = world.in_days(17)
    first = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-later-1"},
        json={"date": later, "recurrence": "once", "revision": before["revision"], **_span(later, zone, "10:00", "11:00")},
    )
    assert first.status_code == 201
    clash = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-horizon-1"},
        json={"date": day, "recurrence": "weekly", "revision": first.json()["revision"], **_span(day, zone, "10:15", "10:45")},
    )
    details = clash.json()["error"]["details"]
    assert (refusal(clash)[0:2], details["reason"], details["date"]) == ((409, "conflict"), "overlaps_busy", later)
    assert clash.json()["error"]["message"].startswith("This overlaps Busy at 10:00 AM on ")
    bounded = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-bounded-1"},
        json={"date": day, "recurrence": "weekly", "until": world.in_days(10), "revision": first.json()["revision"], **_span(day, zone, "10:15", "10:45")},
    )
    assert bounded.json()["unchanged"] is False


async def _block_at(api: httpx.AsyncClient, phone: dict, day: str, starts: str, ends: str, revision: int, **over) -> httpx.Response:
    key = f"blk-{starts[11:13]}{starts[14:16]}-{ends[11:13]}{ends[14:16]}-{revision}"
    return await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": key},
        json={"date": day, "recurrence": "once", "revision": revision, "startsAt": starts, "endsAt": ends, **over},
    )


async def test_block_second_fold_carries_offsets(api: httpx.AsyncClient) -> None:
    made = await _coach(api, "America/New_York")
    phone = made["phone"]
    with feb_2026():
        fall = "2026-11-01"
        read = await _read(api, phone, fall, fall)
        second = await _block_at(api, phone, fall, "2026-11-01T06:15:00.000Z", "2026-11-01T06:45:00.000Z", read["revision"])
        assert second.status_code == 201, second.text[:200]
        assert [(b["startsAt"], b["endsAt"], b["startOffset"], b["endOffset"]) for b in second.json()["days"][0]["busy"]] == [
            ("2026-11-01T06:15:00.000Z", "2026-11-01T06:45:00.000Z", "-05:00", "-05:00")
        ]
        clash = await _block_at(api, phone, fall, "2026-11-01T06:30:00.000Z", "2026-11-01T07:30:00.000Z", second.json()["revision"])
        assert refusal(clash)[2] == "overlaps_busy"


async def test_block_endpoint_on_other_day_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api, "America/New_York")
    phone = made["phone"]
    with feb_2026():
        fall = "2026-11-01"
        read = await _read(api, phone, fall, fall)
        done = await _block_at(api, phone, fall, "2026-11-02T13:00:00.000Z", "2026-11-02T14:00:00.000Z", read["revision"])
        assert refusal(done) == (422, "invalid_input", "boundary_outside_day")
        assert (await api.get("/v1/coach/time-off", headers=phone)).json()["items"] == []


async def test_weekly_block_across_clock_change_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api, "America/New_York")
    phone = made["phone"]
    with feb_2026():
        read = await _read(api, phone, "2026-10-25", "2026-10-25")
        crossing = await api.post(
            "/v1/coach/availability-blocks",
            headers={**phone, "Idempotency-Key": "block-cross-fall"},
            json={
                "date": "2026-10-25",
                "recurrence": "weekly",
                "until": "2026-11-08",
                "revision": read["revision"],
                "startsAt": clock.iso(time_.zoned_to_utc("2026-10-25", "01:00", "America/New_York")),
                "endsAt": clock.iso(time_.zoned_to_utc("2026-10-25", "03:00", "America/New_York")),
            },
        )
        assert refusal(crossing)[2] == "weekly_clock_change"
        assert (await api.get("/v1/coach/time-off", headers=phone)).json()["items"] == []
        clear = await api.post(
            "/v1/coach/availability-blocks",
            headers={**phone, "Idempotency-Key": "block-clear-fall"},
            json={
                "date": "2026-10-18",
                "recurrence": "weekly",
                "until": "2026-10-25",
                "revision": read["revision"],
                "startsAt": clock.iso(time_.zoned_to_utc("2026-10-18", "01:00", "America/New_York")),
                "endsAt": clock.iso(time_.zoned_to_utc("2026-10-18", "03:00", "America/New_York")),
            },
        )
        assert clear.json()["unchanged"] is False
        spring = await api.post(
            "/v1/coach/availability-blocks",
            headers={**phone, "Idempotency-Key": "block-cross-spring"},
            json={
                "date": "2026-03-01",
                "recurrence": "weekly",
                "until": "2026-03-08",
                "revision": clear.json()["revision"],
                "startsAt": clock.iso(time_.zoned_to_utc("2026-03-01", "01:00", "America/New_York")),
                "endsAt": clock.iso(time_.zoned_to_utc("2026-03-01", "04:00", "America/New_York")),
            },
        )
        assert refusal(spring)[2] == "weekly_clock_change"


async def test_blockable_only_when_known_and_not_past(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    day = world.in_days(3)
    read = await _read(api, phone, world.in_days(-2), world.in_days(10))
    assert read["capabilities"]["block"] == {"allowed": True, "blockedBy": []}
    states = [(d["state"], d["past"], d["blockable"]) for d in read["days"][:3]]
    assert states[:2] == [("known", True, False)] * 2
    assert states[2][1] is False
    await db.db.query(
        "INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00'), ($1, 3, '11:00', '13:00')",
        [coach["providerId"]],
    )
    overlapped = next(d for d in (await _read(api, phone, day, world.in_days(9)))["days"] if d["weekday"] == 3)
    assert (overlapped["state"], overlapped["unknownBecause"], overlapped["blockable"]) == ("unknown", "rules_overlap", False)


async def test_draft_event_stays_busy_published_names_event(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    event = await world.camp(coach, title="Secret Draft Camp", schedule={"startDate": day, "endDate": day, "startTime": "09:00", "endTime": "12:00"})
    await db.db.query("UPDATE events SET status = 'draft' WHERE id = $1", [event["event"]["id"]])
    draft = await _block(api, phone, day, "10:00", "10:30", zone, before["revision"])
    assert refusal(draft)[2] == "overlaps_busy"
    assert "Secret Draft Camp" not in draft.text
    await db.db.query("UPDATE events SET status = 'published' WHERE id = $1", [event["event"]["id"]])
    published = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-pub-evt"},
        json={"date": day, "recurrence": "once", "revision": before["revision"], **_span(day, zone, "10:00", "10:30")},
    )
    details = published.json()["error"]["details"]
    assert (refusal(published)[2], details["kind"], details["title"]) == ("overlaps_booked", "booked", "Secret Draft Camp")


async def test_private_note_never_leaks_into_answers(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    first = await _block(api, phone, day, "10:00", "11:00", zone, before["revision"], note=SECRET)
    assert first.status_code == 201 and SECRET not in first.text
    again = await _block(api, phone, day, "10:00", "11:00", zone, first.json()["revision"], note=SECRET)
    assert SECRET not in again.text
    misaligned = await api.post(
        "/v1/coach/availability-blocks",
        headers={**phone, "Idempotency-Key": "block-note-bad"},
        json={
            "date": day,
            "recurrence": "once",
            "revision": first.json()["revision"],
            "startsAt": f"{day}T17:00:30.000Z",
            "endsAt": clock.iso(time_.zoned_to_utc(day, "11:00", zone)),
            "note": SECRET,
        },
    )
    assert SECRET not in misaligned.text
