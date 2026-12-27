import httpx
import pytest

from app.core import db
from app.shared.fees import processing_fee_cents
from tests.stories.conftest import keyed
from tests.stories.test_camp_day_by_day import _world
from tests.stories.test_paid_part_details import _paid, _two_children

PAGE = {"camp": "/v1/registrations", "class": "/v1/bookings"}


async def _late(api: httpx.AsyncClient, kind: str) -> tuple[dict[str, str], dict[str, str], str, str]:
    if kind == "camp":
        at = await _world(api, "open", 50, 5)
        return at["coach"], at["parent"], at["noah"], at["leo"]
    coach, parent, noah, leo, _ = await _two_children(api, kind)
    await db.db.query("UPDATE bookings SET cancel_window_hours = 24, late_cancel_fee_pct = 50")
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours'")
    return coach, parent, noah, leo


@pytest.mark.parametrize(
    ("mix", "ways"),
    [
        ("paid+open", {"coach_sends": 1, "off_bill": 1}),
        ("reported+open", {"if_arrived": 1, "off_bill": 1}),
        ("paid+reported", {"coach_sends": 1, "if_arrived": 1}),
        ("open+open", {"off_bill": 2}),
        ("paid+paid", {"coach_sends": 2}),
    ],
)
@pytest.mark.parametrize("kind", ["camp", "class"])
async def test_both_leave_late_and_every_way_has_its_own_half(api: httpx.AsyncClient, database: db.Db, kind: str, mix: str, ways: dict[str, int]) -> None:
    coach, parent, noah, leo = await _late(api, kind)
    for ref, how in zip((noah, leo), mix.split("+"), strict=True):
        if how == "paid":
            await _paid(api, coach, kind, ref, "venmo")
        if how == "reported":
            sent = await api.post(f"{PAGE[kind]}/{ref}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
            assert sent.is_success, sent.text[:300]
    quote = (await api.get(f"{PAGE[kind]}/{leo}", headers=parent)).json()["cancelQuote"]
    half = {"camp": 7500, "class": 1500}[kind]
    back = quote["together"]["back"]
    said: dict[str, int] = {}
    for line in back["lines"]:
        said[line["way"]] = said.get(line["way"], 0) + line["priceCents"]
    assert said == {way: times * half for way, times in ways.items()}
    together = quote["together"]
    assert (back["totalCents"], together["lateFeeCents"]) == (2 * half, 2 * half)
    order = ["card", "coach_sends", "if_arrived", "off_bill"]
    assert together["backByWay"] == [{"way": way, "cents": ways[way] * half} for way in order if way in ways]
    assert together["comesBackCents"] == ways.get("coach_sends", 0) * half
    assert together["receivedCents"] == mix.split("+").count("paid") * 2 * half
    for player in quote["players"]:
        assert player["money"]["back"]["totalCents"] == player["money"]["lateFeeCents"] == half
        assert sum(part["cents"] for part in player["money"]["backByWay"]) == half


async def test_a_card_and_a_venmo_payment_come_back_each_its_own_way(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, noah, leo = await _late(api, "camp")
    await _paid(api, coach, "camp", noah, "venmo")
    opened = await api.post(f"/v1/registrations/{leo}/pay-balance", headers=keyed(parent), json={})
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": opened.json()["checkoutUrl"].split("id=")[1]})
    together = (await api.get(f"/v1/registrations/{leo}", headers=parent)).json()["cancelQuote"]["together"]
    fee = processing_fee_cents(15000)
    assert (together["receivedCents"], together["cardFeeKeptCents"], together["comesBackCents"]) == (30000 + fee, fee, 15000)
    assert together["backByWay"] == [{"way": "card", "cents": 7500}, {"way": "coach_sends", "cents": 7500}]
