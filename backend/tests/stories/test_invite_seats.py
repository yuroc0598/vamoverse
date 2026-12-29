import asyncio

import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _connect(person, teacher) -> None:
    asked = await request_connection(_db.db, person, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])


async def _coach_session(api: httpx.AsyncClient, session_id: str, coach) -> dict:
    view = await api.get(f"/v1/coach/sessions/{session_id}", headers=coach)
    assert view.status_code == 200, view.text[:300]
    return view.json()


async def _clone_invite(from_id: str, to_id: str, player_id: str, player_name: str, booked_by: str) -> None:
    [row] = await _db.db.query("SELECT * FROM bookings WHERE id = $1", [from_id])
    cols = [c for c in row if c not in ("id", "player_id", "player_name", "booked_by_user_id")]
    quoted = ", ".join(f'"{c}"' for c in cols)
    await _db.db.query(
        f"INSERT INTO bookings (id, player_id, player_name, booked_by_user_id, {quoted}) SELECT $1, $2, $3, $4, {quoted} FROM bookings WHERE id = $5",
        [to_id, player_id, player_name, booked_by, from_id],
    )


async def test_accepting_the_only_invite_fills_the_first_seat(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["cash"], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    coach = await on_the_phone(teacher)
    player = {"id": await people.player_id(parent["userId"])}
    made = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=keyed(coach), json={"playerId": player["id"]})
    assert made.status_code == 201, made.text[:300]
    accepted = await api.post(
        f"/v1/bookings/{made.json()['bookingId']}/accept-invite", headers=await on_the_phone(parent), json={"allInSeries": False, "method": "cash"}
    )
    assert accepted.status_code == 200, accepted.text[:300]
    view = await _coach_session(api, session["id"], coach)
    assert view["seatsTaken"] == 1


async def test_concurrent_accepts_confirm_one_and_waitlist_the_other(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["cash"], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    coach = await on_the_phone(teacher)
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    for person, day in ((maya, 6), (sam, 7)):
        await _connect(person, teacher)
        await people.make_client(api, teacher, person, startDate=world.in_days(day))
    mpid = {"id": await people.player_id(maya["userId"])}
    spid = {"id": await people.player_id(sam["userId"])}
    first = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=keyed(coach), json={"playerId": mpid["id"]})
    assert first.status_code == 201, first.text[:300]
    await _clone_invite(first.json()["bookingId"], "bkg_race_b", spid["id"], "Sam Okafor", sam["userId"])
    ra, rb = await asyncio.gather(
        api.post(f"/v1/bookings/{first.json()['bookingId']}/accept-invite", headers=await on_the_phone(maya), json={"allInSeries": False, "method": "cash"}),
        api.post("/v1/bookings/bkg_race_b/accept-invite", headers=await on_the_phone(sam), json={"allInSeries": False, "method": "cash"}),
    )
    assert sorted([ra.status_code, rb.status_code]) == [200, 409]
    lost = ra if ra.status_code == 409 else rb
    assert lost.json()["error"]["message"] == "This lesson just filled up"
    assert refusal(lost) == (409, "conflict", "session_full"), lost.text[:300]
    states = await _db.db.query("SELECT status FROM bookings WHERE id = ANY($1) ORDER BY id", [[first.json()["bookingId"], "bkg_race_b"]])
    assert sorted(s["status"] for s in states) == ["confirmed", "waitlisted"]
    view = await _coach_session(api, session["id"], coach)
    assert view["seatsTaken"] == 1


async def test_accept_into_a_full_session_waitlists_and_refunds_card(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Coach Lee")
    await people.pay_methods(api, coach)
    await people.connect_card(api, teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=4000, methods=["venmo", "card"], audience="adults", cardTiming="at_booking")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    for person, day in ((maya, 6), (sam, 7)):
        await people.make_client(api, teacher, person, startDate=world.in_days(day))
    mpid = {"id": await people.player_id(maya["userId"])}
    spid = {"id": await people.player_id(sam["userId"])}
    first = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=keyed(await on_the_phone(teacher)), json={"playerId": mpid["id"]})
    assert first.status_code == 201, first.text[:300]
    claimed = await api.post(
        f"/v1/bookings/{first.json()['bookingId']}/accept-invite", headers=await on_the_phone(maya), json={"allInSeries": False, "method": "venmo"}
    )
    assert claimed.status_code == 200, claimed.text[:300]
    await _clone_invite(first.json()["bookingId"], "bkg_full_b", spid["id"], "Sam Okafor", sam["userId"])
    await _db.db.query("UPDATE bookings SET status = 'invited', offer_expires_at = now() + interval '1 hour' WHERE id = 'bkg_full_b'")
    await _db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ('pay_full_b', $1, $2, 'booking', 'bkg_full_b', 4000, 'off_session', 'succeeded', 'dev', 'pay_full_b')",
        [teacher["providerId"], sam["userId"]],
    )
    await _db.db.query("UPDATE bookings SET payment_status = 'paid' WHERE id = 'bkg_full_b'")
    late = await api.post("/v1/bookings/bkg_full_b/accept-invite", headers=await on_the_phone(sam), json={"allInSeries": False, "method": "card"})
    assert late.status_code == 409, late.text[:300]
    assert late.json()["error"]["message"] == "This lesson just filled up"
    [row] = await _db.db.query("SELECT status, payment_status AS ps FROM bookings WHERE id = 'bkg_full_b'")
    assert (row["status"], row["ps"]) == ("waitlisted", "refunded")
    [pay] = await _db.db.query("SELECT refund_requested_cents AS req FROM payments WHERE id = 'pay_full_b'")
    assert pay["req"] == 4000
    view = await _coach_session(api, session["id"], await on_the_phone(teacher))
    assert view["seatsTaken"] == 1


