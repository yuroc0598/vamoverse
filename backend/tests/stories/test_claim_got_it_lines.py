import httpx

from app.core import db
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _camp, _coach, _drop_first_day, _family, _reported_order


async def _day_labels(event_id: str) -> list[str]:
    days = await db.db.query("SELECT starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    [event] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    return [format_date_time(d["starts_at"], event["timezone"], {"weekday": None, "hour": None, "minute": None}) for d in days]


async def test_got_it_after_day_cancel_posts_received_lines(api: httpx.AsyncClient) -> None:
    coach, _parent, event_id, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    got = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True})
    assert got.is_success, got.text[:300]
    rows = await db.db.query(
        "SELECT audience, body FROM messages WHERE update_kind = 'payment_received' AND subject_id = ANY($1) ORDER BY audience",
        [[noah, leo]],
    )
    assert [r["audience"] for r in rows] == ["coach", "others"]
    first, second = await _day_labels(event_id)
    for row in rows:
        assert "$300" in row["body"] and "Winter Junior Camp" in row["body"]
        assert first in row["body"] and second in row["body"], row["body"]
    inbox = await api.get("/v1/threads", headers=keyed(coach))
    assert inbox.status_code == 200, inbox.text[:200]
    [direct] = [t for t in inbox.json()["items"] if t["kind"] == "direct"]
    assert direct["needsAction"] is False
    assert direct["lastMessage"] == rows[0]["body"]


async def test_single_lesson_got_it_after_cancel_posts_line(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', safety_status = 'verified', cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    person = await world.player("Maya Reyes")
    family = await on_the_phone(person)
    group = await world.lesson(teacher, priceCents=9000, methods=["venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"])
    bid = booking["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(family), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(family), json={})
    assert cancelled.is_success, cancelled.text[:300]
    got = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    rows = await db.db.query("SELECT audience, body FROM messages WHERE update_kind = 'payment_received' AND subject_id = $1 ORDER BY audience", [bid])
    assert [r["audience"] for r in rows] == ["coach", "others"]
    assert "$90" in rows[0]["body"], rows[0]["body"]


async def test_solo_signup_got_it_posts_single_line(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    sent = await api.post(f"/v1/registrations/{reg['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _drop_first_day(api, coach, event_id)
    got = await api.post(f"/v1/host/registrations/{reg['id']}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    rows = await db.db.query("SELECT audience, body FROM messages WHERE update_kind = 'payment_received' AND subject_id = $1 ORDER BY audience", [reg["id"]])
    assert [r["audience"] for r in rows] == ["coach", "others"]
