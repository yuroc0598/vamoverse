import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _join(api: httpx.AsyncClient, person: dict, teacher: dict) -> None:
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]


async def _thread(api: httpx.AsyncClient, person: dict, teacher: dict) -> str:
    opened = await api.post("/v1/threads", headers=await on_the_phone(person), json={"userId": teacher["userId"]})
    assert opened.status_code == 201, opened.text[:300]
    return opened.json()["threadId"]


async def _updates(api: httpx.AsyncClient, person: dict, thread: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(person))
    assert read.status_code == 200, read.text[:300]
    return [(m.get("update") or {}) for m in read.json()["messages"]]


async def _booked_kind(api: httpx.AsyncClient, kind: str, capacity: int) -> str | None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified', offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind=kind, title="Clinic", audience="all", capacity=capacity)
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await _join(api, maya, teacher)
    thread = await _thread(api, maya, teacher)
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    assert invited.status_code == 201, invited.text[:300]
    updates = await _updates(api, maya, thread)
    return next(u["inviteKind"] for u in updates if u.get("kind") == "invite")


async def test_booking_invite_kind_maps_per_lesson_kind(api: httpx.AsyncClient) -> None:
    assert await _booked_kind(api, "private", 1) == "private"
    assert await _booked_kind(api, "group", 4) == "group"
    assert await _booked_kind(api, "semi_private", 2) == "private"
    assert await _booked_kind(api, "hitting", 1) == "hitting"


async def test_moved_and_other_rows_carry_no_kind_but_recap_keeps_it(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["cash"], priceCents=9000)
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await _join(api, maya, teacher)
    thread = await _thread(api, maya, teacher)
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    accepted = await api.post(f"/v1/bookings/{invited.json()['bookingId']}/accept-invite", headers=await on_the_phone(maya), json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "20:30"})
    assert moved.status_code == 200, moved.text[:300]
    updates = await _updates(api, maya, thread)
    moved_row = next(u for u in updates if u.get("kind") == "booking_moved")
    assert moved_row["inviteKind"] is None
    events = await api.get(f"/v1/threads/{thread}/events", headers=await on_the_phone(maya))
    assert events.status_code == 200, events.text[:300]
    recap = events.json()["recap"]
    assert next(e["inviteKind"] for e in recap if e["kind"] == "invite") == "private"


async def _register_kind(api: httpx.AsyncClient, kind: str, coach_name: str) -> str | None:
    coach = await people.card_coach(api, coach_name)
    body = {
        "kind": kind,
        "locationName": "Central Park Courts",
        "title": "Summer Event",
        "audience": "juniors",
        "methods": ["venmo"],
        "capacity": 16 if kind == "match" else 4,
        "schedule": {"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "options": [{"label": "Open singles", "priceCents": 5000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}]
        if kind == "match"
        else [{"label": "Full", "priceCents": 5000}],
    }
    created = await api.post("/v1/host/events", headers=coach, json=body)
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})).status_code == 200
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    dave = await world.player("Dave Kim")
    [leo] = [k["id"] for k in await people.kids(dave, ("Leo Kim",), "green_ball")]
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = (SELECT creator_provider_id FROM events WHERE id = $1)", [event_id])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(dave), json={"code": row["code"], "playerId": leo})
    assert joined.status_code in (200, 201), joined.text[:300]
    invited = await api.post(f"/v1/host/events/{event_id}/options/{detail['options'][0]['id']}/invites", headers=coach, json={"playerId": leo})
    assert invited.status_code == 201, invited.text[:300]
    listed = await api.get("/v1/threads", headers=await on_the_phone(dave))
    assert listed.status_code == 200, listed.text[:300]
    kinds = []
    for thread in listed.json()["items"]:
        read = await api.get(f"/v1/threads/{thread['id']}/messages", headers=await on_the_phone(dave))
        assert read.status_code == 200, read.text[:300]
        kinds += [(m.get("update") or {}).get("inviteKind") for m in read.json()["messages"] if (m.get("update") or {}).get("kind") == "invite"]
    return next((k for k in kinds if k), None)


async def test_registration_invite_kind_maps_camp(api: httpx.AsyncClient) -> None:
    assert await _register_kind(api, "camp", "Alex Rivera") == "camp"
