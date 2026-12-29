import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.test_read_fragments import _hours, _read, iso

LA = "America/Los_Angeles"


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, hitting_minutes = 45, timezone = $2 WHERE id = $1", [coach["providerId"], LA])
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-write-1"}, json={"name": "Acorn Park"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": phone, "court": saved.json()}


def _span(day: str, zone: str, start: str, end: str) -> dict:
    return {"startsAt": iso(day, start, zone), "endsAt": iso(day, end, zone)}


async def _add(api: httpx.AsyncClient, phone: dict, day: str, start: str, end: str, zone: str, revision: int, tag: str, **over) -> httpx.Response:
    return await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": f"add-{tag}"},
        json={"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": revision, **_span(day, zone, start, end), **over},
    )


def _frag(day_body: dict, day: int = 0, index: int = 0) -> dict:
    occ = day_body["days"][day]["occurrences"][index]
    frag = occ["fragments"][0]
    return {"key": occ["key"], "visible": {"startsAt": frag["startsAt"], "endsAt": frag["endsAt"]}}


async def _edit(
    api: httpx.AsyncClient,
    phone: dict,
    key: str,
    visible: dict,
    nxt: dict | None,
    revision: int,
    scope: str = "once",
    days: tuple[str, str] | None = None,
) -> httpx.Response:
    body: dict = {"scope": scope, "visible": visible, "next": nxt, "court": {"mode": "default"}, "revision": revision}
    if days is not None:
        body["range"] = {"from": days[0], "to": days[1]}
    return await api.patch(f"/v1/coach/availability/{key}", headers=phone, json=body)


