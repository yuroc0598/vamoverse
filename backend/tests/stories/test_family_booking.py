from datetime import date, timedelta

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _juniors_session(teacher: dict, **changes) -> str:
    wish = {"title": "Junior Group", "audience": "juniors", "capacity": 6, **changes}
    made = await world.lesson(teacher, **wish)
    session = {"id": await people.session_id(made["offering"]["id"])}
    return session["id"]


async def test_ineligible_kid_books_only_the_others(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    session_id = await _juniors_session(teacher)
    parent = await world.player("Dave Kim")
    noah, _ = [k["id"] for k in await people.kids(parent, ("Noah Kim", "Leo Kim"), "green_ball")]
    dave = {"id": await people.player_id(parent["userId"])}
    phone = await on_the_phone(parent)
    quote = await api.post("/v1/quotes", headers=phone, json={"sessionId": session_id, "playerIds": [noah, dave["id"]]})
    assert quote.status_code == 200, quote.text[:200]
    assert [player["status"] for player in quote.json()["players"]] == ["ok", "ineligible"]
    assert quote.json()["ask"]["playerIds"] == [noah]
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id, "playerIds": quote.json()["ask"]["playerIds"]})
    assert [booking["playerName"] for booking in booked.json()["bookings"]] == ["Noah Kim"]


async def test_one_spot_books_one_and_waitlists_the_other(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    session_id = await _juniors_session(teacher, capacity=1)
    parent = await world.player("Dave Kim")
    noah, leo = [k["id"] for k in await people.kids(parent, ("Noah Kim", "Leo Kim"), "green_ball")]
    phone = await on_the_phone(parent)
    quote = await api.post("/v1/quotes", headers=phone, json={"sessionId": session_id, "playerIds": [noah, leo]})
    assert quote.json()["ask"]["playerIds"] == [noah]
    assert quote.json()["ask"]["waitlistPlayerIds"] == [leo]
    result = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id, "playerIds": [noah], "waitlistPlayerIds": [leo]})
    assert [(b["playerName"], b["status"]) for b in result.json()["bookings"]] == [("Noah Kim", "confirmed")]
    assert result.json()["waitlisted"][0]["status"] == "waitlisted"


async def test_approval_kid_is_requested_while_the_other_books(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    session_id = await _juniors_session(teacher, levelTiers=["green_ball"], priceCents=3000, methods=["cash"])
    parent = await world.player("Dave Kim")
    noah, leo = [k["id"] for k in await people.kids(parent, ("Noah Kim", "Leo Kim"), "green_ball")]
    await _db.db.query("UPDATE players SET tier = 'orange_ball', utr_singles = 9 WHERE id = $1", [leo])
    phone = await on_the_phone(parent)
    quote = await api.post("/v1/quotes", headers=phone, json={"sessionId": session_id, "playerIds": [noah, leo], "method": "cash"})
    assert quote.json()["ask"]["playerIds"] == [noah]
    assert quote.json()["ask"]["requestPlayerIds"] == [leo]
    assert quote.json()["totalCents"] == 3000
    blocked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id, "playerIds": [noah, leo], "method": "cash"})
    assert blocked.status_code == 409, blocked.text[:200]
    result = await api.post("/v1/bookings", headers=phone, json={"sessionId": session_id, "playerIds": [noah], "requestPlayerIds": [leo], "method": "cash"})
    assert [booking["playerName"] for booking in result.json()["bookings"]] == ["Noah Kim"]
    assert [(booking["playerName"], booking["status"]) for booking in result.json()["requested"]] == [("Leo Kim", "requested")]


