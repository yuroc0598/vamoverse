import re
from uuid import uuid4

import httpx
import pytest

from app.core import background, db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

YES = ("accept", "approve", "admit")


async def _class(api: httpx.AsyncClient, yes: str, timing: str) -> tuple[dict[str, str], str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera', stripe_account_id = 'acct_test', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    level = {} if yes == "admit" else {"levelSystem": "utr", "levelMin": 6, "levelMax": 8}
    group = await world.lesson(
        teacher, audience="all", priceCents=4500, methods=["card", "venmo"], capacity=2 if yes == "admit" else 8, cardTiming=timing, **level
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    if yes == "admit":
        for name in ("First Fay", "Second Sam"):
            await world.booked(await world.player(name), session["id"], method="venmo")
    return await on_the_phone(teacher), session["id"]


async def _too_low(player_id: str) -> None:
    await db.db.query("UPDATE players SET utr_singles = NULL, utr_doubles = NULL, ntrp = 3.5 WHERE id = $1", [player_id])


async def _said_yes(api: httpx.AsyncClient, coach: dict[str, str], yes: str, booking_id: str) -> None:
    if yes == "accept":
        card = next(c for c in (await api.get("/v1/todo/thread", headers=coach)).json()["open"] if any(a["key"] == "accept" for a in c["actions"]))
        ask = next(a["request"] for a in card["actions"] if a["key"] == "accept")
        done = await api.post(ask["path"], headers=keyed(coach), json=ask["body"])
    else:
        done = await api.post(f"/v1/coach/bookings/{booking_id}/{yes}", headers=keyed(coach), json={})
    assert done.is_success, done.text[:300]


async def _way(booking_id: str) -> tuple[str, str, str | None, str | None]:
    [row] = await db.db.query("SELECT status, payment_status, pay_method, card_timing FROM bookings WHERE id = $1", [booking_id])
    return row["status"], row["payment_status"], row["pay_method"], row["card_timing"]


async def _asked(api: httpx.AsyncClient, yes: str, timing: str, who: str) -> tuple[dict[str, str], dict[str, str], str]:
    coach, session_id = await _class(api, yes, timing)
    payer = await world.player("Dave Kim")
    family = await on_the_phone(payer)
    wish = {"sessionId": session_id, "method": "card"}
    if who == "one player":
        wish["playerIds"] = [payer["playerId"]]
        waits = payer["playerId"]
        await _too_low(waits)
    else:
        noah, leo = [(await world.junior(payer, name, year))["id"] for name, year in (("Noah Kim", 2012), ("Leo Kim", 2013))]
        await db.db.query("UPDATE players SET utr_singles = 7 WHERE id = $1", [noah])
        await _too_low(leo)
        waits = leo
        wish |= {"playerIds": [noah], "requestPlayerIds": [leo]} if yes != "admit" else {"waitlistPlayerIds": [noah, leo]}
    made = await api.post("/v1/bookings", headers=keyed(family), json=wish)
    assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT id, status, pay_method, card_timing FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, waits])
    assert (row["status"], row["pay_method"], row["card_timing"]) == ("waitlisted" if yes == "admit" else "requested", "card", timing)
    return coach, family, row["id"]


async def _save_card(booking_id: str) -> None:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4) SELECT $2, booked_by_user_id, 'dev', 'visa', '4242' FROM bookings WHERE id = $1",
        [booking_id, f"pm_{uuid4().hex}"],
    )


async def _payments(booking_id: str) -> list[tuple[str, int, int]]:
    rows = await db.db.query("SELECT status, amount_cents, processing_fee_cents FROM payments WHERE booking_id = $1 ORDER BY created_at", [booking_id])
    return [(r["status"], r["amount_cents"], r["processing_fee_cents"]) for r in rows]


async def _open_actions(api: httpx.AsyncClient, family: dict[str, str], booking_id: str) -> list[str]:
    rows = (await api.get("/v1/money/ledger", headers=family)).json()["pending"]
    return [a["key"] for r in rows if r["kind"] == "booking" and r["ref"] == booking_id for a in r["actions"]]


@pytest.mark.parametrize("who", ["one player", "one of two children"])
@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
@pytest.mark.parametrize("yes", YES)
async def test_a_card_chosen_before_the_yes_can_be_paid_after_it(api: httpx.AsyncClient, database: db.Db, yes: str, timing: str, who: str) -> None:
    coach, family, booking_id = await _asked(api, yes, timing, who)
    await _said_yes(api, coach, yes, booking_id)
    assert await _way(booking_id) == ("confirmed", "due", None, None)
    assert await _open_actions(api, family, booking_id) == ["pay", "iPaid"]
    page = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=keyed(family), json={})
    assert page.status_code == 200, page.text[:300]
    [payment] = await db.db.query("SELECT id, amount_cents, processing_fee_cents FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    assert (payment["amount_cents"], payment["processing_fee_cents"]) == (4500, 166)
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
    assert (await _way(booking_id))[1] == "paid"
    assert await _open_actions(api, family, booking_id) == []


@pytest.mark.parametrize("who", ["one player", "one of two children"])
@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
@pytest.mark.parametrize("yes", YES)
async def test_a_card_chosen_before_the_yes_can_be_reported_as_venmo(api: httpx.AsyncClient, database: db.Db, yes: str, timing: str, who: str) -> None:
    coach, family, booking_id = await _asked(api, yes, timing, who)
    await _said_yes(api, coach, yes, booking_id)
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(family), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    waiting = [r for r in (await api.get("/v1/money/ledger", headers=coach)).json()["pending"] if r["ref"] == booking_id]
    assert [(r["amountCents"], r["actions"][0]["key"]) for r in waiting] == [(4500, "gotIt")]


@pytest.mark.parametrize("timing", ["at_booking", "after_session"])
@pytest.mark.parametrize("yes", YES)
async def test_the_coach_s_yes_charges_nothing(api: httpx.AsyncClient, database: db.Db, yes: str, timing: str) -> None:
    coach, _family, booking_id = await _asked(api, yes, timing, "one player")
    await _save_card(booking_id)
    await _said_yes(api, coach, yes, booking_id)
    assert await _payments(booking_id) == []


async def _lesson_is_over(api: httpx.AsyncClient, coach: dict[str, str], booking_id: str) -> None:
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '5 hours', ends_at = now() - interval '4 hours'"
        " WHERE id = (SELECT session_id FROM bookings WHERE id = $1)",
        [booking_id],
    )
    for _ in range(2):
        came = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach, json={"outcome": "attended"})
        assert came.is_success or came.status_code == 409, came.text[:300]
        await background.settle()


