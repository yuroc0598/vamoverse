import datetime
import re
import zoneinfo

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import coach_who_takes_cash, student_series


async def test_no_show_keeps_spot_and_names_fee_policy(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": 100})
    juniors = await help.series(teacher, title="Junior Development", capacity=4, priceCents=3500, methods=["cash"], audience="all", startDate=world.in_days(3))
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    await help.book(api, dave, juniors, playerIds=[leo["id"]], method="cash")
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, juniors, method="cash")
    await api.patch("/v1/coach/settings", headers=headers, json={"noShowFeePct": 25})
    sam, _ = await help.player("Sam Okafor")
    await help.book(api, sam, juniors, method="cash")
    await help.soon(juniors)
    await help.started(juniors)
    roster = await api.get(f"/v1/coach/sessions/{juniors}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    by_name = {r["playerName"]: r for r in roster.json()["items"]}
    assert by_name["Leo Kim"]["noShowConfirm"] == "Mark Leo Kim as a no-show? Dave Kim still pays your $35 no-show fee in cash, and Dave will be told."
    assert by_name["Maya Chen"]["noShowConfirm"] == "Mark Maya Chen as a no-show? Maya Chen still pays your $35 no-show fee in cash, and Maya will be told."
    assert by_name["Sam Okafor"]["noShowConfirm"] == (
        "Mark Sam Okafor as a no-show? Sam Okafor still pays your $8.75 no-show fee in cash, and Sam will be told."
    )
    marked = await api.put(f"/v1/coach/bookings/{made['booking']['id']}/attendance", headers=headers, json={"outcome": "no_show"})
    assert marked.status_code in (200, 201), marked.text[:200]
    detail = await api.get(f"/v1/coach/sessions/{juniors}", headers=headers)
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["seatsTaken"] == 3


async def test_cancel_and_rainout_confirms_follow_money(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    morning = await help.series(teacher, title="Morning", capacity=3, priceCents=3000, methods=["cash", "venmo"], startDate=world.in_days(3), startTime="08:00")
    evening = await help.series(teacher, title="Evening", capacity=3, priceCents=3000, methods=["cash", "venmo"], startDate=world.in_days(3), startTime="18:00")
    sarah, _ = await help.player("Sarah Patel")
    sam, _ = await help.player("Sam Okafor")
    maya, _ = await help.player("Maya Chen")
    await help.book(api, sarah, morning, method="cash")
    await help.book(api, sam, morning, method="cash")
    paid = await help.book(api, maya, evening, method="venmo")
    await help.soon(morning)
    await help.soon(evening)
    marked = await api.post(f"/v1/coach/bookings/{paid['booking']['id']}/mark-paid", headers=headers, json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    one = await api.get(f"/v1/coach/sessions/{morning}", headers=headers)
    assert one.status_code == 200, one.text[:200]
    la = datetime.datetime.fromisoformat(one.json()["startsAt"].replace("Z", "+00:00")).astimezone(zoneinfo.ZoneInfo("America/Los_Angeles"))
    date = la.strftime("%a, %b %-d")
    assert one.json()["cancelConfirm"] == f"Cancel Morning on {date}? No one has paid yet, so there’s nothing to refund. 2 players will be told."
    assert one.json()["rainOutConfirm"] == (
        f"Cancel both lessons on {date}? Maya Chen gets $30 back. You send it by Venmo. "
        "Sarah Patel and Sam Okafor haven’t paid, so there’s nothing to refund for them. 3 players will be told."
    )


async def test_cancel_counts_told_and_calendar_keeps_name(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    created = await api.post(
        "/v1/coach/offerings",
        headers=headers,
        json={
            "kind": "private",
            "title": "Private",
            "capacity": 1,
            "priceCents": 4000,
            "methods": ["cash", "venmo"],
            "audience": "all",
            "startDate": world.in_days(2),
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
    solo = sessions[0]["id"]
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, solo, method="cash")
    await help.soon(solo)
    done = await api.post(f"/v1/coach/sessions/{solo}/cancel", headers=headers, json={"reasonKey": "weather"})
    assert done.status_code in (200, 201), done.text[:200]
    assert done.json()["message"] == "Cancelled 1 lesson. 1 player was told."
    days = await api.get("/v1/coach/calendar/days", headers=headers, params={"from": world.in_days(-1), "to": world.in_days(5)})
    assert days.status_code == 200, days.text[:200]
    items = [i for d in days.json()["days"] for i in d["items"] if (i.get("link") or {}).get("sessionId") == solo]
    assert len(items) == 1
    assert items[0]["who"] == "Maya Chen"
    assert items[0]["statusLabel"] == "Cancelled"
    assert items[0]["cancelled"] is True


async def test_rainout_groups_unpaid_and_states_money(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    day = world.in_days(3)
    morning = await help.series(teacher, title="Morning", capacity=3, priceCents=3000, methods=["cash", "venmo"], startDate=day, startTime="08:00")
    evening = await help.series(teacher, title="Evening", capacity=3, priceCents=3000, methods=["cash", "venmo"], startDate=day, startTime="18:00")
    sarah, _ = await help.player("Sarah Patel")
    sam, _ = await help.player("Sam Okafor")
    maya, _ = await help.player("Maya Chen")
    await help.book(api, sarah, morning, method="cash")
    await help.book(api, sam, morning, method="cash")
    paid = await help.book(api, maya, evening, method="venmo")
    await help.soon(morning)
    await help.soon(evening)
    marked = await api.post(f"/v1/coach/bookings/{paid['booking']['id']}/mark-paid", headers=headers, json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    detail = await api.get(f"/v1/coach/sessions/{morning}", headers=headers)
    assert detail.status_code == 200, detail.text[:200]
    la = datetime.datetime.fromisoformat(detail.json()["startsAt"].replace("Z", "+00:00")).astimezone(zoneinfo.ZoneInfo("America/Los_Angeles"))
    date = la.strftime("%a, %b %-d")
    assert detail.json()["cancelConfirm"] == f"Cancel Morning on {date}? No one has paid yet, so there’s nothing to refund. 2 players will be told."
    assert detail.json()["rainOutConfirm"] == (
        f"Cancel both lessons on {date}? Maya Chen gets $30 back. You send it by Venmo. "
        "Sarah Patel and Sam Okafor haven’t paid, so there’s nothing to refund for them. 3 players will be told."
    )
    roster = await api.get(f"/v1/coach/sessions/{morning}/roster", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    assert next(r for r in roster.json()["items"] if r["playerName"] == "Sarah Patel")["removeConfirm"] == (
        "Remove Sarah Patel? Nothing was paid, so there’s nothing to refund. Sarah will be told."
    )
    evening_roster = await api.get(f"/v1/coach/sessions/{evening}/roster", headers=headers)
    assert evening_roster.status_code == 200, evening_roster.text[:200]
    assert evening_roster.json()["items"][0]["removeConfirm"] == "Remove Maya Chen? You’ll need to send Maya $30 back by Venmo. Maya will be told."


async def test_remove_and_family_cancel_name_money(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    await help.pay_methods(api, headers)
    clinic = await help.series(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["cash", "venmo"], audience="all", startDate=world.in_days(3))
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    paid = await help.book(api, dave, clinic, playerIds=[leo["id"]], method="venmo")
    marked = await api.post(f"/v1/coach/bookings/{paid['booking']['id']}/mark-paid", headers=headers, json={"method": "venmo"})
    assert marked.status_code == 200, marked.text[:200]
    maya, _ = await help.player("Maya Chen")
    unpaid = await help.book(api, maya, clinic, method="cash")
    unpaid_detail = await api.get(f"/v1/bookings/{unpaid['booking']['id']}", headers=await on_the_phone(maya))
    assert unpaid_detail.status_code == 200, unpaid_detail.text[:200]
    assert re.fullmatch(r"Cancel your lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\? No charge\.", unpaid_detail.json()["cancelConfirm"])
    paid_detail = await api.get(f"/v1/bookings/{paid['booking']['id']}", headers=await on_the_phone(dave))
    assert paid_detail.status_code == 200, paid_detail.text[:200]
    assert re.fullmatch(r"Cancel Leo’s lesson on .+\? Alex sends \$40 back by Venmo\.", paid_detail.json()["cancelConfirm"])
    removed_unpaid = await api.post(f"/v1/bookings/{unpaid['booking']['id']}/cancel", headers=headers, json={})
    assert removed_unpaid.status_code in (200, 201), removed_unpaid.text[:200]
    assert removed_unpaid.json()["message"] == "Maya Chen removed. Maya Chen was told."
    removed_paid = await api.post(f"/v1/bookings/{paid['booking']['id']}/cancel", headers=headers, json={})
    assert removed_paid.status_code in (200, 201), removed_paid.text[:200]
    assert removed_paid.json()["message"] == "Leo Kim removed. Send Dave $40 by Venmo; it’s on Money."


async def test_waitlist_cancel_and_invite_notices(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    match = await help.series(teacher, title="Saturday Match Play", capacity=1, priceCents=3000, methods=["cash"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    sam, _ = await help.player("Sam Okafor")
    await help.book(api, maya, match, method="cash")
    await help.book(api, sam, match, method="cash")
    [told] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.waitlisted'", [teacher["userId"]])
    assert re.fullmatch(r"Sam Okafor is waiting for Saturday Match Play · .+", told["title"])
    cancelled = await api.post(f"/v1/coach/sessions/{match}/cancel", headers=headers, json={"reasonKey": "weather"})
    assert cancelled.status_code in (200, 201), cancelled.text[:200]
    detail = await api.get(f"/v1/coach/sessions/{match}", headers=headers)
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["seatsText"] == "Cancelled"


async def test_invite_notice_reads_confirmed_once_done(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, teacher, dave)
    seed = await help.series(teacher, title="Seed", capacity=40, priceCents=4000, methods=["cash"], audience="juniors", startDate=world.in_days(3))
    await help.book(api, dave, seed, playerIds=[leo["id"]], method="cash")
    _offering_id, first_id = await student_series(api, teacher, headers, leo["id"])
    accepted = await api.post(f"/v1/bookings/{first_id}/accept-invite", headers=await on_the_phone(dave), json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code in (200, 201), accepted.text[:200]
    invites = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited' ORDER BY created_at DESC", [dave["userId"]])
    assert re.fullmatch(r"Confirmed · [A-Z][a-z]+days, [A-Z][a-z]{2} [0-9]{1,2}.+", invites[0]["body"])
