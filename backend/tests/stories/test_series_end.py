import datetime
import re

import httpx

from app.core import db as _db
from app.domains.schedule.service.start_times import start_on
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import coach_who_takes_cash, student_series


async def test_stop_cancels_every_booked_lesson_with_one_message(api: httpx.AsyncClient) -> None:
    teacher, headers = await help.coach("Coach Alex")
    await help.pay_methods(api, headers)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    [offering] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1 AND status = 'invited'", [offering_id])
    n = offering["n"]
    assert n >= 2
    preview = await api.get(f"/v1/coach/offerings/{offering_id}/stop-preview", headers=headers)
    assert preview.status_code == 200, preview.text[:200]
    assert preview.json()["title"] == "Stop Leo’s Monday lessons?"
    assert preview.json()["bookedCount"] == 0
    assert preview.json()["cancelLabel"] == "Withdraw them and stop"
    assert preview.json()["keepLabel"] is None
    assert preview.json()["body"] == f"{n} invitations Dave hasn’t confirmed yet will be withdrawn. Withdraw them and stop?"
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": False, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    marked = await api.post(f"/v1/coach/bookings/{first_id}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    before = (await _db.db.query("SELECT 1 FROM notifications WHERE user_id = $1", [dave["userId"]])).__len__()
    done = await api.post(f"/v1/coach/offerings/{offering_id}/stop", headers=headers, json={"cancelBooked": True})
    assert done.status_code in (200, 201), done.text[:200]
    assert done.json()["message"] == f"Stopped. {n} lessons cancelled; Dave Kim was told."
    assert await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering_id]) == []
    sent = await _db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1 ORDER BY created_at OFFSET $2", [dave["userId"], before])
    assert len(sent) == 1
    assert sent[0]["kind"] == "session.cancelled"
    assert sent[0]["title"] == "Private lesson with Coach Alex has stopped."
    assert re.fullmatch(
        rf"Leo’s lesson on [A-Z][a-z]{{2}}, [A-Z][a-z]{{2}} [0-9]{{1,2}} is cancelled\. "
        rf"The {n - 1} invitations for .+ are withdrawn\. Coach sends \$90 back in cash\.",
        sent[0]["body"],
    )
    assert await _db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1", [first_id]) == [{"cents": 9000}]


async def test_stop_keeps_confirmed_withdraws_invites(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": False, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    done = await api.post(f"/v1/coach/offerings/{offering_id}/stop", headers=headers, json={"cancelBooked": False})
    assert done.status_code in (200, 201), done.text[:200]
    assert done.json()["message"] == "Stopped. 1 booked lesson stays on your schedule."
    assert len(await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering_id])) == 1
    plain = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Tuesday Clinic",
            "capacity": 4,
            "priceCents": 3000,
            "methods": ["cash"],
            "audience": "all",
            "startDate": world.in_days(4),
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(world.in_days(4))],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
        },
    )
    assert plain.status_code in (200, 201), plain.text[:300]
    plain_id = plain.json()["offering"]["id"]
    preview = await api.get(f"/v1/coach/offerings/{plain_id}/stop-preview", headers=headers)
    assert preview.status_code == 200, preview.text[:200]
    assert preview.json()["title"] == "Stop Tuesday Clinic?"
    assert preview.json()["bookedCount"] == 0
    assert preview.json()["cancelLabel"] is None
    assert preview.json()["keepLabel"] == "Stop"
    stopped = await api.post(f"/v1/coach/offerings/{plain_id}/stop", headers=headers, json={})
    assert stopped.status_code in (200, 201), stopped.text[:200]
    assert stopped.json()["message"] == "Stopped."


