import httpx

from app.core import db
from app.domains.schedule.service.offerings import extend_all_sessions
from tests import world
from tests.api.people import on_the_phone, refusal


def _clinic(**over) -> dict:
    base = {
        "kind": "group",
        "title": "3.5 Doubles Clinic",
        "capacity": 8,
        "priceCents": 4000,
        "methods": ["card"],
        "startDate": world.in_days(1),
        "startTime": "18:00",
        "durationMinutes": 90,
        "repeatWeekdays": [world.api_weekday(world.in_days(1))],
        "levelSystem": "ntrp",
        "levelMin": 3,
        "levelMax": 4,
        "allowOverlap": True,
        "holidays": "keep",
    }
    return {**base, **over}


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    phone = await on_the_phone(coach)
    return {"coach": coach, "phone": phone}


async def _create(api: httpx.AsyncClient, phone: dict, **over) -> httpx.Response:
    return await api.post("/v1/coach/offerings", headers=phone, json=_clinic(**over))


async def test_payout_gate_and_series_count(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    denied = await _create(api, made["phone"])
    assert refusal(denied) == (400, "bad_request", "method_not_set_up")
    free = await _create(api, made["phone"], methods=["cash"])
    assert free.status_code == 201, free.text[:200]
    assert free.json()["sessionsCreated"] == 12
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_sched1', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [made["coach"]["providerId"]],
    )
    paid = await _create(api, made["phone"])
    assert paid.status_code == 201, paid.text[:200]
    assert {k: paid.json()["offering"][k] for k in ("kind", "priceCents", "timezone", "startTime")} == {
        "kind": "group",
        "priceCents": 4000,
        "timezone": "America/Los_Angeles",
        "startTime": "18:00",
    }


async def test_kind_level_safety_start_rules(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    assert "one player" in (await _create(api, made["phone"], kind="private", capacity=2, methods=["cash"])).text
    assert "NTRP levels run" in (await _create(api, made["phone"], methods=["cash"], levelMax=9)).text
    assert refusal(await _create(api, made["phone"], methods=[], priceCents=1000))[2] == "no_payment_method"
    assert (await _create(api, made["phone"], kind="hitting", capacity=1, methods=["cash"])).status_code == 201
    assert "safety check" in (await _create(api, made["phone"], methods=["cash"], audience="juniors")).text
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [made["coach"]["providerId"]])
    assert (await _create(api, made["phone"], methods=["cash"], audience="juniors")).status_code == 201
    assert refusal(await _create(api, made["phone"], methods=["cash"], startDate=world.in_days(-30), repeatWeekdays=None))[2] == "start_passed"
    assert "no upcoming dates" in (await _create(api, made["phone"], methods=["cash"], startDate=world.in_days(-30), endDate=world.in_days(-2))).text