async def test_add_once_bumps_revision_returns_day(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    done = await _add(api, phone, day, "09:00", "12:00", before["timezone"], before["revision"], "once-1")
    assert done.status_code == 201, done.text[:200]
    body = done.json()
    assert (body["unchanged"], body["revision"]) == (False, before["revision"] + 1)
    assert body["days"][0]["occurrences"][0]["recurrence"] == "once"
    assert body["days"][0]["occurrences"][0]["court"] == {"intent": "default", "state": "resolved", "id": made["court"]["id"], "name": "Acorn Park"}
    assert [(f["startTime"], f["endTime"]) for f in body["days"][0]["occurrences"][0]["fragments"]] == [("09:00", "12:00")]


async def test_add_weekly_runs_from_date_onward(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day, world.in_days(10))
    done = await _add(
        api, phone, day, "10:00", "12:00", before["timezone"], before["revision"], "weekly-1", recurrence="weekly", range={"from": day, "to": world.in_days(10)}
    )
    assert done.status_code == 201, done.text[:200]
    counts = [len(d["occurrences"]) for d in done.json()["days"]]
    assert counts[0] == 1 and all(c == 0 for c in counts[1:7]) and counts[7] == 1


async def test_edit_once_and_every_week(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day, world.in_days(10))
    zone = before["timezone"]
    created = await _add(
        api, phone, day, "09:00", "12:00", zone, before["revision"], "edit-1", recurrence="weekly", range={"from": day, "to": world.in_days(10)}
    )
    assert created.status_code == 201, created.text[:200]
    target = _frag(created.json())
    moved = await _edit(
        api, phone, target["key"], target["visible"], _span(day, zone, "10:00", "11:30"), created.json()["revision"], days=(day, world.in_days(10))
    )
    assert moved.status_code == 200, moved.text[:200]
    assert [(f["startTime"], f["endTime"]) for f in moved.json()["days"][0]["occurrences"][0]["fragments"]] == [("10:00", "11:30")]
    later = _frag(moved.json(), 7)
    weekly = await _edit(
        api,
        phone,
        later["key"],
        later["visible"],
        _span(world.in_days(10), zone, "10:00", "12:00"),
        moved.json()["revision"],
        scope="every_week",
        days=(day, world.in_days(10)),
    )
    assert weekly.status_code == 200, weekly.text[:200]
    assert [(f["startTime"], f["endTime"]) for d in weekly.json()["days"] for o in d["occurrences"] for f in o["fragments"]] == [
        ("10:00", "11:30"),
        ("10:00", "12:00"),
    ]


async def test_remove_once_and_every_week_keep_outside(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day, world.in_days(10))
    zone = before["timezone"]
    created = await _add(api, phone, day, "09:00", "12:00", zone, before["revision"], "rm-1", recurrence="weekly", range={"from": day, "to": world.in_days(10)})
    target = _frag(created.json())
    gone = await api.post(
        f"/v1/coach/availability/{target['key']}/remove",
        headers={**phone, "Idempotency-Key": "rm-once-1"},
        json={"scope": "once", "visible": target["visible"], "revision": created.json()["revision"], "range": {"from": day, "to": world.in_days(10)}},
    )
    assert gone.status_code == 200, gone.text[:200]
    assert [len(d["occurrences"]) for d in gone.json()["days"][:8]] == [0, 0, 0, 0, 0, 0, 0, 1]
    target2 = _frag(gone.json(), 7)
    removed = await api.post(
        f"/v1/coach/availability/{target2['key']}/remove",
        headers={**phone, "Idempotency-Key": "rm-every-1"},
        json={"scope": "every_week", "visible": target2["visible"], "revision": gone.json()["revision"], "range": {"from": day, "to": world.in_days(10)}},
    )
    assert removed.status_code == 200, removed.text[:200]
    assert all(len(d["occurrences"]) == 0 for d in removed.json()["days"])


async def test_every_week_on_once_is_scope_unsupported(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    created = await _add(api, phone, day, "09:00", "12:00", before["timezone"], before["revision"], "scope-1")
    target = _frag(created.json())
    done = await _edit(api, phone, target["key"], target["visible"], target["visible"], created.json()["revision"], scope="every_week")
    assert refusal(done)[2] == "scope_unsupported"


async def test_unchanged_edit_writes_nothing(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day, world.in_days(10))
    zone = before["timezone"]
    created = await _add(
        api, phone, day, "09:00", "12:00", zone, before["revision"], "same-1", recurrence="weekly", range={"from": day, "to": world.in_days(10)}
    )
    target = _frag(created.json())
    same = await _edit(
        api, phone, target["key"], target["visible"], target["visible"], created.json()["revision"], scope="every_week", days=(day, world.in_days(10))
    )
    assert same.status_code == 200, same.text[:200]
    assert (same.json()["unchanged"], same.json()["revision"]) == (True, created.json()["revision"])


async def test_write_stale_revision_fragment_and_replay(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    created = await _add(api, phone, day, "09:00", "12:00", zone, before["revision"], "fresh-1")
    assert created.status_code == 201
    stale = await _add(api, phone, day, "13:00", "14:00", zone, before["revision"], "stale-1")
    assert refusal(stale) == (409, "conflict", "stale_revision")
    assert stale.json()["error"]["details"]["revision"] == before["revision"] + 1
    target = _frag(created.json())
    await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "off-stale-1"},
        json={"date": day, "startTime": "10:00", "endTime": "10:30", "weekly": False, "note": "x"},
    )
    clash = await _edit(api, phone, target["key"], target["visible"], _span(day, zone, "09:00", "10:00"), created.json()["revision"])
    assert refusal(clash)[2] == "stale_fragment"


async def test_add_minimum_passed_court_collision_alignment(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    zone = before["timezone"]
    base = {"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": 0}
    short = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-short-1"},
        json={**base, **_span(day, zone, "09:00", "09:30")},
    )
    assert refusal(short)[2] == "below_minimum"
    assert short.json()["error"]["details"]["minutes"] == 60
    inverted = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-inv-1"},
        json={**base, **_span(day, zone, "09:00", "08:00")},
    )
    assert refusal(inverted)[2] == "end_before_start"
    missing = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-court-1"},
        json={**base, **_span(day, zone, "09:00", "12:00"), "court": {"mode": "explicit", "courtId": "crt_missing"}},
    )
    assert refusal(missing)[2] == "court_unavailable"
    rough = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-align-1"},
        json={**base, "startsAt": f"{day}T17:00:30.000Z", "endsAt": _span(day, zone, "09:00", "12:00")["endsAt"]},
    )
    assert refusal(rough)[2] == "not_minute_aligned"
    assert "days" not in (rough.json()["error"].get("details") or {})
    created = await _add(api, phone, day, "09:00", "12:00", zone, before["revision"], "collide-1")
    assert created.status_code == 201
    overlap = await _add(api, phone, day, "10:00", "13:00", zone, created.json()["revision"], "collide-2")
    details = overlap.json()["error"]["details"]
    assert (refusal(overlap)[0:2], details["reason"], details["kind"]) == ((409, "conflict"), "overlaps_available", "available")
    busy = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "off-collide-1"},
        json={"date": day, "startTime": "14:00", "endTime": "15:00", "weekly": False, "note": "SECRET-NOTE"},
    )
    assert busy.status_code == 201
    clash = await _add(api, phone, day, "14:00", "15:30", zone, created.json()["revision"], "collide-3")
    assert refusal(clash)[2] == "overlaps_busy"
    assert clash.json()["error"]["message"].startswith("This overlaps Busy at ")
    assert "SECRET-NOTE" not in clash.text