async def test_student_series_status_counts_confirmed(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    [offering] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1 AND status = 'invited'", [offering_id])
    n = offering["n"]
    view = await api.get(f"/v1/coach/offerings/{offering_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    assert view.json()["statusText"] == "Leo Kim · not confirmed"
    assert view.json()["inviteText"] == "Invitation sent to Dave Kim · not confirmed yet"
    assert view.json()["upcomingTitle"] == f"{n} lessons"
    assert len(view.json()["upcoming"]) == n
    assert view.json()["upcoming"][0]["whoText"] == "Leo Kim · invited · not confirmed yet"
    assert view.json()["upcoming"][0]["statusLabel"] == "Invited · not confirmed yet"
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": False, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    again = await api.get(f"/v1/coach/offerings/{offering_id}", headers=headers)
    assert again.status_code == 200, again.text[:200]
    assert again.json()["statusText"] == f"Leo Kim · 1 of {n} confirmed"


async def test_stop_cancels_declined_only_dates_and_hides_them(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    declined = await api.post(f"/v1/bookings/{first_id}/decline-invite", headers=await on_the_phone(dave), json={})
    assert declined.status_code in (200, 201), declined.text[:200]
    done = await api.post(f"/v1/coach/offerings/{offering_id}/stop", headers=headers, json={"cancelBooked": False})
    assert done.status_code in (200, 201), done.text[:200]
    [first] = await _db.db.query(
        'SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1',
        [offering_id],
    )
    [status] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [first["sessionId"]])
    assert status["status"] == "cancelled"
    days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": world.in_days(-1), "to": world.in_days(10)})
    assert days.status_code == 200, days.text[:200]
    links = [(i.get("link") or {}).get("sessionId") for d in days.json()["days"] for i in d["items"]]
    assert first["sessionId"] not in links
    day = next(d for d in days.json()["days"] if d["date"] == world.in_days(2))
    assert day["canAdd"] is True


async def test_cancelled_series_date_listed_as_gap(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 4,
            "priceCents": 3000,
            "methods": ["cash"],
            "audience": "all",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(start)],
            "holidays": "keep",
            "endDate": world.in_days(23),
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    offering_id = created.json()["offering"]["id"]
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert len(sessions) >= 2
    cancelled = await api.post(f"/v1/coach/sessions/{sessions[1]['id']}/cancel", headers=headers, json={"reasonKey": "weather"})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    view = await api.get(f"/v1/coach/offerings/{offering_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    assert len(view.json()["gaps"]) == 1
    assert re.fullmatch(r"[A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} · cancelled", view.json()["gaps"][0]["text"])
    assert len(view.json()["upcoming"]) == len(sessions) - 1


async def test_all_cancelled_series_shows_empty_dates(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    [offering] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1", [offering_id])
    n = offering["n"]
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    cancelled = await api.post(f"/v1/bookings/{first_id}/cancel", headers=await on_the_phone(dave), json={"allInSeries": True})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    view = await api.get(f"/v1/coach/offerings/{offering_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    assert view.json()["upcoming"][0]["whoText"] == "Leo cancelled"
    assert view.json()["emptyDates"] == {
        "count": n,
        "label": f"Remove the {n} empty dates",
        "confirm": f"Remove the {n} dates no one is booked for? They come off your schedule.",
    }
    days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": world.in_days(-1), "to": world.in_days(10)})
    assert days.status_code == 200, days.text[:200]
    assert "Leo cancelled" in [i["who"] for d in days.json()["days"] for i in d["items"]]
    removed = await api.post(f"/v1/coach/offerings/{offering_id}/remove-empty-dates", headers=headers, json={})
    assert removed.status_code in (200, 201), removed.text[:200]
    assert removed.json()["message"] == f"Removed {n} empty dates."
    after = await api.get(f"/v1/coach/offerings/{offering_id}", headers=headers)
    assert after.status_code == 200, after.text[:200]
    assert (len(after.json()["upcoming"]), len(after.json()["gaps"]), after.json()["emptyDates"]) == (0, 0, None)


async def test_invite_prefers_method_from_same_series(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    start = world.in_days(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash", "venmo"],
            "audience": "juniors",
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(start)],
            "holidays": "keep",
            "endDate": world.in_days(30),
            "allowOverlap": True,
            "visibility": "invite",
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    offering_id = created.json()["offering"]["id"]
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    assert len(sessions) >= 2
    first_ids = []
    for session in sessions[:2]:
        invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=headers, json={"playerId": leo["id"]})
        assert invited.status_code == 201, invited.text[:300]
        first_ids.append(invited.json()["bookingId"])
    accepted = await api.post(f"/v1/bookings/{first_ids[0]}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": False, "method": "venmo"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    second = await api.get(f"/v1/bookings/{first_ids[1]}", headers=await on_the_phone(dave))
    assert second.status_code == 200, second.text[:200]
    assert second.json()["invite"]["preferredMethod"] == "venmo"


async def test_late_day_suggests_usual_or_first_free_hour(api: httpx.AsyncClient) -> None:
    la = "America/Los_Angeles"
    now = datetime.datetime(2026, 11, 30, 3, 40, tzinfo=datetime.UTC)
    late = [{"startsAt": ttime.zoned_to_utc("2026-12-01", "21:00", la), "endsAt": ttime.zoned_to_utc("2026-12-01", "22:00", la)}]
    assert start_on("2026-12-01", la, now, late) == {"date": "2026-12-01", "time": "18:00"}
    assert start_on("2026-12-01", la, now, late, "21:00") == {"date": "2026-12-01", "time": "07:00"}
    full = [
        {"startsAt": ttime.zoned_to_utc("2026-12-01", f"{7 + i:02d}:00", la), "endsAt": ttime.zoned_to_utc("2026-12-01", f"{8 + i:02d}:00", la)}
        for i in range(15)
    ]
    assert start_on("2026-12-01", la, now, full) is None
    assert start_on("2026-11-29", la, datetime.datetime(2026, 11, 30, 6, 30, tzinfo=datetime.UTC), []) is None


async def test_busy_coach_slot_not_offered(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    day = world.in_days(3)
    group = await help.series(teacher, title="Group", capacity=4, priceCents=3000, methods=["cash"], startDate=day, startTime="17:00")
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Open slot",
            "capacity": 1,
            "priceCents": 3000,
            "methods": ["cash"],
            "audience": "all",
            "startDate": day,
            "startTime": "17:00",
            "durationMinutes": 60,
            "allowOverlap": True,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    [slot] = await _db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [created.json()["offering"]["id"]]
    )
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, group, method="cash")
    sam, _ = await help.player("Sam Okafor")
    view = await api.get(f"/v1/sessions/{slot['id']}", headers=await on_the_phone(sam))
    assert view.status_code == 200, view.text[:200]
    assert view.json()["bookable"] is False
    assert view.json()["busyText"] == "Alex isn’t free then. Pick another time."
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    page = await api.get(f"/v1/coaches/{found['slug']}/schedule", headers=await on_the_phone(sam))
    assert page.status_code == 200, page.text[:200]
    assert slot["id"] not in [s["id"] for s in page.json()["sessions"]]
