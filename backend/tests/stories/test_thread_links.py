import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _coach(name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET safety_status = 'verified', takes_cash = true WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _joined(api: httpx.AsyncClient, teacher: dict, name: str) -> dict:
    person = await world.player(name)
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    return person


async def test_private_offering_start_resolves_the_existing_direct_thread(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    maya = await _joined(api, teacher, "Maya Chen")
    maya_id = await help.player_id(maya["userId"])
    lesson = await world.lesson(
        teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], audience="adults", forPlayerId=maya_id
    )
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE player_id = $1 AND status = 'invited'", [maya_id])
    accepted = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers=await on_the_phone(maya), json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:300]
    direct = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})).json()["threadId"]
    via_offering = await api.post("/v1/threads", headers=coach, json={"offeringId": lesson["offering"]["id"]})
    assert via_offering.status_code == 201, via_offering.text[:300]
    assert via_offering.json()["threadId"] == direct


async def test_private_offering_with_no_booking_stays_not_found(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["cash"], audience="adults")
    assert refusal(await api.post("/v1/threads", headers=coach, json={"offeringId": lesson["offering"]["id"]}))[0:2] == (404, "not_found")


async def test_offering_thread_carries_the_viewer_booking_id(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(teacher, kind="group", title="Saturday Clinic", capacity=8, priceCents=2000, methods=["cash"], audience="juniors")
    session = await help.session_id(lesson["offering"]["id"])
    parent = await world.player("Viewer Parent")
    [kid] = await help.kids(parent, ("Kid Viewer",))
    booking = (await help.book(api, parent, session, playerIds=[kid["id"]], method="cash"))["booking"]
    tid = (await api.post("/v1/threads", headers=coach, json={"offeringId": lesson["offering"]["id"]})).json()["threadId"]
    seen = await api.get(f"/v1/threads/{tid}/messages", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["thread"]["viewerBookingId"] == booking["id"]
    assert seen.json()["thread"]["viewerRegistrationId"] is None
    listed = (await api.get("/v1/threads", headers=await on_the_phone(parent))).json()["items"]
    assert next(t for t in listed if t["id"] == tid)["viewerBookingId"] == booking["id"]
    assert next(t for t in listed if t["id"] == tid)["viewerRegistrationId"] is None


async def test_event_thread_carries_the_viewer_registration_id(api: httpx.AsyncClient) -> None:
    _, coach = await _coach()
    start = world.in_days(14)
    end = world.in_days(16)
    made = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Viewer Camp",
            "audience": "juniors",
            "capacity": 8,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "All days", "priceCents": 10000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})).status_code == 200
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    parent = await world.player("Viewer Parent")
    [kid] = await help.kids(parent, ("Kid Viewer",))
    reg = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(parent),
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]}], "photoConsent": True, "method": "cash"},
    )
    assert reg.status_code in (200, 201), reg.text[:300]
    registration_id = reg.json()["registrations"][0]["id"]
    tid = (await api.post("/v1/threads", headers=coach, json={"eventId": event_id})).json()["threadId"]
    seen = await api.get(f"/v1/threads/{tid}/messages", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["thread"]["viewerRegistrationId"] == registration_id
    assert seen.json()["thread"]["viewerBookingId"] is None
    listed = (await api.get("/v1/threads", headers=await on_the_phone(parent))).json()["items"]
    assert next(t for t in listed if t["id"] == tid)["viewerRegistrationId"] == registration_id
