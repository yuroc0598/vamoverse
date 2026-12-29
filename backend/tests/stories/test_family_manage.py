import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _parent(api: httpx.AsyncClient, name: str = "Dave Kim") -> tuple[dict, dict]:
    person = await world.player(name)
    return person, await on_the_phone(person)


async def _add(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/players", headers=headers, json=body)


def _kid_body(name: str = "Leo Kim", birth: str = "2015-05-01") -> dict:
    return {"displayName": name, "birthDate": birth, "guardianConsent": True, "level": {"tier": "green_ball"}}


async def test_juniors_only_through_a_consenting_guardian(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    made = await _add(api, phone, _kid_body())
    assert made.status_code == 201, made.text[:200]
    leo = made.json()
    assert leo["guardianUserId"] == parent["userId"]
    assert leo["userId"] is None
    listed = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert [p["displayName"] for p in listed] == ["Dave Kim", "Leo Kim"]
    too_old = await _add(api, phone, _kid_body("Too Old", "2007-05-01"))
    assert refusal(too_old) == (400, "bad_request", "birth_date_adult")
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    status, code, _ = refusal(
        await api.patch(f"/v1/players/{leo['id']}", headers=stranger, json={"ntrp": 3.0}),
    )
    assert (status, code) == (403, "forbidden")
    status, code, _ = refusal(await api.patch(f"/v1/players/{leo['id']}", headers=phone, json={"birthDate": None}))
    assert (status, code) == (400, "bad_request")


async def test_consent_gates_booking_until_verified(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    leo = (await world.junior(parent, "Leo Kim", 2016))["id"]
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo])
    [consent] = await _db.db.query("SELECT verified_at, revoked_at FROM guardian_consents WHERE player_id = $1", [leo])
    assert consent["verified_at"] is None and consent["revoked_at"] is None
    session = await _session(api)
    first = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [leo]})
    assert first.status_code == 201, first.text[:200]
    await _db.db.query("UPDATE guardian_consents SET revoked_at = now() WHERE player_id = $1", [leo])
    other = await _session(api, "19:00")
    again = await api.post("/v1/bookings", headers=phone, json={"sessionId": other["id"], "playerIds": [leo]})
    assert refusal(again) == (403, "forbidden", None)


async def _session(api: httpx.AsyncClient, start: str = "18:00") -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all", startTime=start)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    return session


async def test_removed_kid_leaves_the_family_and_cannot_be_managed(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    made = await _add(api, phone, _kid_body())
    leo = made.json()["id"]
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL AND removed_at IS NULL", [parent["userId"]])
    gone = await api.delete(f"/v1/players/{mine['id']}", headers=phone)
    assert gone.status_code == 400, gone.text[:200]
    removed = await api.delete(f"/v1/players/{leo}", headers=phone)
    assert removed.status_code in (200, 204), removed.text[:200]
    listed = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert [p["id"] for p in listed] == [mine["id"]]
    assert refusal(await api.patch(f"/v1/players/{leo}", headers=phone, json={"gender": "male"}))[0] == 404
    assert refusal(await api.delete(f"/v1/players/{leo}", headers=phone))[0] == 404


async def test_removing_a_kid_with_upcoming_bookings_is_refused(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [leo["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    denied = await api.delete(f"/v1/players/{leo['id']}", headers=phone)
    assert denied.status_code == 409, denied.text[:200]
    assert denied.json()["error"]["details"]["reason"] == "kid_has_upcoming"
    assert denied.json()["error"]["details"]["upcomingCount"] == 1
    listed = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert leo["id"] in [row["id"] for row in listed]


async def test_removing_a_kid_declines_their_invites(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all", priceCents=3000, methods=["cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [leo["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    other = await world.lesson(teacher, audience="all", startTime="19:00")
    [later] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at DESC, id LIMIT 1", [other["offering"]["id"]])
    invited = await api.post(f"/v1/coach/sessions/{later['id']}/invites", headers=keyed(await on_the_phone(teacher)), json={"playerId": leo["id"]})
    assert invited.status_code in (200, 201), invited.text[:200]
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=phone, json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    gone = await api.delete(f"/v1/players/{leo['id']}", headers=phone)
    assert gone.status_code == 204, gone.text[:200]
    assert await _db.db.query("SELECT 1 FROM bookings WHERE player_id = $1 AND status = 'invited'", [leo["id"]]) == []


async def test_removing_a_kid_with_settling_payments_is_refused(api: httpx.AsyncClient) -> None:
    parent, phone = await _parent(api)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [leo["id"]])
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all", priceCents=3000, methods=["cash"])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [leo["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    settling = await api.delete(f"/v1/players/{leo['id']}", headers=phone)
    assert settling.status_code == 409, settling.text[:200]
    assert settling.json()["error"]["details"]["reason"] == "kid_payments_settling"


async def test_non_adult_guardian_cannot_add_juniors(api: httpx.AsyncClient) -> None:
    person = await world.player("Young Parent")
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [person["userId"]])
    denied = await api.post("/v1/players", headers=await on_the_phone(person), json={"displayName": "Kid", "birthYear": 2016, "guardianConsent": True})
    assert refusal(denied) == (403, "forbidden", None)


async def test_guardian_cannot_remove_another_adult(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    other = await world.player("Stranger Sam")
    denied = await api.delete(f"/v1/players/{other['playerId']}", headers=phone)
    assert denied.status_code == 403, denied.text[:200]