async def test_add_without_length_is_typed_prerequisite(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = NULL WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    day = world.in_days(3)
    before = await _read(api, phone, day)
    done = await _add(api, phone, day, "09:00", "12:00", before["timezone"], before["revision"], "nolen-1")
    assert refusal(done)[2] == "length_missing"
    assert (await _read(api, phone, day))["days"][0]["occurrences"] == []


async def test_hours_set_keeps_rows_bumps_only_on_change(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(3)
    await _hours(api, phone, [{"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00"}])
    before = await _read(api, phone, day, world.in_days(10))
    target = _frag(before)
    await api.post(
        f"/v1/coach/availability/{target['key']}/remove",
        headers={**phone, "Idempotency-Key": "rm-hours-1"},
        json={"scope": "once", "visible": target["visible"], "revision": before["revision"]},
    )
    hours = (await api.get("/v1/coach/hours", headers=phone)).json()["hours"]
    same = await api.put("/v1/coach/hours", headers=phone, json={"hours": hours})
    assert same.status_code == 200, same.text[:200]
    stated = await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id])
    again = await api.put("/v1/coach/hours", headers=phone, json={"hours": hours})
    assert again.json().get("revision", True)
    assert (await db.db.query("SELECT availability_revision FROM providers WHERE id = $1", [coach_id])) == stated


