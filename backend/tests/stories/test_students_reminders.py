from datetime import datetime, timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.checkout import booking_checkout_url
from app.domains.bookings.service.owed import reminded_text
from app.domains.events.service.reminders import enqueue_registration_reminders
from app.domains.events.service.view_calc import draw_link_label
from app.domains.notifications.service.reminders import enqueue_reminders, starts_day_word
from app.shared import time as _time
from app.shared.time import zoned_parts
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _camp(api: httpx.AsyncClient, thead: dict, capacity: int = 10) -> dict:
    camp = await people.make_camp(
        api, thead, methods=["cash"], options=[{"label": "Whole week", "priceCents": 40000}], title="Junior Camp", audience="adults", capacity=capacity
    )
    return {"event": camp["event_id"], "option": camp["option_id"]}


async def _signup(api: httpx.AsyncClient, camp: dict, who: dict) -> dict:
    player_id = await people.player_id(who["userId"])
    made = await api.post(
        f"/v1/events/{camp['event']}/registrations",
        headers=keyed(await on_the_phone(who)),
        json={"optionId": camp["option"], "playerId": player_id, "photoConsent": True, "method": "cash"},
        timeout=120.0,
    )
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()["registration"]


async def _students(api: httpx.AsyncClient, thead: dict) -> list:
    response = await api.get("/v1/coach/clients", headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return response.json()["items"]


async def test_camp_signup_in_students_not_cohost(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    other, _ = await people.coach("Sam Okafor")
    camp = await _camp(api, thead)
    await database.query(
        "INSERT INTO event_hosts (id, event_id, user_id, role, status, invited_by_user_id) VALUES ('eho_cohost1', $1, $2, 'cohost', 'accepted', $3)",
        [camp["event"], other["userId"], teacher["userId"]],
    )
    leo, _ = await people.player("Leo Kim")
    signed = await _signup(api, camp, leo)
    assert (signed["status"], signed["paymentStatus"]) == ("confirmed", "due")
    [row] = await _students(api, thead)
    assert (row["playerName"], row["upcoming"], row["owedCents"]) == ("Leo Kim", 1, 40000)
    assert await _students(api, keyed(await on_the_phone(other))) == []
    paid = await api.post(
        f"/v1/host/registrations/{signed['id']}/mark-paid",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={},
        timeout=120.0,
    )
    assert paid.status_code == 200, paid.text[:200]
    [after] = await _students(api, thead)
    assert (after["upcoming"], after["owedCents"]) == (1, 0)


async def test_raising_capacity_offers_waitlist_with_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    camp = await _camp(api, thead, capacity=1)
    maya, _ = await people.player("Maya Chen")
    ava, _ = await people.player("Ava Chen")
    await _signup(api, camp, maya)
    waiting = await _signup(api, camp, ava)
    assert waiting["status"] == "waitlisted"
    updated = await api.patch(f"/v1/host/events/{camp['event']}", headers=thead, json={"capacity": 2}, timeout=120.0)
    assert updated.status_code == 200, updated.text[:200]
    check = await api.get(f"/v1/registrations/{waiting['id']}", headers=keyed(await on_the_phone(ava)), timeout=120.0)
    assert check.json()["registration"]["status"] == "invited"
    notes = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_offered'", [ava["userId"]])
    assert len(notes) == 1


async def test_reminded_text_on_money_roster_signup_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Clinic", capacity=1, priceCents=3500, methods=["cash"], audience="all")
    maya, _ = await people.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id, "method": "cash"}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    await people.shift(session_id, -3, 1)
    summary = await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)
    assert summary.json()["owed"][0]["remindedText"] is None
    assert (
        await api.post(
            "/v1/coach/money/reminders",
            headers={**thead, "Idempotency-Key": uuid4().hex},
            json={"bookingId": booked.json()["booking"]["id"]},
            timeout=120.0,
        )
    ).status_code == 200
    owed = (await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)).json()["owed"][0]
    assert owed["remindedText"] == "Reminded · just now"
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=thead, timeout=120.0)
    assert roster.json()["items"][0]["remindedText"] == "Reminded · just now"
    again = await api.post(
        "/v1/coach/money/reminders",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"bookingId": booked.json()["booking"]["id"]},
        timeout=120.0,
    )
    assert again.json()["error"]["details"]["reason"] == "already_reminded"
    assert again.json()["error"]["message"] == "You already reminded Maya about this payment."
    camp = await _camp(api, thead)
    leo, _ = await people.player("Leo Kim")
    reg = await _signup(api, camp, leo)
    assert (
        await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"registrationId": reg["id"]}, timeout=120.0)
    ).status_code == 200
    rows = await api.get(f"/v1/host/events/{camp['event']}/registrations", headers=thead, timeout=120.0)
    hit = next(r for r in rows.json()["items"] if r["registrationId"] == reg["id"])
    assert hit["remindedText"] == "Reminded · just now"
    events_owed = (await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)).json()["owedEvents"][0]
    assert events_owed["remindedText"] == "Reminded · just now"