async def test_public_hides_taken_and_overlapping(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Sam Hitter")
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    day = world.in_days(2)
    slots = await world.lesson(
        coach,
        kind="hitting",
        title="Hitting session",
        capacity=1,
        priceCents=6000,
        methods=["cash"],
        startDate=day,
        startTime="16:00",
        durationMinutes=60,
        slotsPerDay=4,
        allowOverlap=True,
    )
    assert slots["sessionsCreated"] == 4
    page = await api.get(f"/v1/coaches/{slug['slug']}/schedule")
    assert [s["title"] for s in page.json()["sessions"]] == ["Hitting session"] * 4
    clinic = await world.lesson(
        coach,
        kind="group",
        title="Overlap clinic",
        capacity=8,
        priceCents=4000,
        methods=["cash"],
        startDate=day,
        startTime="17:00",
        durationMinutes=60,
        allowOverlap=True,
    )
    [clinic_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [clinic["offering"]["id"]])
    maya = await world.player("Maya Sched")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": clinic_session["id"], "method": "cash"})
    assert done.status_code == 201, done.text[:200]
    after = await api.get(f"/v1/coaches/{slug['slug']}/schedule")
    assert len([s for s in after.json()["sessions"] if s["kind"] == "hitting"]) == 3


async def test_series_edit_moves_booked(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    created = await _create(api, made["phone"], methods=["cash"])
    offering_id = created.json()["offering"]["id"]
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering_id])
    maya = await world.player("Maya Series")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": first["id"], "method": "cash"})
    assert done.status_code == 201
    priced = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=made["phone"], json={"priceCents": 4500})
    assert priced.status_code == 200, priced.text[:200]
    assert priced.json()["keptWithBookings"] == 0
    assert await db.db.query("SELECT DISTINCT price_cents FROM sessions WHERE offering_id = $1", [offering_id]) == [{"price_cents": 4500}]
    moved = await api.post(f"/v1/coach/offerings/{offering_id}/move", headers=made["phone"], json={"startTime": "19:00"})
    assert moved.status_code == 200, moved.text[:200]
    assert moved.json()["keptWithBookings"] == 0
    times = await db.db.query(
        "SELECT id, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local FROM sessions WHERE offering_id = $1 ORDER BY starts_at",
        [offering_id],
    )
    assert times[0] == {"id": first["id"], "local": "19:00"}
    assert {t["local"] for t in times} == {"19:00"}


async def test_single_session_edit_keeps_rest(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    created = await _create(api, made["phone"], methods=["cash"])
    offering_id = created.json()["offering"]["id"]
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2", [offering_id])
    first, second = rows[0]["id"], rows[1]["id"]
    moved = await api.post(
        f"/v1/coach/sessions/{first}/move",
        headers=made["phone"],
        json={"startTime": "17:30", "note": "Bring water", "courtStatus": "booked", "courtConfirmation": "R-1234"},
    )
    assert moved.status_code == 200, moved.text[:200]
    assert moved.json()["moved"] is True
    assert {k: moved.json()["session"][k] for k in ("note", "courtStatus", "courtConfirmation")} == {
        "note": "Bring water",
        "courtStatus": "booked",
        "courtConfirmation": "R-1234",
    }
    priced = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=made["phone"], json={"priceCents": 5000})
    assert priced.status_code == 200, priced.text[:200]
    prices = await db.db.query("SELECT id, price_cents FROM sessions WHERE id IN ($1, $2)", [first, second])
    assert {p["id"]: p["price_cents"] for p in prices} == {first: 4000, second: 5000}
    other = await world.coach("Other Move")
    denied = await api.patch(f"/v1/coach/sessions/{first}", headers=await on_the_phone(other), json={"note": "x"})
    assert denied.status_code == 404


async def test_archive_and_extend(api: httpx.AsyncClient) -> None:

    made = await _coach(api)
    created = await _create(api, made["phone"], methods=["cash"])
    offering_id = created.json()["offering"]["id"]
    await db.db.query("DELETE FROM sessions WHERE offering_id = $1 AND starts_at > now() + interval '30 days'", [offering_id])
    await db.db.query("UPDATE offerings SET generated_through = CURRENT_DATE + 30 WHERE id = $1", [offering_id])
    assert await extend_all_sessions(db.db) > 0
    assert len(await db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1", [offering_id])) == 12
    stopped = await api.post(f"/v1/coach/offerings/{offering_id}/stop", headers=made["phone"], json={})
    assert stopped.status_code == 200, stopped.text[:200]
    assert {k: stopped.json()[k] for k in ("keptWithBookings", "cancelledCount", "message", "goTo")} == {
        "keptWithBookings": 0,
        "cancelledCount": 0,
        "message": "Stopped.",
        "goTo": "lessons",
    }
    listed = (await api.get("/v1/coach/offerings", headers=made["phone"], params={"kind": "lessons"})).json()
    assert listed["current"] == []
    assert [o["id"] for o in listed["past"]] == [offering_id]
    assert await db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1", [offering_id]) == []