async def test_coach_session_shows_adult_invitee_fields(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    coach = await on_the_phone(teacher)
    maya = await world.player("Maya Chen")
    await _connect(maya, teacher)
    player = {"id": await people.player_id(maya["userId"])}
    created = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(10),
            "startTime": "19:00",
            "durationMinutes": 60,
            "forPlayerId": player["id"],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [created.json()["offering"]["id"]])
    view = await _coach_session(api, session["id"], coach)
    assert view["isInvite"] is True
    assert len(view["invitees"]) == 1
    assert view["invitees"][0]["name"] == "Maya"
    assert view["invitees"][0]["kid"] is None
    assert view["invitees"][0]["phone"] is None
    assert view["invitees"][0]["bookingId"]
    cancelled = await api.post(f"/v1/bookings/{view['invitees'][0]['bookingId']}/cancel", headers=keyed(coach), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    gone = await _coach_session(api, session["id"], coach)
    assert gone["isInvite"] is False
    assert gone["invitees"] == []


async def test_coach_session_shows_kid_invitee_fields(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    dave = await world.player("Dave Kim")
    leo = await world.junior(dave, "Leo Kim", int(world.today()[:4]) - 10)
    await _connect(dave, teacher)
    created = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": world.in_days(10),
            "startTime": "16:00",
            "durationMinutes": 60,
            "forPlayerId": leo["id"],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [created.json()["offering"]["id"]])
    view = await _coach_session(api, session["id"], coach)
    assert view["isInvite"] is True
    assert view["invitees"][0]["name"] == "Dave"
    assert view["invitees"][0]["kid"] == "Leo"
    assert view["invitees"][0]["phone"] is None


async def test_coach_session_shows_phone_invite_and_calendar_carries_it(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    coach = await on_the_phone(teacher)
    created = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(10),
            "startTime": "19:00",
            "durationMinutes": 60,
            "forPhone": "+14155550188",
            "forName": "Jo Park",
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [created.json()["offering"]["id"]])
    view = await _coach_session(api, session["id"], coach)
    assert view["isInvite"] is True
    assert len(view["invitees"]) == 1
    assert view["invitees"][0]["bookingId"] is None
    assert view["invitees"][0]["phone"] == "(415) 555-0188"
    assert view["invitees"][0]["inviteId"]
    listed = await api.get("/v1/calendar", headers=coach, params={"from": world.in_days(9), "to": world.in_days(12)})
    assert listed.status_code == 200, listed.text[:300]
    [row] = [i for i in listed.json()["items"] if i["link"]["sessionId"] == session["id"]]
    assert row["isInvite"] is True
    assert row["invitees"][0]["phone"] == "(415) 555-0188"


async def test_phone_invited_private_loses_to_overlap(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    coach = await on_the_phone(teacher)
    first = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 8000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "17:45",
            "durationMinutes": 90,
            "holidays": "keep",
        },
    )
    assert first.status_code in (200, 201), first.text[:300]
    clash = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 8000,
            "methods": ["cash"],
            "startDate": world.in_days(4),
            "startTime": "18:00",
            "durationMinutes": 90,
            "holidays": "keep",
            "forPhone": "+14155550199",
            "forName": "Sammy",
        },
    )
    assert refusal(clash) == (409, "conflict", "overlap_empty"), clash.text[:300]


async def test_group_create_with_for_phone_is_rejected_first(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Lee")
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Parent")
    kid = await world.junior(parent, "Maya", int(world.today()[:4]) - 11)
    group = {
        "kind": "group",
        "title": "Junior Group",
        "capacity": 6,
        "priceCents": 800,
        "methods": ["cash"],
        "startDate": world.in_days(4),
        "startTime": "17:45",
        "durationMinutes": 90,
        "holidays": "keep",
    }
    both = await api.post("/v1/coach/offerings", headers=keyed(coach), json={**group, "forPlayerId": kid["id"], "forPhone": "+14155550199", "forName": "Sammy"})
    assert refusal(both) == (400, "bad_request", "for_one_person"), both.text[:300]
    phone = await api.post("/v1/coach/offerings", headers=keyed(coach), json={**group, "forPhone": "+14155550199", "forName": "Sammy"})
    assert refusal(phone) == (400, "bad_request", "student_kind"), phone.text[:300]
    bare = await api.post("/v1/coach/offerings", headers=keyed(coach), json=group)
    assert bare.status_code in (200, 201), bare.text[:300]