async def test_day_before_body_carries_date(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, title="Junior clinic", capacity=4, priceCents=0, methods=[], audience="all")
    mia, _ = await people.player("Mia Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(mia), json={"sessionId": session_id}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    await people.shift(session_id, 5, 1)
    await enqueue_reminders(database)
    [row] = await database.query(
        'SELECT n.title, n.body, s.starts_at AS "startsAt", o.timezone AS tz FROM notifications n, sessions s JOIN offerings o ON o.id = s.offering_id'
        " WHERE n.user_id = $1 AND n.kind = 'reminder.24h' AND s.id = $2",
        [mia["userId"], session_id],
    )
    assert row["title"] == f"{starts_day_word(row['startsAt'], row['tz'])}: Junior clinic"


async def test_camp_payment_reminders_count_from_last_day(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    camp = await _camp(api, thead)
    leo, _ = await people.player("Leo Kim")
    reg = await _signup(api, camp, leo)
    await database.query(
        "UPDATE event_days SET starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' WHERE event_id = $1",
        [camp["event"]],
    )
    [day] = await database.query(
        'SELECT max(d.ends_at) AS "lastEndsAt", e.timezone AS tz FROM event_days d JOIN events e ON e.id = d.event_id'
        " WHERE d.event_id = $1 GROUP BY e.timezone",
        [camp["event"]],
    )
    parts = _time.zoned_parts(day["lastEndsAt"], day["tz"])
    day_after = _time.zoned_to_utc(_time.add_days(parts["date"], 1), "09:30", day["tz"])
    assert await enqueue_registration_reminders(database, day_after) == 1
    keys = await database.query("SELECT dedupe_key FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [leo["userId"]])
    assert [k["dedupe_key"] for k in keys] == [f"unpaid:{reg['id']}:1"]


async def test_coach_invite_confirm_by_moves_with_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]

    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(5),
            "startTime": "18:00",
            "durationMinutes": 60,
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code == 201, created.text[:300]
    body = created.json()
    [deadline] = await database.query(
        'SELECT b.offer_expires_at AS expires, s.starts_at AS "startsAt", o.timezone AS tz FROM bookings b JOIN sessions s ON s.id = b.session_id'
        " JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1",
        [body["booking"]["id"]],
    )
    assert (deadline["startsAt"] - deadline["expires"]).total_seconds() == 24 * 3600
    [invite] = await database.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'", [maya["userId"]])
    assert "Confirm by" in invite["body"] and "to keep the spot." in invite["body"]
    moved = await api.post(
        f"/v1/coach/sessions/{body['sessionId']}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"date": world.in_days(7)},
        timeout=120.0,
    )
    assert moved.status_code == 200, moved.text[:300]
    [later] = await database.query(
        'SELECT b.offer_expires_at AS expires, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1',
        [body["booking"]["id"]],
    )
    assert (later["startsAt"] - later["expires"]).total_seconds() == 24 * 3600
    assert later["expires"] > deadline["expires"]


async def test_reminder_times_use_event_timezone(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await database.query("UPDATE providers SET timezone = 'America/Chicago' WHERE id = $1", [teacher["providerId"]])
    camp = await _camp(api, thead)
    await database.query("UPDATE events SET timezone = 'America/Denver' WHERE id = $1", [camp["event"]])
    leo, _ = await people.player("Leo Kim")
    reg = await _signup(api, camp, leo)
    sent = await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"registrationId": reg["id"]}, timeout=120.0)
    assert sent.status_code == 200, sent.text[:300]
    want = reminded_text(datetime.fromisoformat(sent.json()["remindedAt"].replace("Z", "+00:00")), "America/Denver")
    owed = (await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)).json()["owedEvents"][0]
    assert owed["remindedText"] == want
    rows = await api.get(f"/v1/host/events/{camp['event']}/registrations", headers=thead, timeout=120.0)
    assert rows.json()["items"][0]["remindedText"] == want
    again = await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"registrationId": reg["id"]}, timeout=120.0)
    assert again.json()["error"]["message"] == "You already reminded Leo about this payment."