async def test_retry_with_the_same_key_books_once(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    session_id = await _juniors_session(teacher)
    parent = await world.player("Dave Kim")
    noah, leo = [k["id"] for k in await people.kids(parent, ("Noah Kim", "Leo Kim"), "green_ball")]
    phone = await on_the_phone(parent)
    body = {"sessionId": session_id, "playerIds": [noah, leo]}
    once = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": "retry-request-1"}, json=body)
    twice = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": "retry-request-1"}, json=body)
    assert sorted(b["id"] for b in twice.json()["bookings"]) == sorted(b["id"] for b in once.json()["bookings"])
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1", [session_id])
    assert row["n"] == 2


async def test_repeat_books_the_rest_and_waitlists_the_full_date(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    day = world.in_days(2)
    made = await world.lesson(teacher, capacity=2, repeatWeekdays=[world.api_weekday(day)], endDate=world.in_days(30))
    ids = await people.session_ids(made["offering"]["id"])
    for name in ("Ann Rao", "Bo Rao"):
        person = await world.player(name)
        full = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": ids[1]})
        assert full.status_code == 201, full.text[:200]
    maya = await world.player("Maya Rao")
    mine = {"id": await people.player_id(maya["userId"])}
    phone = await on_the_phone(maya)
    until = world.in_days(30)
    quote = await api.post("/v1/quotes", headers=phone, json={"sessionId": ids[0], "playerIds": [mine["id"]], "repeat": {"untilDate": until}})
    assert quote.status_code == 200, quote.text[:200]
    assert quote.json()["ask"]["playerIds"] == [mine["id"]]
    assert quote.json()["ask"]["waitlistPlayerIds"] == [mine["id"]]
    result = await api.post(
        "/v1/bookings", headers=phone, json={"sessionId": ids[0], "playerIds": [mine["id"]], "waitlistPlayerIds": [mine["id"]], "repeat": {"untilDate": until}}
    )
    assert len(result.json()["bookings"]) == len(ids) - 1
    assert len(result.json()["waitlisted"]) == 1
    assert "waitlist" in result.json()["message"]


async def test_repeat_leaves_already_booked_dates_out(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    day = world.in_days(2)
    made = await world.lesson(teacher, capacity=4, repeatWeekdays=[world.api_weekday(day)], endDate=world.in_days(30))
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Rao")
    mine = {"id": await people.player_id(maya["userId"])}
    phone = await on_the_phone(maya)
    first = await api.post("/v1/bookings", headers=phone, json={"sessionId": ids[0]})
    assert first.status_code == 201, first.text[:200]
    until = world.in_days(16)
    quote = await api.post("/v1/quotes", headers=phone, json={"sessionId": ids[0], "playerIds": [mine["id"]], "repeat": {"untilDate": until}})
    assert any("already booked" in note for note in quote.json()["notes"])
    result = await api.post("/v1/bookings", headers=phone, json={"sessionId": ids[0], "playerIds": [mine["id"]], "repeat": {"untilDate": until}})
    assert result.status_code == 201, result.text[:200]
    rows = await _db.db.query("SELECT session_id FROM bookings WHERE booked_by_user_id = $1", [maya["userId"]])
    assert sorted(row["session_id"] for row in rows) == sorted({booking["sessionId"] for booking in result.json()["bookings"]})


async def test_card_repeat_confirms_what_is_left_after_a_cancel(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    day = world.in_days(3)
    made = await world.lesson(
        teacher,
        capacity=4,
        repeatWeekdays=[world.api_weekday(day)],
        endDate=world.in_days(60),
        priceCents=4000,
        methods=["card"],
        cardTiming="at_booking",
    )
    ids = await people.session_ids(made["offering"]["id"])
    maya = await world.player("Maya Rao")
    mine = {"id": await people.player_id(maya["userId"])}
    phone = await on_the_phone(maya)
    until = (date.fromisoformat(world.today()) + timedelta(days=3 + 49)).isoformat()
    result = await api.post(
        "/v1/bookings", headers=phone, json={"sessionId": ids[0], "playerIds": [mine["id"]], "method": "card", "repeat": {"untilDate": until}}
    )
    assert len(result.json()["bookings"]) == 8
    assert result.json()["message"] == "Save a card to confirm. You’ll be charged the day before each lesson."
    assert {b["cardTiming"] for b in result.json()["bookings"]} == {"day_before"}
    cancelled = await api.post(f"/v1/coach/sessions/{ids[4]}/cancel", headers=coach, json={"reason": "Courts closed"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    await people.pay_checkout(api, result.json()["checkoutUrl"])
    rows = await _db.db.query("SELECT status FROM bookings WHERE booked_by_user_id = $1 ORDER BY created_at", [maya["userId"]])
    assert [row["status"] for row in rows].count("confirmed") == 7
    assert await _db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'booking.partly_confirmed'", [maya["userId"]])


async def test_waitlisted_repeat_dates_are_not_failures(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    day = world.in_days(3)
    made = await world.lesson(
        teacher,
        capacity=1,
        repeatWeekdays=[world.api_weekday(day)],
        endDate=world.in_days(40),
        priceCents=4000,
        methods=["card"],
        cardTiming="at_booking",
    )
    ids = await people.session_ids(made["offering"]["id"])
    ann = await world.player("Ann Rao")
    full = await api.post("/v1/bookings", headers=await on_the_phone(ann), json={"sessionId": ids[1], "method": "card"})
    assert full.status_code == 201, full.text[:200]
    maya = await world.player("Maya Rao")
    mine = {"id": await people.player_id(maya["userId"])}
    phone = await on_the_phone(maya)
    until = world.in_days(17)
    result = await api.post(
        "/v1/bookings",
        headers=phone,
        json={"sessionId": ids[0], "playerIds": [mine["id"]], "waitlistPlayerIds": [mine["id"]], "method": "card", "repeat": {"untilDate": until}},
    )
    assert len(result.json()["waitlisted"]) == 1
    await people.pay_checkout(api, result.json()["checkoutUrl"])
    assert await _db.db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'booking.partly_confirmed'", [maya["userId"]]) == []
    assert (await _db.db.query("SELECT count(*)::int AS n FROM bookings WHERE booked_by_user_id = $1 AND status = 'confirmed'", [maya["userId"]]))[0]["n"] == 2
