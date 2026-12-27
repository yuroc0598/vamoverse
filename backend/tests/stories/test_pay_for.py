import httpx
import pytest

from app.core import db
from app.shared.fees import processing_fee_cents
from app.shared.format import name_list
from app.shared.time import format_date_time
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _family, _order_signup
from tests.stories.test_move_requests import _coach as _class_coach
from tests.stories.test_move_requests import _family as _class_family
from tests.stories.test_move_requests import _session_ids
from tests.stories.test_paid_part_details import EACH, OWN, _paid, _two_children

DAY = {"weekday": None, "hour": None, "minute": None}
PAGE = {"camp": "/v1/registrations", "class": "/v1/bookings"}


async def _open(api: httpx.AsyncClient, kind: str, ref: str, who: dict[str, str]) -> dict:
    return (await api.get(f"{PAGE[kind]}/{ref}", headers=who)).json()


async def _charged(api: httpx.AsyncClient, path: str, who: dict[str, str]) -> int:
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE status = 'pending'")
    opened = await api.post(path, headers=keyed(who), json={})
    assert opened.is_success, opened.text[:300]
    [row] = await db.db.query("SELECT sum(amount_cents + processing_fee_cents)::int AS cents FROM payments WHERE status = 'pending'")
    return row["cents"]


@pytest.mark.parametrize("way", ["venmo", "cash"])
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_the_page_names_only_who_is_still_open_and_asks_the_same_everywhere(api: httpx.AsyncClient, database: db.Db, kind: str, way: str) -> None:
    coach, parent, noah, leo, order_id = await _two_children(api, kind)
    if way == "cash":
        await db.db.query(f"UPDATE {'bookings' if kind == 'class' else 'event_registrations'} SET pay_method = 'cash'")
    both = await _open(api, kind, leo, parent)
    assert (set(both["payFor"]["ids"]), both["payFor"]["playersText"]) == ({noah, leo}, "Noah and Leo")
    assert both["payByCard"]["amountCents"] == both["howToPay"]["amountCents"] == 2 * EACH[kind]
    await _paid(api, coach, kind, noah, "venmo")
    page = await _open(api, kind, leo, parent)
    assert page["payFor"] == {"ids": [leo], "playersText": "Leo"}
    assert page["howToPay"]["amountCents"] == page["balanceDueCents"] == EACH[kind]
    fee = processing_fee_cents(EACH[kind])
    assert page["payByCard"] == {"amountCents": EACH[kind], "processingFeeCents": fee, "totalCents": EACH[kind] + fee}
    assert await _charged(api, f"{PAGE[kind]}/{leo}/pay-balance", parent) == EACH[kind] + fee
    assert await _charged(api, f"/v1/orders/{order_id}/pay-by-card", parent) == EACH[kind] + fee
    if kind == "camp":
        assert {part["child"] for part in page["parts"]} == {"Leo Kim"}
        assert sum(part["amountCents"] for part in page["parts"]) == EACH[kind]
    assert {player["name"] for player in page["cancelQuote"]["players"]} == {"Noah Kim", "Leo Kim"}
    mine = next(p for p in page["cancelQuote"]["players"] if (p.get("registrationId") or p.get("bookingId")) == leo)
    assert mine["money"]["paidCents"] == 0


async def test_a_card_paid_after_cash_keeps_its_fee_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, noah, leo, _ = await _two_children(api, "class")
    await _paid(api, coach, "class", noah, "venmo")
    opened = await api.post(f"/v1/bookings/{leo}/pay-balance", headers=keyed(parent), json={})
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": opened.json()["checkoutUrl"].split("id=")[1]})
    page = await _open(api, "class", leo, parent)
    fee = processing_fee_cents(3000)
    assert (page["paidCents"], page["paidFeeCents"]) == (3000 + fee, fee)
    [player] = [p for p in page["cancelQuote"]["players"] if p["bookingId"] == leo]
    assert player["money"]["chargedCents"] == player["money"]["back"]["totalCents"] == 3000 + fee


@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_a_split_bill_says_that_it_asks_for_both(api: httpx.AsyncClient, database: db.Db, kind: str) -> None:
    coach, parent, noah, leo, _ = await _two_children(api, kind)
    await _paid(api, coach, kind, noah, "cash")
    undone = await api.post(f"{OWN[kind][2]}/{noah}/mark-not-paid", headers=keyed(coach), json={})
    assert undone.is_success, undone.text[:300]
    rows = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    assert sorted(row["covers"] for row in rows) == sorted([[noah], [leo]])
    for ref in (noah, leo):
        page = await _open(api, kind, ref, parent)
        assert (set(page["payFor"]["ids"]), page["payFor"]["playersText"]) == ({noah, leo}, "Noah and Leo")
        assert (
            await _charged(api, f"{PAGE[kind]}/{ref}/pay-balance", parent)
            == page["payByCard"]["totalCents"]
            == 2 * EACH[kind] + processing_fee_cents(2 * EACH[kind])
        )


async def test_three_children_one_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _class_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexcoach'")
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=3500, methods=["card", "venmo", "cash"], audience="juniors", startTime="18:00")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    account, parent, noah, leo = await _class_family(api)
    mia = (await world.junior(account, "Mia Kim", 2016))["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mia])
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah, leo, mia], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    refs = {row["player_name"].split()[0]: row["id"] for row in await db.db.query("SELECT id, player_name FROM bookings")}
    await _paid(api, coach, "class", refs["Noah"], "cash")
    for name in ("Leo", "Mia"):
        page = await _open(api, "class", refs[name], parent)
        assert (set(page["payFor"]["ids"]), page["payFor"]["playersText"]) == ({refs["Leo"], refs["Mia"]}, "Leo and Mia")
        assert (page["payByCard"]["amountCents"], page["payByCard"]["totalCents"]) == (7000, 7000 + processing_fee_cents(7000))
    assert (await _open(api, "class", refs["Noah"], parent))["payFor"]["playersText"] == "Noah"


@pytest.mark.parametrize("own", [True, False])
async def test_own_days_are_named_after_a_day_was_called_off(api: httpx.AsyncClient, database: db.Db, own: bool) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 32, methods=["card", "venmo"])
    await _order_signup(api, parent, event_id, option_id, noah, leo, method="venmo")
    if not own:
        await db.db.query("UPDATE event_registrations SET day_ids = NULL")
    before = (await api.get(f"/v1/events/{event_id}", headers=parent)).json()
    assert {row["daysText"] for row in before["myRegistrations"]} == {None}
    last = before["days"][-1]["id"]
    gone = await api.post(f"/v1/host/events/{event_id}/days/{last}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert gone.is_success, gone.text[:300]
    after = (await api.get(f"/v1/events/{event_id}", headers=parent)).json()
    [text] = {row["daysText"] for row in after["myRegistrations"]}
    left = [day for day in after["days"] if day["status"] == "scheduled"]
    assert text == name_list([format_date_time(day["startsAt"], "America/Los_Angeles", DAY) for day in left])
    assert len(left) == len(after["days"]) - 1
