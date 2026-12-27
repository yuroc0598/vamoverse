import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone


async def _invited_series() -> tuple[dict, dict, str]:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["cash"],
        audience="all",
        forPlayerId=me["id"],
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(9),
    )
    invited = await _db.db.query(
        "SELECT id FROM bookings WHERE session_id IN (SELECT id FROM sessions WHERE offering_id = $1) AND status = 'invited' ORDER BY created_at, id",
        [lesson["offering"]["id"]],
    )
    assert len(invited) >= 3
    first = invited[0]
    mine = await on_the_phone(parent)
    sessions = await _db.db.query("SELECT count(*) AS n FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    assert sessions[0]["n"] >= 3
    return teacher, mine, first["id"]


async def test_accept_invite_takes_the_whole_series(api: httpx.AsyncClient) -> None:
    _, mine, booking_id = await _invited_series()
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=mine, json={"allInSeries": True, "method": "cash"})
    assert accepted.status_code == 200, accepted.text[:200]
    assert accepted.json()["confirmed"] >= 3


async def test_decline_invite_drops_the_whole_series(api: httpx.AsyncClient) -> None:
    _, mine, booking_id = await _invited_series()
    [row] = await _db.db.query("SELECT booked_by_user_id AS id FROM bookings WHERE id = $1", [booking_id])
    declined = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=mine, json={"allInSeries": True})
    assert declined.status_code == 200, declined.text[:200]
    left = await _db.db.query("SELECT count(*) AS n FROM bookings WHERE booked_by_user_id = $1 AND status = 'invited'", [row["id"]])
    assert left[0]["n"] == 0


async def _choice_series() -> tuple[dict, dict, list[str]]:
    teacher = await world.coach()
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_test_choice', charges_enabled = true,"
        " venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Kim")
    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["cash", "venmo", "card"],
        card_timing="at_booking",
        audience="all",
        forPlayerId=me["id"],
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(9),
    )
    invited = await _db.db.query(
        "SELECT id FROM bookings WHERE session_id IN (SELECT id FROM sessions WHERE offering_id = $1) AND status = 'invited' ORDER BY created_at, id",
        [lesson["offering"]["id"]],
    )
    assert len(invited) >= 3
    mine = await on_the_phone(parent)
    return teacher, mine, [b["id"] for b in invited]


async def test_invite_lists_pay_options_method_first(api: httpx.AsyncClient) -> None:
    _, mine, (first, *_) = await _choice_series()
    detail = await api.get(f"/v1/bookings/{first}", headers=mine)
    assert detail.status_code == 200, detail.text[:200]
    options = detail.json()["invite"]["payOptions"]
    assert [(o["method"], o.get("cardTiming")) for o in options] == [("card", "day_before"), ("venmo", None), ("cash", None)]


async def test_accept_all_tells_the_coach_once(api: httpx.AsyncClient) -> None:
    teacher, mine, (first, *_) = await _choice_series()
    accepted = await api.post(f"/v1/bookings/{first}/accept-invite", headers=mine, json={"allInSeries": True, "method": "venmo"})
    assert accepted.status_code == 200, accepted.text[:200]
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'booking.new'", [teacher["userId"]])
    assert row["n"] == 1
    [note] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.new'", [teacher["userId"]])
    assert note["title"].endswith(") · paying by Venmo.")
    detail = await api.get(f"/v1/bookings/{first}", headers=mine)
    assert detail.status_code == 200, detail.text[:200]
    assert f"{accepted.json()['confirmed']} lessons booked" in detail.json()["summaryText"]


async def test_the_cards_of_a_weekly_invite_stand_in_the_order_of_their_dates(api: httpx.AsyncClient) -> None:
    teacher, mine, booking_ids = await _choice_series()
    dates = await _db.db.query("SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1) ORDER BY s.starts_at", [booking_ids])
    in_order = [d["id"] for d in dates]
    coach = await on_the_phone(teacher)
    for reader, audience in ((mine, "others"), (coach, "coach")):
        [thread] = await _db.db.query(
            "SELECT DISTINCT conversation_id AS id FROM messages WHERE update_kind = 'invite' AND audience = $1 AND subject_id = $2", [audience, in_order[0]]
        )
        seen: list[dict] = []
        cursor = None
        while True:
            page = await api.get(f"/v1/threads/{thread['id']}/messages", headers=reader, params={"cursor": cursor} if cursor else {})
            assert page.status_code == 200, page.text[:200]
            seen = page.json()["messages"] + seen
            cursor = page.json()["nextCursor"]
            if not cursor:
                break
        cards = [m["update"]["bookingId"] for m in seen if (m["update"] or {}).get("kind") == "invite"]
        assert cards == in_order
    accepted = await api.post(f"/v1/bookings/{in_order[0]}/accept-invite", headers=mine, json={"allInSeries": True, "method": "venmo"})
    assert accepted.json()["confirmed"] == len(in_order)
    [told] = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'booking.new'", [teacher["userId"]])
    assert told["n"] == 1


async def test_cash_pick_is_remembered_on_the_next_invite(api: httpx.AsyncClient) -> None:
    _, mine, (first, second, *_) = await _choice_series()
    picked = await api.post(f"/v1/bookings/{first}/accept-invite", headers=mine, json={"allInSeries": False, "method": "cash"})
    assert picked.status_code == 200, picked.text[:200]
    detail = await api.get(f"/v1/bookings/{second}", headers=mine)
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["invite"]["preferredMethod"] == "cash"


async def test_booked_summary_names_the_series(api: httpx.AsyncClient) -> None:
    _, mine, (first, *_) = await _choice_series()
    accepted = await api.post(f"/v1/bookings/{first}/accept-invite", headers=mine, json={"allInSeries": True, "method": "venmo"})
    assert accepted.status_code == 200, accepted.text[:200]
    detail = await api.get(f"/v1/bookings/{first}", headers=mine)
    assert detail.status_code == 200, detail.text[:200]
    summary = detail.json()["summaryText"]
    assert f"{accepted.json()['confirmed']} lessons booked" in summary
