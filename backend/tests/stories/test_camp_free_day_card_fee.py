from __future__ import annotations

from datetime import timedelta

import httpx
import pytest

from app.core import db
from app.shared.format_money import format_money
from tests.stories.conftest import keyed
from tests.stories.test_camp_day_accepted_terms import _at, _move_at_once, _ok, _real_clock_again, _start
from tests.stories.test_camp_spot_fees import _camp, _card_coach, _family_two, _in, _pay_order, _weekday
from tests.stories.test_camp_whole_fee import _coach, _family, _order_signup

__all__ = ["_real_clock_again"]


async def _paid(api: httpx.AsyncClient, days: list[int], *, late_back: int = 50, two: bool = False, price: int = 15000, kind: str = "camp") -> dict:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(days[0]), _in(days[-1]), price, weekdays=[_weekday(day) for day in days])
    await db.db.query("UPDATE events SET late_refund_pct = $2, kind = $3 WHERE id = $1", [event_id, late_back, kind])
    parent, noah, leo = await _family_two(api)
    kids = [noah, leo] if two else [noah]
    body = {"entries": [{"playerId": kid, "optionId": option_id} for kid in kids], "photoConsent": True, "method": "card"}
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(parent), json=body)
    await _pay_order(api, made)
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    regs = {r["playerId"]: r["id"] for r in made.json()["registrations"]}
    return {"coach": coach, "event": event_id, "parent": parent, "kids": kids, "regs": regs, "days": [r["id"] for r in rows], "one": rows[0]["id"]}


async def _back(at: dict, kid: str) -> int:
    [row] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS cents FROM payments WHERE registration_id = $1", [at["regs"][kid]]
    )
    return row["cents"]


async def _give_up(api: httpx.AsyncClient, at: dict, kids: list[str], day: str | None) -> int:
    where = "/v1/registrations" if day is None else "/v1/registrations/days"
    what = {"eventId": at["event"]} if day is None else {"dayId": day}
    asked = await _ok(await api.post(f"{where}/cancel-preview", headers=at["parent"], json={**what, "playerIds": kids}))
    before = sum([await _back(at, kid) for kid in kids])
    body = {**what, "playerIds": kids, "version": asked["version"], "reasonKey": "sick"}
    await _ok(await api.post(f"{where}/cancel", headers=keyed(at["parent"]), json=body))
    got = sum([await _back(at, kid) for kid in kids]) - before
    assert sum(p["money"]["back"]["totalCents"] for p in asked["players"]) == got, "the question and the refund name two amounts"
    return got


async def _said(api: httpx.AsyncClient, at: dict, kid: str) -> str:
    page = await _ok(await api.get(f"/v1/registrations/{at['regs'][kid]}", headers=at["parent"]))
    [money] = [p["money"] for p in page["cancelQuote"]["players"] if p["registrationId"] == at["regs"][kid]]
    said = page["cancelTerms"]["summary"]
    assert (format_money(money["back"]["totalCents"]) if money["back"]["totalCents"] else "no refund") in said
    assert ("isn’t given back" in said) == (money["cardFeeKeptCents"] > 0 and money["back"]["totalCents"] > 0)
    return said


async def _fees(at: dict, kid: str) -> list[int]:
    rows = await db.db.query("SELECT day_id AS day, fee_share_cents AS fee FROM event_spot_fees WHERE registration_id = $1", [at["regs"][kid]])
    share = {r["day"]: r["fee"] for r in rows}
    return [share[day] for day in at["days"]]


@pytest.mark.parametrize("order", [[None], [0, 1], [1, 0]])
@pytest.mark.parametrize("late_back", [0, 25, 50])
async def test_a_moved_free_day_brings_its_card_fee_back_in_every_order(
    api: httpx.AsyncClient, database: db.Db, order: list[int | None], late_back: int
) -> None:
    at = await _paid(api, [9, 12], late_back=late_back)
    [noah] = at["kids"]
    fees = await _fees(at, noah)
    await _move_at_once(api, at, 10)
    back = []
    with _at(await _start(at["one"]) - timedelta(days=1)):
        for step in order:
            await _said(api, at, noah)
            back.append(await _give_up(api, at, [noah], None if step is None else at["days"][step]))
    assert sum(back) == 7500 + fees[0] + 7500 * late_back // 100