async def test_sent_claims_out_of_not_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    session_id = await people.series(teacher, title="Clinic", capacity=1, priceCents=6000, methods=["venmo"], audience="all")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id, "method": "venmo"}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    await people.shift(session_id, -2, 1)
    camp = await people.make_camp(
        api, thead, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}], title="Junior Camp", audience="adults", capacity=10
    )
    pid = await people.player_id(maya["userId"])
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(maya)),
        json={"optionId": camp["option_id"], "playerId": pid, "photoConsent": True, "method": "venmo"},
        timeout=120.0,
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [before] = await _students(api, thead)
    assert before["owedCents"] == 36000
    assert (
        await api.post(
            f"/v1/registrations/{signed.json()['registration']['id']}/mark-sent",
            headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
            json={"method": "venmo"},
            timeout=120.0,
        )
    ).status_code == 200
    [middle] = await _students(api, thead)
    assert middle["owedCents"] == 6000
    assert (
        await api.post(
            f"/v1/bookings/{booked.json()['booking']['id']}/mark-sent",
            headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
            json={"method": "venmo"},
            timeout=120.0,
        )
    ).status_code == 200
    [done] = await _students(api, thead)
    assert done["owedCents"] == 0
    assert (await api.get("/v1/coach/money/summary", headers=thead, timeout=120.0)).json()["owedCents"] == 0


async def test_confirm_by_never_after_start_refuses_started(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    code = (await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)).json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]

    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(5),
            "startTime": "18:00",
            "durationMinutes": 60,
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code == 201, created.text[:300]
    body = created.json()
    [tz] = await database.query("SELECT timezone AS tz FROM providers WHERE id = $1", [teacher["providerId"]])
    soon = zoned_parts(world.now_utc() + timedelta(minutes=15), tz["tz"])
    moved = await api.post(
        f"/v1/coach/sessions/{body['sessionId']}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"date": soon["date"], "startTime": soon["time"]},
        timeout=120.0,
    )
    assert moved.status_code == 200, moved.text[:300]
    [row] = await database.query(
        'SELECT b.offer_expires_at AS expires, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1',
        [body["booking"]["id"]],
    )
    assert row["expires"] <= row["startsAt"]
    await database.query(
        "UPDATE sessions SET starts_at = now() - interval '1 minute', ends_at = now() + interval '59 minutes' WHERE id = $1", [body["sessionId"]]
    )
    await database.query("UPDATE bookings SET offer_expires_at = now() + interval '1 hour' WHERE id = $1", [body["booking"]["id"]])
    accept = await api.post(
        f"/v1/bookings/{body['booking']['id']}/accept-invite",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"method": "cash"},
        timeout=120.0,
    )
    assert accept.status_code != 200
    assert accept.json()["error"]["details"]["reason"] == "lesson_started"
    try:
        await booking_checkout_url(database, body["booking"]["id"])
    except Exception as error:
        assert getattr(error, "reason", "") == "lesson_started"
    else:
        raise AssertionError("checkout allowed after start")


def test_draw_link_labels() -> None:
    assert [draw_link_label(s, True) for s in ("none", "draft", "published")] == ["Run the draw", "Finish the draw", "See the draw"]
    assert [draw_link_label(s, False) for s in ("none", "draft", "published")] == [None, None, "See the draw"]
