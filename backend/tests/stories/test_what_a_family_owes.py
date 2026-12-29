import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import coach_who_takes_cash


async def test_student_page_shows_paid_lesson(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    juniors = await help.series(
        teacher, title="Junior Development", capacity=4, priceCents=3500, methods=["cash"], audience="juniors", startDate=world.in_days(3)
    )
    made = await help.book(api, dave, juniors, playerIds=[leo["id"]], method="cash")
    booking_id = made["booking"]["id"]
    before = await api.get("/v1/coach/clients", headers=headers)
    assert before.status_code == 200, before.text[:200]
    [client] = [c for c in before.json()["items"] if c["playerId"] == leo["id"]]
    assert client["upcoming"] == 1
    assert client["upcomingText"] == "1 lesson"
    assert client["whoText"] == "Leo Kim · parent Dave Kim"
    marked = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    after = await api.get("/v1/coach/clients", headers=headers)
    assert after.status_code == 200, after.text[:200]
    [same] = [c for c in after.json()["items"] if c["playerId"] == leo["id"]]
    assert (same["upcoming"], same["upcomingText"]) == (1, "1 lesson")
    page = await api.get(f"/v1/coach/clients/{leo['id']}", headers=headers)
    assert page.status_code == 200, page.text[:200]
    assert page.json()["paid"] is None
    row = next(r for r in page.json()["comingUp"]["rows"] if r["bookingId"] == booking_id)
    assert row["paymentText"] == "Paid · Cash · $35"
    assert row["markPaidConfirm"] is None
    [session] = await _db.db.query("SELECT session_id AS id FROM bookings WHERE id = $1", [booking_id])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    later = await api.get(f"/v1/coach/clients/{leo['id']}", headers=headers)
    assert later.status_code == 200, later.text[:200]
    assert later.json()["paid"]["title"] == "Paid (last 90 days)"
    assert later.json()["paid"]["rows"][0]["bookingId"] == booking_id
    assert later.json()["paid"]["rows"][0]["title"] == "Junior Development"
    assert later.json()["paid"]["rows"][0]["text"] == "Paid · Cash · $35"


async def test_upcoming_lessons_owed_only_after_start(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Junior Development",
            "capacity": 4,
            "priceCents": 9000,
            "methods": ["venmo"],
            "audience": "all",
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(world.in_days(2))],
            "holidays": "keep",
            "endDate": world.in_days(16),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    maya, _ = await help.player("Maya Chen")
    first = await help.book(api, maya, sessions[0]["id"], method="venmo")
    await help.book(api, maya, sessions[1]["id"], method="venmo")
    summary = await api.get("/v1/coach/money/summary", headers=headers)
    assert summary.status_code == 200, summary.text[:200]
    assert summary.json()["owedCents"] == 0
    assert summary.json()["owed"] == []
    assert summary.json()["comingUp"]["title"] == "Coming up · 2 lessons · $180"
    assert summary.json()["comingUp"]["amountCents"] == 18000
    assert [r["actions"]["markPaid"] for r in summary.json()["comingUp"]["rows"]] == [True, True]
    clients = await api.get("/v1/coach/clients", headers=headers)
    assert clients.status_code == 200, clients.text[:200]
    assert clients.json()["items"][0]["owedCents"] == 0
    student = await api.get(f"/v1/coach/clients/{clients.json()['items'][0]['playerId']}", headers=headers)
    assert student.status_code == 200, student.text[:200]
    assert student.json()["notPaid"]["amountCents"] == 18000
    assert [(r["title"], r["amountCents"]) for r in student.json()["notPaid"]["rows"]] == [
        ("Junior Development", 9000),
        ("Junior Development", 9000),
    ]
    assert all(r["markPaidConfirm"] for r in student.json()["notPaid"]["rows"])
    assert student.json()["comingUp"]["title"] == "Coming up · 2 lessons · $180 not paid yet"
    assert student.json()["comingUp"]["amountCents"] == 18000
    assert [(r["paymentText"], r["markPaidConfirm"] is not None) for r in student.json()["comingUp"]["rows"]] == [
        ("$90 not paid yet", True),
        ("$90 not paid yet", True),
    ]
    remind = await api.post("/v1/coach/money/reminders", headers=headers, json={"bookingId": first["booking"]["id"]})
    assert remind.status_code == 200, remind.text[:200]
    assert remind.json()["nextAllowedAt"] is None
    roster = await api.get(f"/v1/coach/sessions/{sessions[0]['id']}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    assert roster.json()["items"][0]["canRemind"] is False
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [sessions[0]["id"]])
    later = await api.get("/v1/coach/money/summary", headers=headers)
    assert later.status_code == 200, later.text[:200]
    assert later.json()["owedCents"] == 9000
    assert later.json()["comingUp"]["title"] == "Coming up · 1 lesson · $90"
    student = await api.get(f"/v1/coach/clients/{clients.json()['items'][0]['playerId']}", headers=headers)
    assert student.status_code == 200, student.text[:200]
    assert student.json()["notPaid"]["amountCents"] == 18000


async def test_parent_to_pay_lists_items_and_total(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    others = await _db.db.query("SELECT id FROM bookings WHERE booked_by_user_id = $1 AND payment_status = 'due'", [dave["userId"]])
    for other in others:
        seed_paid = await api.post(f"/v1/coach/bookings/{other['id']}/mark-paid", headers=headers, json={"method": "cash"})
        assert seed_paid.status_code == 200, seed_paid.text[:200]
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Junior Development",
            "capacity": 4,
            "priceCents": 3500,
            "methods": ["venmo"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(start)],
            "holidays": "keep",
            "endDate": world.in_days(16),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    await help.book(api, dave, sessions[0]["id"], playerIds=[leo["id"]], method="venmo")
    await help.book(api, dave, sessions[1]["id"], playerIds=[leo["id"]], method="venmo")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [sessions[0]["id"]])
    to_pay = await api.get("/v1/payments/to-pay", headers=await on_the_phone(dave))
    assert to_pay.status_code == 200, to_pay.text[:200]
    assert to_pay.json()["title"] == "To pay · 2 items · $70"
    assert to_pay.json()["totalCents"] == 7000
    assert to_pay.json()["count"] == 2
    assert [(i["playerName"], i["title"], i["amountText"]) for i in to_pay.json()["items"]] == [
        ("Leo Kim", "Junior Development", "$35"),
        ("Leo Kim", "Junior Development", "$35"),
    ]
    assert to_pay.json()["items"][0]["howText"] == "Pay Alex by Venmo"
    assert re.fullmatch(r"Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}", to_pay.json()["items"][0]["dueText"])
    assert re.fullmatch(r"Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}", to_pay.json()["items"][1]["dueText"])
    sam, _ = await help.player("Sam Okafor")
    empty = await api.get("/v1/payments/to-pay", headers=await on_the_phone(sam))
    assert empty.status_code == 200, empty.text[:200]
    assert empty.json() is None


async def test_money_month_counts_paid_outside_and_names_payer(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 6,
            "priceCents": 4000,
            "methods": ["cash", "venmo"],
            "audience": "all",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(start)],
            "holidays": "keep",
            "endDate": world.in_days(16),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    sessions = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    assert len(sessions) >= 2
    for name in ("Ann Lee", "Bea Lee", "Cy Lee", "Dee Lee"):
        person, _ = await help.player(name)
        made = await help.book(api, person, sessions[0]["id"], method="venmo")
        await help.soon(sessions[0]["id"])
        marked = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=headers, json={"method": "venmo"})
        assert marked.status_code == 200, marked.text[:200]
    month = await api.get(f"/v1/coach/money/months/{world.in_days(0)[0:7]}", headers=headers)
    assert month.status_code == 200, month.text[:200]
    assert month.json()["monthText"].endswith(" · 4 paid by cash, Venmo or Zelle: $160")
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    leo_made = await help.book(api, dave, sessions[1]["id"], playerIds=[leo["id"]], method="venmo")
    marked = await api.post(f"/v1/coach/bookings/{leo_made['booking']['id']}/mark-paid", headers=headers, json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    cancelled = await api.post(f"/v1/bookings/{leo_made['booking']['id']}/cancel", headers=headers, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    summary = await api.get("/v1/coach/money/summary", headers=headers)
    assert summary.status_code == 200, summary.text[:200]
    row = next(r for r in summary.json()["toRefund"] if r["bookingId"] == leo_made["booking"]["id"])
    assert row["reasonText"] == "Removed by you · $40 to send back by Venmo"
    [told] = await _db.db.query(
        "SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly' ORDER BY created_at DESC LIMIT 1", [teacher["userId"]]
    )
    assert "Dave Kim paid you by Venmo. Send Dave $40 back." in told["body"]
    student = await api.get(f"/v1/coach/clients/{leo['id']}", headers=headers)
    assert student.status_code == 200, student.text[:200]
    assert student.json()["paid"]["rows"][0]["text"] == "Paid · Venmo · $40 · Removed, $40 to send back"
    sent = await api.post(f"/v1/coach/bookings/{leo_made['booking']['id']}/refund-sent", headers=headers, json={})
    assert sent.status_code in (200, 201), sent.text[:200]
    again = await api.get(f"/v1/coach/clients/{leo['id']}", headers=headers)
    assert again.status_code == 200, again.text[:200]
    assert again.json()["paid"]["rows"][0]["text"] == "Paid · Venmo · $40 · Removed · Sent back"


async def test_no_show_cash_fee_owed_by_policy(api: httpx.AsyncClient) -> None:
    for pct, owed in ((0, 0), (25, 1000), (100, 4000)):
        teacher, headers = await coach_who_takes_cash(api)
        await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": pct})
        solo = await help.series(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["cash"], startDate=world.in_days(3))
        maya, _ = await help.player("Maya Chen")
        made = await help.book(api, maya, solo, method="cash")
        await help.soon(solo)
        await help.started(solo)
        marked = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=headers, json={"outcome": "no_show"})
        assert marked.status_code in (200, 201), marked.text[:200]
        roster = await api.get(f"/v1/coach/sessions/{solo}/roster", headers=headers)
        assert roster.status_code == 200, roster.text[:200]
        assert roster.json()["items"][0]["owedCents"] == owed
        assert roster.json()["items"][0]["paymentStatus"] == ("due" if owed else "waived")
        summary = await api.get("/v1/coach/money/summary", headers=headers)
        assert summary.status_code == 200, summary.text[:200]
        found = next((o for o in summary.json()["owed"] if o["bookingId"] == made["booking"]["id"]), None)
        assert (found["amountCents"] if found else 0) == owed