async def test_the_page_names_what_comes_back_and_how_much_card_fee_stays(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _paid(api, [9, 12])
    [noah] = at["kids"]
    assert await _said(api, at, noah) == "Full refund: $154.79 back to your card."
    await _move_at_once(api, at, 10)
    with _at(await _start(at["one"]) - timedelta(days=1)):
        assert await _said(api, at, noah) == "Late cancellation: $114.89 back. $2.40 of the card fee isn’t given back."
        await _give_up(api, at, [noah], at["days"][1])
        assert await _said(api, at, noah) == "Free cancellation: $77.39 back."


async def test_a_late_day_first_and_a_free_one_after_the_coach_called_one_off(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _paid(api, [9, 16, 23], late_back=0)
    [noah] = at["kids"]
    fees = await _fees(at, noah)
    assert len(at["days"]) == 3
    with _at(await _start(at["days"][0]) - timedelta(days=6)):
        assert await _give_up(api, at, [noah], at["days"][1]) == 0
        path = f"/v1/host/events/{at['event']}/days/{at['one']}"
        gone = await api.post(f"{path}/cancel", headers=keyed(at["coach"]), json={"reason": "rain"})
        assert gone.is_success, gone.text[:300]
        assert await _back(at, noah) == 5000 + fees[0]
        assert await _give_up(api, at, [noah], at["days"][2]) == 5000 + fees[2]


@pytest.mark.parametrize("late_back", [0, 50, 100])
async def test_nothing_changes_without_a_free_day_or_with_everything_free(api: httpx.AsyncClient, database: db.Db, late_back: int) -> None:
    at = await _paid(api, [9, 12], late_back=late_back)
    [noah] = at["kids"]
    fees = await _fees(at, noah)
    with _at(await _start(at["one"]) - timedelta(days=3)):
        got = await _give_up(api, at, [noah], None)
    assert got == (15000 + sum(fees) if late_back == 100 else 15000 * late_back // 100)


async def test_two_children_on_one_payment_each_get_their_free_days_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _paid(api, [9, 12], two=True)
    fees = [await _fees(at, kid) for kid in at["kids"]]
    await _move_at_once(api, at, 10)
    with _at(await _start(at["one"]) - timedelta(days=1)):
        assert await _give_up(api, at, at["kids"], None) == sum(7500 + fee[0] + 3750 for fee in fees)


@pytest.mark.parametrize("kind", ["camp", "match"])
@pytest.mark.parametrize("late_back", [0, 25, 50])
async def test_page_answer_and_refund_say_one_sum(api: httpx.AsyncClient, database: db.Db, kind: str, late_back: int) -> None:
    at = await _paid(api, [9, 12], late_back=late_back, kind=kind)
    [noah] = at["kids"]
    fees = await _fees(at, noah)
    await _move_at_once(api, at, 10)
    with _at(await _start(at["one"]) - timedelta(days=1)):
        said = await _said(api, at, noah)
        answer = await _ok(await api.post(f"/v1/registrations/{at['regs'][noah]}/cancel", headers=keyed(at["parent"]), json={}))
    back = 7500 + fees[0] + 7500 * late_back // 100
    assert await _back(at, noah) == back
    assert said == answer["summary"] == f"Late cancellation: {format_money(back)} back. {format_money(fees[1])} of the card fee isn’t given back."


async def _received(api: httpx.AsyncClient, kind: str, late_back: int, method: str) -> dict:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)], methods=["cash", "venmo"])
    await db.db.query("UPDATE events SET late_refund_pct = $2, kind = $3 WHERE id = $1", [event_id, late_back, kind])
    [reg, _] = await _order_signup(api, parent, event_id, option_id, noah, leo, method=method)
    paid = await api.post(f"/v1/host/registrations/{reg}/mark-paid", headers=keyed(coach), json={"method": method})
    assert paid.is_success, paid.text[:300]
    days = [r["id"] for r in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])]
    await db.db.query(
        "UPDATE event_registrations SET payment_status = 'paid_external', paid_external_cents = 15000, balance_due_cents = 0 WHERE id = $1", [reg]
    )
    return {"coach": coach, "event": event_id, "parent": parent, "kids": [noah], "regs": {noah: reg}, "days": days, "one": days[0]}


@pytest.mark.parametrize("kind", ["camp", "match"])
@pytest.mark.parametrize("method", ["venmo", "cash"])
@pytest.mark.parametrize("late_back", [0, 25, 50])
async def test_money_the_coach_sends_back_is_named_without_a_wrong_share(
    api: httpx.AsyncClient, database: db.Db, kind: str, method: str, late_back: int
) -> None:
    at = await _received(api, kind, late_back, method)
    [noah] = at["kids"]
    page = f"/v1/registrations/{at['regs'][noah]}"
    await _move_at_once(api, at, 10)
    back = format_money(7500 + 7500 * late_back // 100)
    with _at(await _start(at["one"]) - timedelta(days=1)):
        said = (await _ok(await api.get(page, headers=at["parent"])))["cancelTerms"]["summary"]
        assert said.startswith("Late cancellation: ") and f" sends {back} back" in said and "%" not in said
        answer = await _ok(await api.post(f"{page}/cancel", headers=keyed(at["parent"]), json={}))
    assert answer["summary"] == said


async def test_the_share_stays_where_it_is_true(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _received(api, "camp", 50, "venmo")
    [noah] = at["kids"]
    page = f"/v1/registrations/{at['regs'][noah]}"
    with _at(await _start(at["one"]) - timedelta(days=3)):
        said = (await _ok(await api.get(page, headers=at["parent"])))["cancelTerms"]["summary"]
    assert said.startswith("Late cancellation: 50% back. ") and " sends $75 back" in said


async def test_only_the_free_day_left_is_free_for_money_the_coach_sends_too(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _received(api, "camp", 50, "venmo")
    [noah] = at["kids"]
    page = f"/v1/registrations/{at['regs'][noah]}"
    await _move_at_once(api, at, 10)
    with _at(await _start(at["one"]) - timedelta(days=1)):
        await _ok(await api.post(f"{page}/days/{at['days'][1]}/cancel", headers=keyed(at["parent"])))
        said = (await _ok(await api.get(page, headers=at["parent"])))["cancelTerms"]["summary"]
    assert said.startswith("Free cancellation: ") and " sends $75 back" in said and "%" not in said
