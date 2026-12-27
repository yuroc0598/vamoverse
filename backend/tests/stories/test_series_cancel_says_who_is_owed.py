import httpx
import pytest

from app.core import db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

OWED = "You still owe $30 in late cancellation fees."
SENT_BACK = "Coach sends $30 back by Venmo."
CHARGED = "A $30 late cancellation fee is charged to your card."
CHECKS = "Coach will check that your $60 arrived, then send $30 back."


async def _booked_every_day(api: httpx.AsyncClient, method: str) -> tuple[dict[str, str], dict[str, str], list[str]]:
    teacher = await world.coach("Coach")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    await accept_request(db.db, teacher, (await request_connection(db.db, parent, teacher["userId"], None))["requestId"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=6000,
        methods=["cash", "venmo"],
        audience="all",
        forPlayerId=me["id"],
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        startDate=world.in_days(3),
        endDate=world.in_days(7),
    )
    dave = await on_the_phone(parent)
    rows = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 ORDER BY s.starts_at", [lesson["offering"]["id"]]
    )
    ids = [row["id"] for row in rows]
    taken = await api.post(f"/v1/bookings/{ids[0]}/accept-invite", headers=keyed(dave), json={"allInSeries": True, "method": method})
    assert (taken.status_code, taken.json()["confirmed"]) == (200, len(ids)), taken.text[:300]
    soon = "starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours'"
    await db.db.query(f"UPDATE sessions SET {soon} WHERE id = (SELECT session_id FROM bookings WHERE id = $1)", [ids[0]])
    return await on_the_phone(teacher), dave, ids


@pytest.mark.parametrize(
    ("method", "step", "said", "coach_reads", "stored"),
    [
        ("cash", None, OWED, "", []),
        ("venmo", None, OWED, "", []),
        ("venmo", "reported", CHECKS, " Dave says they sent $60 by Venmo. Answer on Money.", []),
        ("venmo", "received", SENT_BACK, " Dave Kim paid you by Venmo. Send Dave $30 back.", [3000]),
        ("cash", "card after the lesson", CHARGED, "", []),
    ],
)
async def test_both_notices_say_what_is_stored(api: httpx.AsyncClient, method: str, step: str | None, said: str, coach_reads: str, stored: list[int]) -> None:
    coach, dave, ids = await _booked_every_day(api, method)
    if step == "reported":
        sent = await api.post(f"/v1/bookings/{ids[0]}/mark-sent", headers=keyed(dave), json={"method": method})
        assert sent.is_success, sent.text[:300]
    elif step == "received":
        got = await api.post(f"/v1/coach/bookings/{ids[0]}/mark-paid", headers=keyed(coach), json={})
        assert got.is_success, got.text[:300]
    elif step:
        await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session' WHERE id = ANY($1)", [ids])
    gone = await api.post(f"/v1/bookings/{ids[0]}/cancel", headers=keyed(dave), json={"allInSeries": True, "reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]
    told = await db.db.query(
        "SELECT dedupe_key, body FROM notifications WHERE dedupe_key IN ($1, $2)",
        [f"booking.cancelled:series:{ids[0]}", f"booking.cancelled:series-coach:{ids[0]}"],
    )
    bodies = {row["dedupe_key"].split(":")[1]: row["body"] for row in told}
    [lesson] = await db.db.query("SELECT o.title FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1", [ids[0]])
    assert bodies == {"series": said, "series-coach": f"{lesson['title']}.{coach_reads}"}
    due = await db.db.query("SELECT amount_cents FROM refunds_due WHERE booking_id = ANY($1)", [ids])
    assert [row["amount_cents"] for row in due] == stored
    [asks] = await db.db.query("SELECT count(*)::int AS n FROM claim_checks WHERE booking_id = ANY($1)", [ids])
    assert asks["n"] == (1 if step == "reported" else 0)
