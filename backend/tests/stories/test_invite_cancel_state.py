import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import fresh_phone, keyed


async def _notes_since(user_id: str, kind: str, since: str) -> list:
    return await _db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = $2 AND created_at > $3::timestamptz", [user_id, kind, since])


async def test_camp_invite_cancel_notifies_only_the_booker(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    parent = await world.player("Maya Chen")
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    camp = await people.make_camp(api, coach, ["venmo"], audience="adults", capacity=10)
    player = {"id": await people.player_id(parent["userId"])}
    invited = await api.post(f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/invites", headers=keyed(coach), json={"playerId": player["id"]})
    assert invited.status_code in (200, 201), invited.text[:300]
    [reg] = await _db.db.query("SELECT id, status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [camp["event_id"], player["id"]])
    assert reg["status"] == "invited"
    sent = await api.post("/v1/coach/invites", headers=keyed(coach), json={"playerIds": [player["id"]], "eventId": camp["event_id"]})
    assert sent.status_code == 201, sent.text[:300]
    [now] = await _db.db.query("SELECT now()::text AS at")
    cancelled = await api.post(f"/v1/host/registrations/{reg['id']}/cancel-invite", headers=keyed(coach), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    notes = await _db.db.query(
        "SELECT n.kind, u.display_name AS name FROM notifications n JOIN users u ON u.id = n.user_id"
        " WHERE n.created_at > $1::timestamptz ORDER BY n.created_at",
        [now["at"]],
    )
    assert [(n["kind"], n["name"]) for n in notes] == [("event.invite_cancelled", "Maya Chen")]


async def test_decline_notifies_only_the_coach(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    found = await people.coach_invites(api, teacher, parent, startDate=world.in_days(5))
    [now] = await _db.db.query("SELECT now()::text AS at")
    declined = await api.post(f"/v1/bookings/{found['booking']['id']}/decline-invite", headers=await on_the_phone(parent), json={"allInSeries": False})
    assert declined.status_code == 200, declined.text[:300]
    notes = await _db.db.query(
        "SELECT n.kind, u.display_name AS name FROM notifications n JOIN users u ON u.id = n.user_id"
        " WHERE n.created_at > $1::timestamptz ORDER BY n.created_at",
        [now["at"]],
    )
    assert [(n["kind"], n["name"]) for n in notes] == [("booking.declined", teacher["displayName"])]


async def test_phone_hold_cancel_writes_no_notifications(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.connected_coach_and_player()
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    done = await api.post(
        f"/v1/coach/sessions/{session['id']}/phone-invites",
        headers=await on_the_phone(teacher),
        json={"phone": fresh_phone(), "name": "Sam"},
    )
    assert done.status_code == 201, done.text[:300]
    [now] = await _db.db.query("SELECT now()::text AS at")
    removed = await api.delete(f"/v1/coach/client-invites/{done.json()['inviteId']}", headers=await on_the_phone(teacher))
    assert removed.status_code == 204, removed.text[:300]
    notes = await _db.db.query("SELECT kind FROM notifications WHERE created_at > $1::timestamptz", [now["at"]])
    assert notes == []


async def test_expired_and_cancelled_invites_stay_distinct(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    first = await people.coach_invites(api, teacher, parent, starts_in_hours=72, startDate=world.in_days(5))
    second = await people.coach_invites(api, teacher, parent, starts_in_hours=100, startDate=world.in_days(7))
    await _db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [first["booking"]["id"]])
    await expire_holds(_db.db)
    cancelled = await api.post(f"/v1/bookings/{second['booking']['id']}/cancel", headers=keyed(await on_the_phone(teacher)), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert cancelled.json()["message"] == "Invite cancelled."
    [one, two] = await _db.db.query("SELECT status FROM bookings WHERE id IN ($1, $2) ORDER BY id", [first["booking"]["id"], second["booking"]["id"]])
    assert {one["status"], two["status"]} == {"expired", "cancelled"}


async def test_cancelled_invite_leaves_the_invitee_calendar(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    found = await people.coach_invites(api, teacher, parent, starts_in_hours=72, startDate=world.in_days(5))
    mine = await on_the_phone(parent)
    listed = await api.get("/v1/calendar", headers=mine, params={"from": world.in_days(1), "to": world.in_days(6)})
    assert listed.status_code == 200, listed.text[:300]
    assert any(i["id"] == f"booking:{found['booking']['id']}" for i in listed.json()["items"])
    cancelled = await api.post(f"/v1/bookings/{found['booking']['id']}/cancel", headers=keyed(await on_the_phone(teacher)), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    again = await api.get("/v1/calendar", headers=mine, params={"from": world.in_days(1), "to": world.in_days(6)})
    assert not [i for i in again.json()["items"] if i["id"] == f"booking:{found['booking']['id']}"]


async def test_session_cancel_confirm_withdraws_the_invite(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    found = await people.coach_invites(api, teacher, parent, startDate=world.in_days(5))
    view = await api.get(f"/v1/coach/sessions/{found['session']['id']}", headers=await on_the_phone(teacher))
    assert view.status_code == 200, view.text[:300]
    confirm = view.json()["cancelConfirm"]
    assert "Leo’s invite is withdrawn." in confirm or "invite is withdrawn" in confirm
    assert "nothing to refund" not in confirm


async def test_rain_out_confirm_withdraws_the_invite_beside_a_booked_lesson(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    day = world.in_days(5)
    found = await people.coach_invites(api, teacher, parent, startDate=day, startTime="09:00")
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="adults", startDate=day, startTime="15:00")
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(await on_the_phone(parent)),
        json={
            "sessionId": await people.session_id(lesson["offering"]["id"]),
            "playerIds": [await people.player_id(parent["userId"])],
            "method": "cash",
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    view = await api.get(f"/v1/coach/sessions/{found['session']['id']}", headers=await on_the_phone(teacher))
    confirm = view.json()["rainOutConfirm"]
    assert "invite is withdrawn." in confirm, confirm
    assert confirm.count("nothing to refund") == 1, confirm


async def test_phone_invite_guards(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience="adults")
    route = f"/v1/host/events/{camp['event_id']}/options/{camp['option_id']}/phone-invites"

    async def _invite(phone: str, name: str = "Sam") -> httpx.Response:
        return await api.post(route, headers=keyed(coach), json={"phone": phone, "name": name})

    bad = await _invite("not-a-number")
    assert bad.status_code == 400, bad.text[:200]
    assert bad.json()["error"]["details"]["reason"] == "invalid_phone"
    blank = await _invite("       ")
    assert blank.status_code == 400, blank.text[:200]
    assert blank.json()["error"]["details"]["reason"] == "invalid_phone"
    ghost = await api.post(
        f"/v1/host/events/{camp['event_id']}/options/eop_missing/phone-invites", headers=keyed(coach), json={"phone": fresh_phone(), "name": "Sam"}
    )
    assert ghost.status_code == 404, ghost.text[:200]
    parent = await world.player("Maya Chen")
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    [phone] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [parent["userId"]])
    direct = await _invite(phone["phone"], "Maya Chen")
    assert direct.status_code in (200, 201), direct.text[:300]
    assert direct.json()["registrationId"] is not None
    again = await _invite(phone["phone"], "Maya Chen")
    assert again.status_code == 403, again.text[:200]
    assert again.json()["error"]["details"]["reason"] == "group_full"
    stranger = await world.player("Zed Shaw")
    [zphone] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [stranger["userId"]])
    await _db.db.query("UPDATE users SET find_by_phone = 'none' WHERE id = $1", [stranger["userId"]])
    silent = await _invite(zphone["phone"], "Zed Shaw")
    assert silent.status_code in (200, 201), silent.text[:300]
    assert silent.json()["registrationId"] is None and silent.json()["inviteId"] is None
    _ = teacher


async def test_phone_invite_to_match_holds_invite(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Ray")
    await people.pay_methods(api, coach)
    start = world.in_days(14)
    end = world.in_days(15)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Fall Open",
            "audience": "adults",
            "capacity": 300,
            "schedule": {"startDate": start, "endDate": end, "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()["options"][0]["id"]
    held = await api.post(
        f"/v1/host/events/{event_id}/options/{option_id}/phone-invites",
        headers=keyed(coach),
        json={"phone": fresh_phone(), "name": "Sam"},
    )
    assert held.status_code == 201, held.text[:200]
    assert held.json()["registrationId"] is None and held.json()["inviteId"] is not None
    _ = teacher


async def test_registration_remind_organizer_only(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Kay")
    await people.pay_methods(api, coach)
    camp = await people.make_camp(api, coach, ["venmo"], audience="adults")
    parent = await world.player("Maya Chen")
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    player = {"id": await people.player_id(parent["userId"])}
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(parent)),
        json={"optionId": camp["option_id"], "playerId": player["id"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    reg_id = signed.json()["registration"]["id"]
    reminded = await api.post(f"/v1/host/registrations/{reg_id}/remind", headers=keyed(coach), json={})
    assert reminded.status_code == 200, reminded.text[:300]
    assert reminded.json()["remindedAt"] is not None
    _, rival = await people.coach("Coach Zed")
    denied = await api.post(f"/v1/host/registrations/{reg_id}/remind", headers=keyed(rival), json={})
    assert denied.status_code == 404, denied.text[:200]
    _ = teacher
