import httpx
import pytest

from app.core import db
from app.shared.format_money import format_money
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _card_coach, _dave_family, _pay, _register_both
from tests.stories.test_order_payment_day_move import _ask_to_move, _camp, _lines

PAID, REPORTED, PART = "paid", "reported", "part"
CASES = {
    "only day, venmo": (1, "venmo", PAID, [], [0], "You send $150 back by Venmo.", [15000]),
    "only day, cash": (1, "cash", PAID, [], [0], "You send $150 back in cash.", [15000]),
    "a day, others stay": (2, "venmo", PAID, [], [0], "You send $75 back by Venmo.", [7500]),
    "whole camp, venmo": (2, "venmo", PAID, [], [0, 1], "You send $150 back by Venmo.", [7500, 7500]),
    "whole camp, cash": (2, "cash", PAID, [], [0, 1], "You send $150 back in cash.", [7500, 7500]),
    "last day after the first": (2, "venmo", PAID, [0], [1], "You send $75 back by Venmo.", [7500, 7500]),
    "last of three after two": (3, "cash", PAID, [0, 1], [2], "You send $50 back in cash.", [5000, 5000, 5000]),
    "whole camp, card": (2, "card", PAID, [], [0, 1], "$154.79 goes back to the card ($150 + $4.79 card fee).", []),
    "only day, card": (1, "card", PAID, [], [0], "$154.79 goes back to the card ($150 + $4.79 card fee).", []),
    "not paid": (2, "venmo", None, [], [0, 1], "$150 comes off the open bill.", []),
    "only day, not paid": (1, "cash", None, [], [0], "$150 comes off the open bill.", []),
    "reported": (2, "venmo", REPORTED, [], [0, 1], "Reported $150. If it arrived, you send $150 back. $150 comes off the open bill.", []),
    "only day, reported": (1, "venmo", REPORTED, [], [0], "Reported $150. If it arrived, you send $150 back. $150 comes off the open bill.", []),
    "half received, the rest reported": (
        2,
        "venmo",
        PART,
        [],
        [0, 1],
        "Reported $75. If it arrived, you send $75 back. $75 comes off the open bill. You send $75 back by Venmo.",
        [7500],
    ),
}


async def _signed_up(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, option_id: str, method: str, paid: str | None) -> str:
    _parent, noah, _leo, dave = await _dave_family(api)
    entries = [{"playerId": noah["id"], "optionId": option_id}]
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(dave), json={"entries": entries, "photoConsent": True, "method": method})
    assert made.status_code == 201, made.text[:300]
    reg = made.json()["registrations"][0]["id"]
    if paid == PAID and method == "card":
        await _pay(api, reg)
    elif paid == PAID:
        assert (await api.post(f"/v1/host/registrations/{reg}/mark-paid", headers=keyed(coach), json={})).is_success
    elif paid is not None:
        assert (await api.post(f"/v1/registrations/{reg}/mark-sent", headers=keyed(dave), json={"method": method})).is_success
    if paid == PART:
        await db.db.query("UPDATE event_registrations SET paid_external_cents = 7500, balance_due_cents = 7500, sent_cents = 7500 WHERE id = $1", [reg])
    return reg


@pytest.mark.parametrize("case", CASES)
async def test_the_coach_reads_what_is_recorded(api: httpx.AsyncClient, case: str) -> None:
    count, method, paid, already, off, said, recorded = CASES[case]
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, count)
    reg = await _signed_up(api, coach, event_id, option_id, method, paid)
    url = f"/v1/host/registrations/{reg}/days/takeoff"
    for day in already:
        gone = await api.post(url, headers=keyed(coach), json={"dayIds": [days[day]], "reasonKey": "weather"})
        assert gone.is_success, gone.text[:300]
    asked = {"dayIds": [days[day] for day in off]}
    look = await api.post(f"{url}-preview", headers=coach, json=asked)
    assert look.status_code == 200, look.text[:300]
    done = await api.post(url, headers=keyed(coach), json={**asked, "version": look.json()["version"], "reasonKey": "weather"})
    assert done.status_code == 200, done.text[:300]
    assert [day["back"] for day in done.json()["results"]] == [day["back"] for day in look.json()["days"]]
    labels = ", ".join(day["dayLabel"] for day in look.json()["days"])
    assert done.json()["message"] == f"Noah Kim is off {labels}. {said}"
    due = await db.db.query("SELECT amount_cents, method FROM refunds_due WHERE registration_id = $1 ORDER BY created_at, id", [reg])
    assert [(row["amount_cents"], row["method"]) for row in due] == [(cents, method) for cents in recorded]
    [card] = await db.db.query(
        "SELECT COALESCE(sum(r.amount_cents + r.processing_fee_cents), 0)::int AS cents FROM payment_refunds r JOIN payments p ON p.id = r.payment_id"
        " WHERE p.registration_id = $1",
        [reg],
    )
    assert card["cents"] == (15479 if method == "card" else 0)


@pytest.mark.parametrize("method", ["card", "venmo", "cash"])
async def test_the_only_day_asked_to_move_names_the_whole_sum(api: httpx.AsyncClient, method: str) -> None:
    coach = await _card_coach(api)
    event_id, option_id, [day] = await _camp(api, coach, 1)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, method)
    for reg in regs:
        if method == "card":
            await _pay(api, reg["id"])
        else:
            await api.post(f"/v1/host/registrations/{reg['id']}/mark-paid", headers=keyed(coach), json={})
    change_id = await _ask_to_move(api, coach, event_id, day)
    asked = (await api.get(f"/v1/move-requests/{change_id}", headers=dave)).json()
    back = {booking["playerId"]: booking["back"]["totalCents"] for booking in asked["dates"][0]["bookings"]}
    paid = {child["id"]: 15000 for child in (noah, leo)}
    if method == "card":
        rows = await db.db.query(
            "SELECT r.player_id, p.amount_cents + p.processing_fee_cents AS cents FROM payments p JOIN event_registrations r ON r.id = p.registration_id"
        )
        paid = {row["player_id"]: row["cents"] for row in rows}
        assert sum(paid.values()) == 30927
    assert back == paid
    for headers in (dave, coach):
        assert await _lines(api, headers, order_id, event_id, method) == [
            ("Noah", 15000, False, f"{format_money(back[noah['id']])} back"),
            ("Leo", 15000, False, f"{format_money(back[leo['id']])} back"),
        ]
