import re

import httpx

from app.core import db as _db
from app.domains.bookings.service.calendar import series_calendar
from app.domains.notifications.service.ics import sessions_invite
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def test_coach_todo_lists_claim_waiting_unpaid_sendback(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    empty = await api.get("/v1/coach/todo", headers=await on_the_phone(teacher))
    assert empty.status_code == 200, empty.text[:200]
    assert empty.json() is None
    match = await help.series(teacher, title="Saturday Match Play", capacity=1, priceCents=3000, methods=["venmo", "cash"], startDate=world.in_days(3))
    sarah, _ = await help.player("Sarah Patel")
    sam, _ = await help.player("Sam Okafor")
    made = await help.book(api, sarah, match, method="venmo")
    await help.book(api, sam, match, method="cash")
    await help.soon(match)
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(sarah), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    juniors = await help.series(teacher, title="Junior Development", capacity=4, priceCents=3500, methods=["cash"], startDate=world.in_days(4))
    leo, _ = await help.player("Leo Kim")
    await help.book(api, leo, juniors, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [juniors])
    clinic = await help.series(teacher, title="Clinic", capacity=4, priceCents=3000, methods=["venmo"], startDate=world.in_days(6))
    maya, _ = await help.player("Maya Chen")
    paid = await help.book(api, maya, clinic, method="venmo")
    marked = await api.post(f"/v1/coach/bookings/{paid['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    cancelled = await api.post(f"/v1/bookings/{paid['booking']['id']}/cancel", headers=await on_the_phone(maya), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    todo = await api.get("/v1/coach/todo", headers=await on_the_phone(teacher))
    assert todo.status_code == 200, todo.text[:200]
    body = todo.json()
    assert body["title"] == f"To do · {len(body['rows'])}"
    texts = [(r["kind"], r["text"], r["actionLabel"]) for r in body["rows"]]
    assert ("claim", "Sarah Patel says they sent $30 by Venmo for Saturday Match Play", "Check") in texts
    assert ("waiting", "Sam Okafor is waiting for Saturday Match Play", "Admit") in texts
    assert any(k == "not_paid" and t.startswith("Leo Kim hasn’t paid for ") and t.endswith("· $35") for k, t, _ in texts)
    assert ("send_back", "Send Maya $30 back by Venmo", None) in texts
    assert next(r for r in body["rows"] if r["kind"] == "waiting")["href"] == f"/sessions/{match}"
    cards = (await api.get("/v1/todo", headers=await on_the_phone(teacher))).json()["cards"]
    assert not any(c["kind"] == "send_back" or c["id"].startswith("sendback:") for c in cards)
    claim = next(c for c in cards if c["kind"] == "claim")
    assert claim["text"].startswith("Sarah Patel says they paid $30 by Venmo for Saturday Match Play on ")
    assert claim["person"] == {"name": "Sarah", "photoUrl": None}
    assert next(c for c in cards if c["kind"] == "waiting")["person"] == {"name": "Sam", "photoUrl": None}
    attendance = next(c for c in cards if c["kind"] == "attendance")
    assert attendance["text"] == "Attendance for Junior Development isn't marked yet."
    assert attendance["person"] is None


async def test_parent_home_lists_camp_signup(api: httpx.AsyncClient) -> None:
    _teacher, headers = await _coach(api)
    start = world.in_days(10)
    end = world.in_days(11)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Fremont Open",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    ken, _ = await help.player("Ken Ito")
    [ken_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ken["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(ken),
        json={
            "optionId": option,
            "playerId": ken_player["id"],
            "entries": [{"playerId": ken_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    mine = await api.get("/v1/registrations", headers=await on_the_phone(ken))
    assert mine.status_code == 200, mine.text[:200]
    [row] = mine.json()["items"]
    assert row["event"]["title"] == "Fremont Open"
    assert row["statusText"] == "Signed up"


async def test_parent_home_groups_series_invites(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    start = world.in_days(3)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    first_id = None
    for session in sessions[:2]:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo["id"]})
        assert invited.status_code == 201, invited.text[:300]
        first_id = first_id or invited.json()["bookingId"]
    [n] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1 AND status = 'invited'", [created.json()["offering"]["id"]])
    assert n["n"] == 2
    mine = await api.get("/v1/bookings", headers=await on_the_phone(dave))
    assert mine.status_code == 200, mine.text[:200]
    groups = [row for row in mine.json()["items"] if row.get("inviteGroup")]
    assert len(groups) == 1
    assert groups[0]["id"] == first_id
    assert groups[0]["inviteGroup"]["count"] == 2
    assert groups[0]["inviteGroup"]["actionLabel"] == "Confirm"


async def test_series_calendar_links_every_booked_lesson(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    offering = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": world.in_days(3),
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert offering.status_code in (200, 201), offering.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    await help.make_client(api, teacher, dave)
    first = await help.book(api, dave, sessions[0]["id"], playerIds=[leo["id"]], method="cash")
    await help.book(api, dave, sessions[1]["id"], playerIds=[leo["id"]], method="cash")
    detail = await api.get(f"/v1/bookings/{first['bookings'][0]['id']}", headers=await on_the_phone(dave))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["calendarUrl"] == f"/api/bookings/{first['bookings'][0]['id']}/calendar"

    async def entries() -> list:
        [row] = await _db.db.query(
            'SELECT id, status, player_id AS "playerId", offering_id AS "offeringId" FROM bookings WHERE offering_id = $1 AND player_id = $2 LIMIT 1',
            [offering.json()["offering"]["id"], leo["id"]],
        )
        return await series_calendar(row)

    assert len(await entries()) == 2
    assert sessions_invite(await entries()).count("BEGIN:VEVENT") == 2
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [sessions[0]["id"]])
    again = await api.get(f"/v1/bookings/{first['bookings'][0]['id']}", headers=await on_the_phone(dave))
    assert again.status_code == 200, again.text[:200]
    assert again.json()["calendarUrl"] is None


async def test_mark_paid_tells_family_coach_got_it(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    match = await help.series(teacher, title="Saturday Match Play", capacity=4, priceCents=3000, methods=["venmo"], startDate=world.in_days(3))
    sarah, _ = await help.player("Sarah Patel")
    made = await help.book(api, sarah, match, method="venmo")
    await help.soon(match)
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(sarah), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    marked = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    [n] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'payment.received'", [sarah["userId"]])
    assert (n["title"], n["body"]) == ("Payment received: Saturday Match Play", "Alex got your $30 by Venmo for Saturday Match Play.")


async def test_family_cancelling_camp_notifies_both(api: httpx.AsyncClient) -> None:
    teacher, headers = await _coach(api)
    start = world.in_days(20)
    end = world.in_days(22)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": 20000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    ken, _ = await help.player("Ken Ito")
    [ken_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ken["userId"]])
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(ken),
        json={
            "optionId": option,
            "playerId": ken_player["id"],
            "entries": [{"playerId": ken_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    cancelled = await api.post(f"/v1/registrations/{signed.json()['registrations'][0]['id']}/cancel", headers=await on_the_phone(ken), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    notes = await _db.db.query("SELECT user_id AS uid, title, body FROM notifications WHERE kind = 'event.signup_cancelled'")
    by_user = {n["uid"]: n for n in notes}
    assert by_user[ken["userId"]]["title"] == "You cancelled your Junior Camp sign-up."
    assert by_user[teacher["userId"]]["title"] == "Ken Ito cancelled their Junior Camp sign-up"


async def test_money_summary_and_month_name_card_fee(api: httpx.AsyncClient) -> None:
    _teacher, headers = await _coach(api)
    summary = await api.get("/v1/coach/money/summary", headers=headers)
    assert summary.status_code == 200, summary.text[:200]
    assert summary.json()["feeLabel"] == "Vamoverse fee (2% of card payments)"
    month = await api.get(f"/v1/coach/money/months/{world.in_days(0)[0:7]}", headers=headers)
    assert month.status_code == 200, month.text[:200]
    assert month.json()["feeLabel"] == "Vamoverse fee (2% of card payments)"


async def test_booked_series_line_names_cancelled_date(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    start = world.in_days(3)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 3
    first_ids = []
    for session in sessions[:3]:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo["id"]})
        assert invited.status_code == 201, invited.text[:300]
        first_ids.append(invited.json()["bookingId"])
    accepted = await api.post(f"/v1/bookings/{first_ids[0]}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    rows = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at", [created.json()["offering"]["id"]]
    )
    cancelled = await api.post(f"/v1/bookings/{rows[1]['id']}/cancel", headers=await on_the_phone(dave), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    detail = await api.get(f"/v1/bookings/{first_ids[0]}", headers=await on_the_phone(dave))
    assert detail.status_code == 200, detail.text[:200]
    assert re.search(r"lessons booked · [A-Z][a-z]+days, .+ \([A-Z][a-z]{2} [0-9]{1,2} cancelled\) · \$90 each\.", detail.json()["summaryText"])


async def test_student_page_shows_cancelled_lesson_and_canceller(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach()
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    start = world.in_days(3)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [1],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    first_ids = []
    for session in sessions[:2]:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo["id"]})
        assert invited.status_code == 201, invited.text[:300]
        first_ids.append(invited.json()["bookingId"])
    accepted = await api.post(f"/v1/bookings/{first_ids[0]}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    rows = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at", [created.json()["offering"]["id"]]
    )
    cancelled = await api.post(f"/v1/bookings/{rows[1]['id']}/cancel", headers=await on_the_phone(dave), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    page = await api.get(f"/v1/coach/clients/{leo['id']}", headers=headers)
    assert page.status_code == 200, page.text[:200]
    coming = page.json()["comingUp"]["rows"]
    row = next(r for r in coming if r["bookingId"] == rows[1]["id"])
    assert row["statusLabel"] == "Cancelled by Dave"
    assert row["paymentText"] is None
    assert row["amountCents"] == 0
    assert row["markPaidConfirm"] is None
    privates = [r for r in coming if r["title"] == "Private lesson"]
    assert privates.index(row) == 1


async def test_camp_header_omits_zero_counts(api: httpx.AsyncClient) -> None:
    _teacher, headers = await _coach(api)
    start = world.in_days(20)
    end = world.in_days(22)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": 21500}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    ken, _ = await help.player("Ken Ito")
    [ken_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ken["userId"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(ken),
        json={
            "optionId": option,
            "playerId": ken_player["id"],
            "entries": [{"playerId": ken_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    view = await api.get(f"/v1/host/events/{event_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    assert view.json()["counts"]["text"] == "1 signed up · $215 not paid yet"


async def test_mark_not_paid_promises_no_reminders(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    clinic = await help.series(teacher, title="Clinic", capacity=4, priceCents=3000, methods=["cash"], startDate=world.in_days(6))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, clinic, method="cash")
    marked = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    seen = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher), params={"days": 30})
    assert seen.status_code == 200, seen.text[:200]
    [fix] = [row["fix"] for row in seen.json()["rows"] if (row.get("fix") or {}).get("target", {}).get("bookingId") == made["booking"]["id"]]
    assert re.fullmatch(r"Mark Maya Chen’s Clinic on .+ as not paid\? Maya Chen isn’t told now\.", fix["notPaidConfirm"])