async def _pays_by_card(api: httpx.AsyncClient, family: dict[str, str], booking_id: str) -> None:
    page = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=keyed(family), json={})
    assert page.status_code == 200, page.text[:300]
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success


@pytest.mark.parametrize("who", ["one player", "one of two children"])
@pytest.mark.parametrize("yes", YES)
async def test_a_saved_card_is_only_charged_once_the_family_chooses_it(api: httpx.AsyncClient, database: db.Db, yes: str, who: str) -> None:
    coach, family, booking_id = await _asked(api, yes, "after_session", who)
    await _save_card(booking_id)
    await _said_yes(api, coach, yes, booking_id)
    assert await _way(booking_id) == ("confirmed", "due", None, None)
    assert await _open_actions(api, family, booking_id) == ["pay", "iPaid"]
    await _lesson_is_over(api, coach, booking_id)
    assert await _payments(booking_id) == []
    assert await _way(booking_id) == ("attended", "due", None, None)
    await _pays_by_card(api, family, booking_id)
    await _lesson_is_over(api, coach, booking_id)
    assert await _payments(booking_id) == [("succeeded", 4500, 166)]
    assert (await _way(booking_id))[:2] == ("attended", "paid")
    assert await _open_actions(api, family, booking_id) == []


async def test_a_card_chosen_while_booking_is_charged_once_after_the_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, session_id = await _class(api, "accept", "after_session")
    payer = await world.player("Dave Kim")
    family = await on_the_phone(payer)
    await db.db.query("UPDATE players SET utr_singles = 7 WHERE id = $1", [payer["playerId"]])
    await db.db.query("INSERT INTO payment_methods (id, user_id, processor, brand, last4) VALUES ('pm_saved', $1, 'dev', 'visa', '4242')", [payer["userId"]])
    made = await api.post("/v1/bookings", headers=keyed(family), json={"sessionId": session_id, "playerIds": [payer["playerId"]], "method": "card"})
    booking_id = made.json()["booking"]["id"]
    assert await _way(booking_id) == ("confirmed", "due", "card", "after_session")
    await _lesson_is_over(api, coach, booking_id)
    assert await _payments(booking_id) == [("succeeded", 4500, 166)]
    assert await _way(booking_id) == ("attended", "paid", "card", "after_session")


@pytest.mark.parametrize("yes", YES)
async def test_the_family_reads_what_to_pay_as_soon_as_the_coach_says_yes(api: httpx.AsyncClient, database: db.Db, yes: str) -> None:
    coach, family, booking_id = await _asked(api, yes, "after_session", "one player")
    await _save_card(booking_id)
    if yes == "admit":
        await db.db.query("UPDATE sessions SET price_cents = 6000 WHERE id = (SELECT session_id FROM bookings WHERE id = $1)", [booking_id])
    await _said_yes(api, coach, yes, booking_id)
    [told] = await db.db.query(
        "SELECT body FROM notifications WHERE kind IN ('waitlist.confirmed', 'booking.approved') AND link LIKE '%' || $1 || '%'", [booking_id]
    )
    assert re.search(
        {"admit": r" Pay \$60 to Alex\.$", "accept": r" Pay \$45 to Alex\.$", "approve": r" Pay \$45 by \w{3}, \w{3} \d+\.$"}[yes], told["body"]
    ), told["body"]
    [card] = [c for c in (await api.get("/v1/todo", headers=family)).json()["cards"] if booking_id in str(c)]
    assert f"You need to pay Alex ${60 if yes == 'admit' else 45} for Clinic" in str(card)


@pytest.mark.parametrize("yes", YES)
async def test_a_way_outside_the_app_stays_as_it_was_chosen(api: httpx.AsyncClient, database: db.Db, yes: str) -> None:
    coach, session_id = await _class(api, yes, "at_booking")
    payer = await world.player("Maya Chen")
    await _too_low(payer["playerId"])
    family = await on_the_phone(payer)
    made = await api.post("/v1/bookings", headers=keyed(family), json={"sessionId": session_id, "playerIds": [payer["playerId"]], "method": "venmo"})
    booking_id = made.json()["booking"]["id"]
    await _said_yes(api, coach, yes, booking_id)
    assert await _way(booking_id) == ("confirmed", "due", "venmo", None)
