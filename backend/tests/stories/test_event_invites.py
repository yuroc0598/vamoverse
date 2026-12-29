import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.events.service.waitlist import expire_registration_holds
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import fresh_phone, keyed


async def _junior_camp(api: httpx.AsyncClient, capacity: int) -> dict:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience="juniors", capacity=capacity)
    return {"teacher": teacher, "coach": coach, **camp}


async def _connect(parent, teacher) -> None:

    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])


async def _invite_option(api: httpx.AsyncClient, found: dict, kid_id: str) -> dict:
    made = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers=keyed(found["coach"]),
        json={"playerId": kid_id},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()


async def _register(api: httpx.AsyncClient, found: dict, parent, kid_id: str, method: str = "venmo") -> dict:
    made = await api.post(
        f"/v1/events/{found['event_id']}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": found["option_id"], "playerId": kid_id, "photoConsent": True, "method": method},
    )
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["registration"]


async def _seats_left(api: httpx.AsyncClient, found: dict) -> int:
    view = await api.get(f"/v1/host/events/{found['event_id']}", headers=found["coach"])
    return view.json()["options"][0]["seatsLeft"]


async def test_invite_expiry_sweep_frees_the_spot(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 1)
    parent = await world.player("Dave Rivera")
    kid = await world.junior(parent, "Leo Kim", int(world.today()[:4]) - 11)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    await _connect(parent, found["teacher"])
    invite = await _invite_option(api, found, kid["id"])
    assert await _seats_left(api, found) == 0
    await _db.db.query("UPDATE event_registrations SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [invite["registrationId"]])
    swept = await expire_registration_holds(_db.db)
    assert swept >= 1
    [row] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [invite["registrationId"]])
    assert row["status"] == "expired"
    assert await _seats_left(api, found) == 1


async def test_full_group_refuses_invites_but_public_signup_waitlists(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 2)
    leo_parent = await world.player("Dave Rivera")
    leo = await world.junior(leo_parent, "Leo Kim", int(world.today()[:4]) - 11)
    ava_parent = await world.player("Sarah Patel")
    ava = await world.junior(ava_parent, "Ava Patel", int(world.today()[:4]) - 11)
    sam_parent = await world.player("Maya Chen")
    sam = await world.junior(sam_parent, "Sam Chen", int(world.today()[:4]) - 11)
    for kid in (leo, ava, sam):
        await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    for parent in (leo_parent, ava_parent, sam_parent):
        await _connect(parent, found["teacher"])
    await _register(api, found, leo_parent, leo["id"])
    await _invite_option(api, found, ava["id"])
    view = await api.get(f"/v1/host/events/{found['event_id']}", headers=found["coach"])
    assert (view.json()["options"][0]["seatsLeft"], view.json()["options"][0]["full"]) == (0, True)
    shut = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers=keyed(found["coach"]),
        json={"playerId": sam["id"]},
    )
    assert refusal(shut) == (403, "forbidden", "group_full"), shut.text[:300]
    signed = await _register(api, found, sam_parent, sam["id"])
    assert signed["status"] == "waitlisted"
    claimed = await _register(api, found, ava_parent, ava["id"])
    assert claimed["status"] == "confirmed"
    [taken] = await _db.db.query(
        "SELECT count(*) AS n FROM event_registrations WHERE option_id = $1 AND status IN ('held','confirmed','offered','invited')",
        [found["option_id"]],
    )
    assert taken["n"] == 2


async def test_accept_after_the_spot_filled_waitlists(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 1)
    leo_parent = await world.player("Dave Rivera")
    leo = await world.junior(leo_parent, "Leo Kim", int(world.today()[:4]) - 11)
    ava_parent = await world.player("Sarah Patel")
    ava = await world.junior(ava_parent, "Ava Patel", int(world.today()[:4]) - 11)
    for kid in (leo, ava):
        await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    for parent in (leo_parent, ava_parent):
        await _connect(parent, found["teacher"])
    await _invite_option(api, found, leo["id"])
    [opt] = await _db.db.query("SELECT event_id AS event, price_cents AS price FROM event_options WHERE id = $1", [found["option_id"]])
    await _db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents,"
        " payment_status, photo_consent)"
        " VALUES ('reg_race1', $1, $2, $3, $4, 'Ava Patel', $5, 'confirmed', $6, 'due', false)",
        [opt["event"], found["option_id"], found["teacher"]["providerId"], ava["id"], ava_parent["userId"], opt["price"]],
    )
    made = await api.post(
        f"/v1/events/{found['event_id']}/registrations",
        headers=keyed(await on_the_phone(leo_parent)),
        json={"optionId": found["option_id"], "playerId": leo["id"], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code in (200, 201), made.text[:300]
    assert made.json()["registration"]["status"] == "waitlisted"
    assert made.json()["message"] == (
        "This group just filled up, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does."
    )


async def test_phone_invite_holds_no_seat_and_converts_on_join(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 2)
    number = fresh_phone()
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": number, "name": "Jo"},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    assert sent.json()["inviteId"].startswith("inv_")
    assert sent.json()["registrationId"] is None
    [texted] = await _db.db.query("SELECT phone FROM invite_texts WHERE provider_id = $1", [found["teacher"]["providerId"]])
    assert texted["phone"] == number
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []
    assert await _seats_left(api, found) == 2
    again = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": number, "name": "Jo"},
    )
    assert again.json()["inviteId"] == sent.json()["inviteId"]
    jo = await world.player("Jo Park")
    kid = await world.junior(jo, "Jay Park", int(world.today()[:4]) - 10)
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [jo["userId"], number])
    _ = kid
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [found["teacher"]["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(jo)), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    assert joined.json()["invitedEvents"] == 1
    rows = (await api.get(f"/v1/host/events/{found['event_id']}/registrations", headers=found["coach"])).json()["items"]
    assert [(r["status"], r["playerName"]) for r in rows] == [("invited", "Jay Park")]
    assert await _seats_left(api, found) == 1
    rej = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(jo)), json={"code": code["code"]})
    assert rej.json()["invitedEvents"] == 0


async def test_phone_invite_normalizes_to_e164(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 2)
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": "(415) 555-0100"},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    [row] = await _db.db.query("SELECT phone FROM client_invites WHERE id = $1", [sent.json()["inviteId"]])
    assert row["phone"] == "+14155550100"


async def test_cancelled_phone_invite_stops_before_join(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 2)
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": user["phone"]},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    cancelled = await api.post(f"/v1/host/event-invites/{sent.json()['inviteId']}/cancel", headers=keyed(found["coach"]), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert cancelled.json()["message"] == "Invite cancelled."
    assert await _db.db.query("SELECT invite_id FROM event_phone_invites WHERE invite_id = $1", [sent.json()["inviteId"]]) == []
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [found["teacher"]["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(jo)), json={"code": code["code"]})
    assert joined.json()["invitedEvents"] == 0
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []


async def test_phone_invite_join_to_a_full_option_waitlists(api: httpx.AsyncClient) -> None:
    found = await _junior_camp(api, 1)
    sam = await world.player("Sam Lee")
    mia = await world.junior(sam, "Mia Lee", int(world.today()[:4]) - 10)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mia["id"]])
    await _register(api, found, sam, mia["id"])
    assert await _seats_left(api, found) == 0
    jo = await world.player("Jo Park")
    await world.junior(jo, "Jay Park", int(world.today()[:4]) - 10)
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": user["phone"]},
    )
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [found["teacher"]["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(jo)), json={"code": code["code"]})
    assert joined.json()["invitedEvents"] == 1
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_name = 'Jay Park'", [found["event_id"]])
    assert reg["status"] == "waitlisted"
