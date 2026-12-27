import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _weekly(teacher) -> dict:
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=8,
        priceCents=0,
        methods=[],
        startDate=world.in_days(2),
        startTime="18:00",
        durationMinutes=60,
        repeatWeekdays=[world.weekday_in(2)],
        allowOverlap=True,
        holidays="keep",
    )
    return made["offering"]


async def test_a_coach_reads_her_schedule(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    offering = await _weekly(teacher)
    series = (await api.get("/v1/coach/weekly-series", headers=coach)).json()["items"]
    assert [(s["id"], world.day_name_in(2) in s["label"]) for s in series] == [(offering["id"], True)]
    one = (await api.get(f"/v1/coach/offerings/{offering['id']}", headers=coach)).json()
    assert (one["title"], one["upcomingTitle"]) == ("Clinic", f"{len(one['upcoming'])} lessons")
    assert one["upcoming"] and all(s["offeringId"] == offering["id"] for s in one["upcoming"])
    found = (await api.get("/v1/coach/sessions", headers=coach)).json()["items"]
    assert {s["offeringId"] for s in found} == {offering["id"]}
    managed = (await api.get(f"/v1/coach/sessions/{found[0]['id']}", headers=coach)).json()
    assert (managed["id"], managed["actions"]["cancel"]) == (found[0]["id"], True)
    offered = (await api.get("/v1/coach/offered-sessions", headers=coach)).json()
    assert offered["items"] and offered["nextCursor"] is None
    assert (await api.get("/v1/coach/sessions", headers=await on_the_phone(await world.player()))).status_code == 403


async def test_everyone_reads_the_public_schedule(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    offering = await _weekly(teacher)
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    series = (await api.get(f"/v1/offerings/{offering['id']}")).json()
    assert (series["series"]["title"], series["signedOutNote"] is not None) == ("Clinic", True)
    assert {s["offeringId"] for s in series["sessions"]} == {offering["id"]}
    assert all(s["mine"] is None for s in series["sessions"])
    page = (await api.get(f"/v1/coaches/{row['slug']}/schedule")).json()
    assert (page["provider"]["id"], page["blocked"]) == (teacher["providerId"], "none")
    assert {s["offeringId"] for s in page["sessions"]} == {offering["id"]}
    player = await on_the_phone(await world.player())
    mine = (await api.get(f"/v1/offerings/{offering['id']}", headers=player)).json()
    assert mine["signedOutNote"] is None and all(s["mine"] is None for s in mine["sessions"])


async def test_hidden_class_leaves_the_public_schedule(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    offering = await _weekly(teacher)
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    assert (await api.put(f"/v1/coach/open-classes/{offering['id']}/visibility", headers=coach, json={"visible": False})).status_code == 200
    assert (await api.get(f"/v1/coaches/{row['slug']}/schedule")).json()["sessions"] == []
    own = (await api.get(f"/v1/coaches/{row['slug']}/schedule", headers=coach)).json()
    assert {s["offeringId"] for s in own["sessions"]} == {offering["id"]}


async def test_a_coach_writes_her_series(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    made = await api.post(
        "/v1/coach/offerings",
        headers={**coach, "Idempotency-Key": "create-the-clinic"},
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 8,
            "priceCents": 0,
            "methods": [],
            "startDate": world.in_days(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [5],
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.status_code == 201
    offering = made.json()["offering"]
    assert made.json()["sessionsCreated"] > 0
    changed = await api.patch(f"/v1/coach/offerings/{offering['id']}", headers=coach, json={"title": "Friday Clinic"})
    assert (changed.status_code, changed.json()["offering"]["title"]) == (200, "Friday Clinic")
    seen = await api.post(f"/v1/coach/offerings/{offering['id']}/move-preview", headers=coach, json={"startTime": "19:00"})
    assert (seen.status_code, seen.json()["changeText"]) == (200, "Fri 6 PM → 7 PM")
    moved = await api.post(f"/v1/coach/offerings/{offering['id']}/move", headers={**coach, "Idempotency-Key": "move-the-clinic"}, json={"startTime": "19:00"})
    assert (moved.status_code, moved.json()["offering"]["startTime"]) == (200, "19:00")
    peek = await api.get(f"/v1/coach/offerings/{offering['id']}/stop-preview", headers=coach)
    assert (peek.status_code, peek.json()["bookedCount"]) == (200, 0)
    added = await api.post(
        f"/v1/coach/offerings/{offering['id']}/dates",
        headers={**coach, "Idempotency-Key": "add-a-date"},
        json={"date": world.in_days(10 if world.weekday_in(10) != 5 else 11)},
    )
    assert (added.status_code, bool(added.json()["sessionId"])) == (200, True)
    cleaned = await api.post(f"/v1/coach/offerings/{offering['id']}/remove-empty-dates", headers={**coach, "Idempotency-Key": "drop-empties"})
    assert (cleaned.status_code, cleaned.json()["removed"]) == (200, 0)
    stopped = await api.post(f"/v1/coach/offerings/{offering['id']}/stop", headers={**coach, "Idempotency-Key": "stop-the-clinic"}, json={"cancelBooked": True})
    assert (stopped.status_code, stopped.json()["goTo"]) == (200, "lessons")


async def test_a_coach_writes_her_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    offering = await _weekly(teacher)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1", [offering["id"]])
    edited = await api.patch(f"/v1/coach/sessions/{session['id']}", headers=coach, json={"capacity": 10})
    assert (edited.status_code, edited.json()["session"]["capacity"]) == (200, 10)
    eyed = await api.post(f"/v1/coach/sessions/{session['id']}/update-preview", headers=coach, json={"capacity": 12})
    assert (eyed.status_code, eyed.json()["names"]) == (200, [])
    glimpse = await api.post(f"/v1/coach/sessions/{session['id']}/move-preview", headers=coach, json={"startTime": "19:00"})
    assert (glimpse.status_code, glimpse.json()["affected"]) == (200, [])
    shifted = await api.post(f"/v1/coach/sessions/{session['id']}/move", headers={**coach, "Idempotency-Key": "shift-one"}, json={"startTime": "19:00"})
    assert (shifted.status_code, shifted.json()["moved"]) == (200, True)
    day = world.in_days(2)
    preview = await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=coach)
    assert (preview.status_code, preview.json().get("lessons")) == (200, 1), preview.text[:300]
    rained = await api.post(
        f"/v1/coach/days/{day}/cancel", headers={**coach, "Idempotency-Key": "rain-out"}, json={"reason": "Rain", "version": preview.json()["version"]}
    )
    assert (rained.status_code, rained.json()["lessons"]) == (200, 1)
    [later] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1", [offering["id"]])
    removed = await api.post(f"/v1/coach/sessions/{later['id']}/remove-series", headers={**coach, "Idempotency-Key": "drop-series"})
    assert (removed.status_code, removed.json()["cancelledIds"] != []) == (200, True)