async def test_hours_set_refuses_rules_with_skips(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    created = await _add(api, phone, day, "09:00", "12:00", before["timezone"], before["revision"], "skip-1", recurrence="weekly")
    target = _frag(created.json())
    await api.post(
        f"/v1/coach/availability/{target['key']}/remove",
        headers={**phone, "Idempotency-Key": "rm-skip-1"},
        json={"scope": "once", "visible": target["visible"], "revision": created.json()["revision"]},
    )
    hours = (await api.get("/v1/coach/hours", headers=phone)).json()["hours"]
    for nxt in [[], [{**hours[0], "endTime": "13:00"}], [{**hours[0], "startTime": "08:00"}]]:
        bad = await api.put("/v1/coach/hours", headers=phone, json={"hours": nxt, "gapMinutes": 15})
        assert refusal(bad)[2] == "availability_exceptions_attached"


def _next_sunday() -> str:
    day = world.in_days(3)
    while world.api_weekday(day) != 0:
        day = (datetime.date(int(day[:4]), int(day[5:7]), int(day[8:10])) + datetime.timedelta(days=1)).isoformat()
    return day


async def test_weekly_add_edit_refused_for_later_busy_once_succeeds(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    sunday = _next_sunday()
    later = (datetime.date(int(sunday[:4]), int(sunday[5:7]), int(sunday[8:10])) + datetime.timedelta(days=14)).isoformat()
    before = await _read(api, phone, sunday, sunday)
    zone = before["timezone"]
    created = await _add(api, phone, sunday, "08:00", "13:00", zone, before["revision"], "wk-1", recurrence="weekly", range={"from": sunday, "to": sunday})
    assert created.status_code == 201, created.text[:200]
    off = await api.post(
        "/v1/coach/time-off",
        headers={**phone, "Idempotency-Key": "off-wk-1"},
        json={"date": later, "startTime": "08:00", "endTime": "16:00", "weekly": False, "note": "SECRET-WEEK"},
    )
    assert off.status_code == 201
    target = _frag(created.json())
    edit = await _edit(api, phone, target["key"], target["visible"], _span(sunday, zone, "08:00", "12:55"), created.json()["revision"], scope="every_week")
    assert refusal(edit)[0:2] == (409, "conflict")
    details = edit.json()["error"]["details"]
    assert (details["reason"], details["kind"], details["source"], details["date"], details["field"]) == ("overlaps_busy", "busy", "time_off", later, "end")
    assert edit.json()["error"]["message"].startswith("This overlaps Busy at 8:00 AM on ")
    add = await _add(api, phone, sunday, "14:00", "15:00", zone, created.json()["revision"], "wk-2", recurrence="weekly")
    assert (refusal(add)[2], add.json()["error"]["details"]["source"], add.json()["error"]["details"]["date"]) == ("overlaps_busy", "time_off", later)
    assert "SECRET-WEEK" not in edit.text + add.text
    once = await _add(api, phone, sunday, "14:00", "15:00", zone, created.json()["revision"], "wk-3")
    assert once.json()["unchanged"] is False
    once_edit = await _edit(api, phone, target["key"], target["visible"], _span(sunday, zone, "08:00", "12:55"), once.json()["revision"])
    assert once_edit.json()["unchanged"] is False


async def test_every_week_through_later_session_names_source(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    sunday = _next_sunday()
    after = (datetime.date(int(sunday[:4]), int(sunday[5:7]), int(sunday[8:10])) + datetime.timedelta(days=21)).isoformat()
    before = await _read(api, phone, sunday, sunday)
    zone = before["timezone"]
    created = await _add(api, phone, sunday, "08:00", "13:00", zone, before["revision"], "src-1", recurrence="weekly", range={"from": sunday, "to": sunday})
    target = _frag(created.json())
    shortened = await _edit(api, phone, target["key"], target["visible"], _span(sunday, zone, "08:00", "12:55"), created.json()["revision"], scope="every_week")
    assert shortened.json()["unchanged"] is False
    assert [[f["startTime"], f["endTime"]] for f in shortened.json()["days"][0]["occurrences"][0]["fragments"]] == [["08:00", "12:55"]]
    await world.lesson(
        made["coach"],
        kind="private",
        capacity=1,
        title="Later lesson",
        methods=["cash"],
        priceCents=9000,
        startDate=after,
        startTime="09:00",
        durationMinutes=60,
    )
    nxt = _frag(shortened.json())
    again = await _edit(api, phone, nxt["key"], nxt["visible"], _span(sunday, zone, "08:00", "12:30"), shortened.json()["revision"], scope="every_week")
    details = again.json()["error"]["details"]
    assert (refusal(again)[2], details["source"], details["date"]) == ("overlaps_busy", "session", after)
    assert "Later lesson" not in again.text


async def test_hours_set_court_null_overlap_and_time_bounds(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-leg-1"}, json={"name": "Acorn Park"})).json()
    saved = await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={
            "hours": [
                {"weekday": 2, "startTime": "09:00", "endTime": "12:00", "courtId": court["id"]},
                {"weekday": 3, "startTime": "09:00", "endTime": "12:00", "courtId": court["id"]},
            ]
        },
    )
    assert [h["courtId"] for h in saved.json()["hours"]] == [court["id"], court["id"]]
    nulled = await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={
            "hours": [
                {"weekday": 2, "startTime": "09:00", "endTime": "12:00"},
                {"weekday": 3, "startTime": "09:00", "endTime": "12:00", "courtId": None},
            ]
        },
    )
    assert [(h["weekday"], h["startTime"], h["endTime"], h["courtId"]) for h in nulled.json()["hours"]] == [
        (2, "09:00", "12:00", None),
        (3, "09:00", "12:00", None),
    ]
    assert await db.db.query("SELECT 1 FROM provider_hours WHERE provider_id = $1 AND court_id IS NOT NULL", [coach_id]) == []
    overlap = await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={
            "hours": [
                {"weekday": 2, "startTime": "09:00", "endTime": "12:00"},
                {"weekday": 2, "startTime": "11:00", "endTime": "13:00"},
            ]
        },
    )
    assert refusal(overlap)[2] == "hours_overlap"
    late = await api.put("/v1/coach/hours", headers=phone, json={"hours": [{"weekday": 2, "startTime": "09:00", "endTime": "24:00"}]})
    assert late.status_code == 422
    assert len((await api.get("/v1/coach/hours", headers=phone)).json()["hours"]) == 2


async def test_add_with_court_then_deleted_shows_unavailable(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(3)
    before = await _read(api, phone, day)
    created = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-court-kept"},
        json={
            "date": day,
            "recurrence": "once",
            "court": {"mode": "explicit", "courtId": made["court"]["id"]},
            "revision": before["revision"],
            "startsAt": iso(day, "09:00", LA),
            "endsAt": iso(day, "12:00", LA),
        },
    )
    assert created.status_code == 201, created.text[:200]
    assert created.json()["days"][0]["occurrences"][0]["court"] == {"intent": "explicit", "state": "resolved", "id": made["court"]["id"], "name": "Acorn Park"}
    gone = await api.delete(f"/v1/coach/courts/{made['court']['id']}", headers=phone)
    assert gone.status_code == 204
    assert (await db.db.query("SELECT court_id FROM provider_availability_once WHERE provider_id = $1", [coach_id]))[0]["court_id"] is None
    again = await _read(api, phone, day)
    assert again["days"][0]["occurrences"][0]["court"] == {"intent": "explicit", "state": "unavailable", "id": None, "name": None}


async def test_hours_court_null_overlap_midnight(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={
            "hours": [
                {"weekday": 2, "startTime": "09:00", "endTime": "12:00", "courtId": made["court"]["id"]},
                {"weekday": 3, "startTime": "09:00", "endTime": "12:00", "courtId": made["court"]["id"]},
            ]
        },
    )
    assert [(h["weekday"], h["startTime"], h["endTime"], h["courtId"]) for h in (await api.get("/v1/coach/hours", headers=phone)).json()["hours"]] == [
        (2, "09:00", "12:00", made["court"]["id"]),
        (3, "09:00", "12:00", made["court"]["id"]),
    ]
    await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={"hours": [{"weekday": 2, "startTime": "09:00", "endTime": "12:00"}, {"weekday": 3, "startTime": "09:00", "endTime": "12:00", "courtId": None}]},
    )
    assert [(h["weekday"], h["startTime"], h["endTime"], h["courtId"]) for h in (await api.get("/v1/coach/hours", headers=phone)).json()["hours"]] == [
        (2, "09:00", "12:00", None),
        (3, "09:00", "12:00", None),
    ]
    assert await db.db.query("SELECT 1 FROM provider_hours WHERE provider_id = $1 AND court_id IS NOT NULL", [made["coach"]["providerId"]]) == []
    overlap = await api.put(
        "/v1/coach/hours",
        headers=phone,
        json={"hours": [{"weekday": 2, "startTime": "09:00", "endTime": "12:00"}, {"weekday": 2, "startTime": "11:00", "endTime": "13:00"}]},
    )
    assert refusal(overlap)[2] == "hours_overlap"
    midnight = await api.put("/v1/coach/hours", headers=phone, json={"hours": [{"weekday": 2, "startTime": "09:00", "endTime": "24:00"}]})
    assert midnight.status_code == 422
    assert len((await api.get("/v1/coach/hours", headers=phone)).json()["hours"]) == 2


