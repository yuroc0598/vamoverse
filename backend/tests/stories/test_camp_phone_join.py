import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, audience: str, capacity: int = 4) -> dict:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience=audience, capacity=capacity)
    return {"teacher": teacher, "coach": coach, **camp}


async def _hold(api: httpx.AsyncClient, found: dict, phone: str) -> str:
    sent = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/phone-invites",
        headers=keyed(found["coach"]),
        json={"phone": phone},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    return sent.json()


async def _code(found: dict) -> str:
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [found["teacher"]["providerId"]])
    return row["code"]


async def _join(api: httpx.AsyncClient, person: dict, code: str) -> dict:
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(person)), json={"code": code})
    assert joined.status_code in (200, 201), joined.text[:300]
    return joined.json()


async def test_phone_join_to_an_adults_camp_delivers(api: httpx.AsyncClient) -> None:
    found = await _camp(api, "adults")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    await _hold(api, found, user["phone"])
    assert (await _join(api, jo, await _code(found)))["invitedEvents"] == 1
    rows = (await api.get(f"/v1/host/events/{found['event_id']}/registrations", headers=found["coach"])).json()["items"]
    assert [(r["status"], r["playerName"]) for r in rows] == [("invited", "Jo Park")]


async def _draft(api: httpx.AsyncClient, audience: str) -> dict:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    start = world.in_days(10)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Draft Camp",
            "audience": audience,
            "capacity": 4,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 27000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    return {"teacher": teacher, "coach": coach, "event_id": event_id, "option_id": option["id"]}


async def test_blocked_family_gets_no_camp_invites_on_publish(api: httpx.AsyncClient) -> None:
    found = await _draft(api, "adults")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    await _hold(api, found, user["phone"])
    await _db.db.query(
        "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [found["teacher"]["providerId"], jo["userId"]]
    )
    published = await api.post(f"/v1/host/events/{found['event_id']}/publish", headers=keyed(found["coach"]), json={})
    assert published.is_success, published.text[:200]
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []


async def test_family_without_players_gets_no_camp_invites_on_publish(api: httpx.AsyncClient) -> None:
    found = await _draft(api, "adults")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    await _hold(api, found, user["phone"])
    await _db.db.query("DELETE FROM players WHERE user_id = $1", [jo["userId"]])
    published = await api.post(f"/v1/host/events/{found['event_id']}/publish", headers=keyed(found["coach"]), json={})
    assert published.is_success, published.text[:200]
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []


async def test_join_after_the_camp_passed_marks_the_invite_done(api: httpx.AsyncClient) -> None:
    found = await _camp(api, "adults")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    invite_id = await _hold(api, found, user["phone"])
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days' WHERE event_id = $1", [found["event_id"]]
    )
    assert (await _join(api, jo, await _code(found)))["invitedEvents"] == 0
    assert await _db.db.query("SELECT delivered_at FROM event_phone_invites WHERE invite_id = $1", [invite_id]) != [{"delivered_at": None}]


async def test_adult_joining_a_juniors_invite_gets_nothing(api: httpx.AsyncClient) -> None:
    found = await _camp(api, "juniors")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    await _hold(api, found, user["phone"])
    assert (await _join(api, jo, await _code(found)))["invitedEvents"] == 0
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []
    links = await _db.db.query(
        "SELECT delivered_at FROM event_phone_invites w JOIN client_invites i ON i.id = w.invite_id WHERE i.provider_id = $1", [found["teacher"]["providerId"]]
    )
    assert links != [] and all(r["delivered_at"] is None for r in links)


async def test_already_signed_up_marks_the_invite_done(api: httpx.AsyncClient) -> None:
    found = await _camp(api, "adults")
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    held = await _hold(api, found, user["phone"])
    assert held["inviteId"] is not None

    asked = await request_connection(_db.db, jo, found["teacher"]["userId"], None)
    await accept_request(_db.db, found["teacher"], asked["requestId"])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [jo["userId"]])
    direct = await api.post(
        f"/v1/host/events/{found['event_id']}/options/{found['option_id']}/invites",
        headers=keyed(found["coach"]),
        json={"playerId": player["id"]},
    )
    assert direct.status_code in (200, 201), direct.text[:300]
    assert (await _join(api, jo, await _code(found)))["invitedEvents"] == 1
    assert len(await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]])) == 1


async def test_broken_invite_at_delivery_is_skipped(api: httpx.AsyncClient) -> None:
    found = await _draft(api, "juniors")
    edited = await api.patch(f"/v1/host/events/{found['event_id']}", headers=keyed(found["coach"]), json={"ageMin": 8, "ageMax": 12})
    assert edited.is_success, edited.text[:300]
    parent = await world.player("Dave Rivera")
    kid = await world.junior(parent, "Leo Kim", int(world.today()[:4]) - 11)
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [parent["userId"]])
    await _hold(api, found, user["phone"])
    await _db.db.query("UPDATE players SET birth_year = 2000 WHERE id = $1", [kid["id"]])
    await _db.db.query("UPDATE users SET phone_verified_at = now() WHERE id = $1", [parent["userId"]])
    assert (await _join(api, parent, await _code(found)))["invitedEvents"] == 0
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [found["event_id"]]) == []


async def test_join_after_the_group_was_removed_marks_the_invite_done(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    start = world.in_days(10)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Two groups",
            "audience": "adults",
            "capacity": 8,
            "schedule": {"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 27000}, {"label": "Two days", "priceCents": 15000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    host = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    first, second = host["options"][0]["id"], host["options"][1]["id"]
    jo = await world.player("Jo Park")
    [user] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [jo["userId"]])
    sent = await api.post(
        f"/v1/host/events/{event_id}/options/{first}/phone-invites",
        headers=keyed(coach),
        json={"phone": user["phone"]},
    )
    assert sent.status_code in (200, 201), sent.text[:300]
    assert sent.json()["inviteId"] is not None
    changed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"options": [{"label": "Two days", "priceCents": 15000}]})
    assert changed.is_success, changed.text[:300]
    assert (await _join(api, jo, await _code({"teacher": teacher})))["invitedEvents"] == 0
    assert await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id]) == []
    _ = second
