import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _cancel, _coach, _day_ids, _family, _order_signup, _preview


async def _leo_left(api: httpx.AsyncClient, first_in: int, *, paid: bool = False) -> tuple[dict[str, str], str, str, str, str, str]:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, first_in, first_in + 3, methods=["venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    if paid:
        for reg_id in (noah, leo):
            await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
        open_rows = await db.db.query("SELECT 1 FROM event_registrations WHERE event_id = $1 AND payment_status <> 'paid_external'", [event_id])
        assert not open_rows
    quote = await _preview(api, parent, event_id, [leo_id])
    left = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert left.is_success, left.text[:300]
    return parent, event_id, noah, leo, noah_id, leo_id


def _names(quote: dict) -> list[str]:
    return [player["name"] for player in quote["players"]]


@pytest.mark.parametrize(
    ("first_in", "paid", "closed", "to_pay"), [(5, False, "late_cancelled", 22500), (5, True, "cancelled", 0), (20, False, "cancelled", 15000)]
)
async def test_the_other_child_stays_open_everywhere(api: httpx.AsyncClient, database: db.Db, first_in: int, paid: bool, closed: str, to_pay: int) -> None:
    parent, event_id, noah, leo, noah_id, _ = await _leo_left(api, first_in, paid=paid)
    [gone] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [leo])
    assert gone["status"] == closed
    page = await api.get(f"/v1/registrations/{noah}", headers=parent)
    assert page.status_code == 200, page.text[:300]
    assert (page.json()["balanceDueCents"], _names(page.json()["cancelQuote"]), page.json()["groupPlayers"]) == (to_pay, ["Noah Kim"], "Noah Kim")
    other = await api.get(f"/v1/registrations/{leo}", headers=parent)
    assert (other.status_code, other.json()["headline"]["title"], other.json()["cancelQuote"], other.json()["groupPlayers"]) == (
        200,
        "Cancelled",
        None,
        "Leo Kim",
    )
    assert other.json()["groupLine"] == page.json()["groupLine"]
    first_day = (await _day_ids(event_id))[0]
    for whom in ({}, {"playerIds": [noah_id]}):
        day = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day, **whom})
        assert (day.status_code, _names(day.json())) == (200, ["Noah Kim"]), day.text[:300]
        whole = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, **whom})
        assert (whole.status_code, _names(whole.json())) == (200, ["Noah Kim"]), whole.text[:300]


async def test_a_day_for_the_child_who_left_is_refused_with_the_other_one_open(api: httpx.AsyncClient, database: db.Db) -> None:
    parent, event_id, noah, leo, _noah_id, leo_id = await _leo_left(api, 5)
    first_day = (await _day_ids(event_id))[0]
    asked = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day, "playerIds": [leo_id]})
    assert (asked.status_code, asked.json()["error"]["details"]["reason"]) == (409, "registration_cancelled")
    assert _names(asked.json()["error"]["details"]["cancelQuote"]) == ["Noah Kim"]
    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": first_day, "reasonKey": "sick"})
    assert done.is_success, done.text[:300]
    assert done.json()["message"].endswith("$187.50 is left to pay.")
    rows = {r["id"]: r for r in await db.db.query("SELECT id, status, price_cents AS cents FROM event_registrations WHERE event_id = $1", [event_id])}
    assert (rows[leo]["status"], rows[leo]["cents"], rows[noah]["status"], rows[noah]["cents"]) == ("late_cancelled", 7500, "confirmed", 11250)


async def test_both_children_are_named_while_both_are_signed_up(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 20, 23, methods=["venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    page = await api.get(f"/v1/registrations/{noah}", headers=parent)
    assert (page.json()["groupPlayers"], page.json()["balanceDueCents"]) == ("Noah and Leo", 30000)


async def test_the_bill_of_both_can_still_be_paid_from_money(api: httpx.AsyncClient, database: db.Db) -> None:
    parent, _, noah, leo, _, _ = await _leo_left(api, 5)
    ledger = await api.get("/v1/money/ledger", headers=parent)
    [bill] = [
        row
        for row in ledger.json()["pending"]
        if {noah, leo} & {str(v) for a in row["actions"] for v in a["input"].values()} or "Noah and Leo" in str(row.get("title"))
    ]
    assert "$225" in str(bill)
    page = await api.get(f"/v1/registrations/{noah}", headers=parent)
    assert (page.status_code, page.json()["howToPay"]["amountCents"], page.json()["howToPay"]["venmo"]["handle"]) == (200, 22500, "coachvenmo"), page.text[:300]
    sent = await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
