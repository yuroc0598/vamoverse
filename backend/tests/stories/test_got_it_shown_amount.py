from typing import Any

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _reported_order

PRICE = 3000


async def _finished(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str, str]:
    teacher = await world.coach("Alex Rivera")
    ways = "venmo_handle = 'alex-tennis', takes_cash = true, zelle_contact = 'alex@example.com'"
    await db.db.query(f"UPDATE providers SET {ways} WHERE id = $1", [teacher["providerId"]])
    player = await world.player("Tina Lee")
    wish = {"kind": "group", "capacity": 6, "priceCents": PRICE, "methods": ["venmo", "zelle", "cash"], "startDate": world.in_days(3)}
    offer = await world.lesson(teacher, **wish)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offer["offering"]["id"]])
    placed = await world.booked(player, session["id"], method="venmo")
    booking = placed["booking"]["id"]
    return await on_the_phone(teacher), await on_the_phone(player), session["id"], booking, player["playerId"]


async def _over(session: str) -> None:
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session])


async def _shown(api: httpx.AsyncClient, coach: dict[str, str], session: str, player: str) -> dict[str, Any]:
    return (await api.get(f"/v1/sessions/{session}/players/{player}", headers=coach)).json()["participant"]["payment"]


async def _receipts(booking: str) -> list[int]:
    return [r["n"] for r in await db.db.query("SELECT amount_cents AS n FROM outside_receipts WHERE booking_id = $1 ORDER BY received_at, id", [booking])]


async def _got_it(api: httpx.AsyncClient, coach: dict[str, str], booking: str, shown: dict[str, Any], **more: int) -> httpx.Response:
    body = {"seenCents": shown["seenCents"], "gotItCents": shown["gotItCents"], **more}
    return await api.post(f"/v1/coach/bookings/{booking}/mark-paid", headers=keyed(coach), json=body)


@pytest.mark.parametrize("before", ["nothing", "all reported", "part reported", "more reported than open", "part received"])
async def test_a_finished_lesson_records_the_amount_it_shows(api: httpx.AsyncClient, database: db.Db, before: str) -> None:
    coach, family, session, booking, player = await _finished(api)
    if before == "part received":
        await db.db.query("UPDATE bookings SET balance_due_cents = 1500 WHERE id = $1", [booking])
        await db.db.query(
            "INSERT INTO outside_receipts (id, provider_id, booking_id, amount_cents, method, received_at)"
            " SELECT 'orc_first', o.provider_id, b.id, 1500, 'cash', now() - interval '1 day'"
            " FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1",
            [booking],
        )
    elif before != "nothing":
        sent = await api.post(f"/v1/bookings/{booking}/mark-sent", headers=keyed(family), json={"method": "zelle"})
        assert sent.is_success, sent.text[:300]
        if before == "part reported":
            await db.db.query("UPDATE bookings SET sent_cents = 1500 WHERE id = $1", [booking])
            await db.db.query("UPDATE claim_checks SET claim_cents = 1500 WHERE booking_id = $1", [booking])
        if before == "more reported than open":
            await db.db.query("UPDATE bookings SET balance_due_cents = 1500 WHERE id = $1", [booking])
    await _over(session)
    had = await _receipts(booking)
    payment = await _shown(api, coach, session, player)
    wants = {
        "nothing": (PRICE, PRICE),
        "all reported": (PRICE, PRICE),
        "part reported": (1500, PRICE),
        "more reported than open": (1500, PRICE),
        "part received": (1500, 1500),
    }[before]
    assert (payment["gotItCents"], payment["seenCents"]) == wants
    [row] = (await api.get(f"/v1/coach/sessions/{session}/roster", headers=coach)).json()["items"]
    assert (row["gotItCents"], row["seenCents"]) == wants
    assert payment["paidState"] == ("reported" if "reported" in before else "not_paid")
    stale = await _got_it(api, coach, booking, payment, seenCents=payment["seenCents"] + 500)
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "amount_changed")
    assert await _receipts(booking) == had
    done = await _got_it(api, coach, booking, payment)
    assert done.is_success, done.text[:300]
    assert await _receipts(booking) == [*had, payment["gotItCents"]]
    after = await _shown(api, coach, session, player)
    if before == "part reported":
        assert (after["paidState"], after["gotItCents"], after["seenCents"]) == ("not_paid", 1500, 1500)
    else:
        assert after["paidState"] == "paid" and "gotItCents" not in after


async def test_only_the_coach_gets_the_amounts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, family, session, _booking, player = await _finished(api)
    await _over(session)
    assert "gotItCents" in await _shown(api, coach, session, player)
    assert "gotItCents" not in await _shown(api, family, session, player)


STALE = [((3000, None), (3000, 1500)), ((3000, 1500), (3000, 2000)), ((1500, 3000), (500, 3000)), ((1500, None), (1000, None))]


@pytest.mark.parametrize(("before", "after"), STALE)
async def test_an_old_page_never_records_another_amount(
    api: httpx.AsyncClient, database: db.Db, before: tuple[int, int | None], after: tuple[int, int | None]
) -> None:
    coach, _family, session, booking, player = await _finished(api)
    await _over(session)

    async def now(state: tuple[int, int | None]) -> None:
        sent = "'zelle', sent_at = now()" if state[1] else "NULL, sent_at = NULL"
        await db.db.query(f"UPDATE bookings SET balance_due_cents = $2, sent_cents = $3, sent_method = {sent} WHERE id = $1", [booking, state[0], state[1]])

    await now(before)
    old = await _shown(api, coach, session, player)
    await now(after)
    fresh = await _shown(api, coach, session, player)
    assert old["gotItCents"] != fresh["gotItCents"]
    refused = await _got_it(api, coach, booking, old)
    assert (refused.status_code, refused.json()["error"]["details"]) == (409, {"reason": "amount_changed", "amountCents": fresh["gotItCents"]})
    assert await _receipts(booking) == []
    assert (await _got_it(api, coach, booking, fresh)).is_success
    assert await _receipts(booking) == [fresh["gotItCents"]]


async def test_a_card_lesson_can_be_marked_before_it_happens(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _family, session, booking, _player = await _finished(api)
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'day_before' WHERE id = $1", [booking])
    [row] = (await api.get(f"/v1/coach/sessions/{session}/roster", headers=coach)).json()["items"]
    assert (row["owedCents"], row["gotItCents"], row["seenCents"], row["actions"]["markPaid"]) == (0, PRICE, PRICE, True)
    assert (await _got_it(api, coach, booking, row)).is_success
    assert await _receipts(booking) == [PRICE]


async def test_a_camp_row_records_the_amount_it_shows(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _parent, event, _order, noah, leo = await _reported_order(api)

    async def rows() -> dict[str, dict[str, Any]]:
        listed = (await api.get(f"/v1/host/events/{event}/registrations", headers=coach)).json()["items"]
        return {r["registrationId"]: r for r in listed}

    row = (await rows())[noah]
    assert (row["gotItCents"], row["sentClaim"]["amountCents"], row["actions"]["markPaid"]) == (15000, 15000, True)
    got = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"seenCents": row["gotItCents"]})
    assert got.is_success, got.text[:300]
    now = await rows()
    assert (now[noah]["paymentStatus"], now[noah]["gotItCents"], now[leo]["gotItCents"]) == ("paid_external", 0, 15000)