async def test_no_courts_court_only_save_unavailable_resave(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1", [coach["providerId"], LA])
    phone = await on_the_phone(coach)
    day = world.in_days(4)
    denied = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": "add-nocourt-1"},
        json={"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": 0, **_span(day, LA, "09:00", "12:00")},
    )
    assert refusal(denied) == (422, "invalid_input", "courts_none_listed")
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-nc-1"}, json={"name": "Acorn Park"})
    court_id = saved.json()["id"]
    rule = {"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00"}
    await api.put("/v1/coach/hours", headers=phone, json={"hours": [rule]})
    before = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    await api.put("/v1/coach/hours", headers=phone, json={"hours": [rule]})
    same = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    assert (before["revision"], same["revision"]) == (same["revision"], same["revision"])
    named = await api.put(
        "/v1/coach/hours", headers=phone, json={"hours": [{"weekday": world.api_weekday(day), "startTime": "09:00", "endTime": "12:00", "courtId": court_id}]}
    )
    assert named.status_code == 200, named.text[:200]
    after = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    assert after["revision"] == same["revision"] + 1
    assert (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()["days"][0]["occurrences"][0]["court"] == {
        "intent": "explicit",
        "state": "resolved",
        "id": court_id,
        "name": "Acorn Park",
    }
    gone = await api.delete(f"/v1/coach/courts/{court_id}", headers=phone)
    assert gone.status_code == 204, gone.text[:200]
    stored = (await api.get("/v1/coach/hours", headers=phone)).json()["hours"]
    assert stored[0]["courtId"] is None
    resaved = await api.put("/v1/coach/hours", headers=phone, json={"hours": stored})
    assert resaved.status_code == 200, resaved.text[:200]
    assert (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()["days"][0]["occurrences"][0]["court"] == {
        "intent": "explicit",
        "state": "unavailable",
        "id": None,
        "name": None,
    }
