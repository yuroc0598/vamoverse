import re

import httpx
import pytest

from app.core import db
from app.domains.payments.service.core import execute_refunds
from app.shared.format import format_money
from tests.stories.conftest import keyed
from tests.stories.test_camp_spot_fees import _camp, _card_coach, _family_two, _in, _pay_order, _weekday

PAID = 30927


class _Camp:
    def __init__(self, api: httpx.AsyncClient) -> None:
        self.api = api

    async def open(self, first_in: int, days: tuple[int, ...], price: int) -> None:
        self.coach, _ = await _card_coach(self.api)
        self.event, option = await _camp(self.api, self.coach, _in(first_in), _in(first_in + days[-1]), price, weekdays=[_weekday(first_in + d) for d in days])
        self.parent, noah, leo = await _family_two(self.api)
        entries = [{"playerId": noah, "optionId": option}, {"playerId": leo, "optionId": option}]
        body = {"entries": entries, "photoConsent": True, "method": "card"}
        made = await self.api.post(f"/v1/events/{self.event}/registrations", headers=keyed(self.parent), json=body)
        await _pay_order(self.api, made)
        self.kids = {"noah": noah, "leo": leo}
        self.regs = dict(zip(("noah", "leo"), [r["id"] for r in made.json()["registrations"]], strict=True))
        self.days = [r["id"] for r in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [self.event])]

    async def step(self, what: str) -> None:
        who, _, day = what.partition(" ")
        if who == "rain":
            done = await self.api.post(f"/v1/host/events/{self.event}/days/{self.days[int(day)]}/cancel", headers=keyed(self.coach), json={"reason": "rain"})
            assert done.is_success, done.text[:300]
        elif who == "removed":
            done = await self.api.post(f"/v1/host/registrations/{self.regs[day]}/remove", headers=keyed(self.coach), json={"refund": "full"})
            assert done.is_success, done.text[:300]
        elif who == "off":
            done = await self.api.post(f"/v1/host/events/{self.event}/cancel", headers=keyed(self.coach), json={"reason": "rain"})
            assert done.is_success, done.text[:300]
        else:
            await self._family(who, day)

    async def _family(self, who: str, day: str) -> None:
        ids = [self.kids[who]]
        path = "/v1/registrations/days/cancel" if day else "/v1/registrations/cancel"
        wish = {"dayId": self.days[int(day)], "playerIds": ids} if day else {"eventId": self.event, "playerIds": ids}
        before = await self._back()
        asked = await self.api.post(f"{path}-preview", headers=keyed(self.parent), json=wish)
        assert asked.is_success, asked.text[:300]
        named = asked.json()["players"][0]["money"]["back"]["totalCents"]
        done = await self.api.post(path, headers=keyed(self.parent), json={**wish, "version": asked.json()["version"], "reasonKey": "sick"})
        assert done.is_success, done.text[:300]
        assert await self._back() - before == named, "what the question named is what came"
        if named:
            assert f"{format_money(named)} is on its way back" in done.json()["message"]

    async def _back(self) -> int:
        await execute_refunds(db.db)
        assert await execute_refunds(db.db) == 0, "a second look finds no work"
        [open_] = await db.db.query(
            "SELECT count(*)::int AS n FROM payments WHERE refund_requested_cents > refunded_cents OR fee_refund_requested_cents > fee_refunded_cents"
        )
        assert open_["n"] == 0, "no refund is left behind"
        rows = await db.db.query(
            "SELECT p.amount_cents + p.processing_fee_cents AS paid, COALESCE(sum(r.amount_cents + r.processing_fee_cents), 0)::int AS back"
            " FROM payments p LEFT JOIN payment_refunds r ON r.payment_id = p.id GROUP BY p.id"
        )
        assert all(row["back"] <= row["paid"] for row in rows), "nobody gets more back than was paid for that child"
        return sum(row["back"] for row in rows)

    async def in_money(self) -> int:
        rows = [r for m in (await self.api.get("/v1/money/ledger", headers=self.parent)).json()["completed"] for r in m["rows"]]
        return sum(round(float(re.sub(r"[+$,]", "", r["amountText"])) * 100) for r in rows if r["amountText"].startswith("+"))


@pytest.mark.parametrize(
    ("first_in", "second", "steps", "back"),
    [
        (30, 3, ["rain 0", "noah"], 3 * 7731),
        (30, 3, ["rain 0", "noah 1"], 3 * 7731),
        (30, 3, ["rain 0", "leo", "noah"], PAID),
        (30, 3, ["rain 0", "removed noah", "removed leo"], PAID),
        (30, 3, ["rain 0", "off"], PAID),
        (30, 3, ["rain 1", "rain 0"], PAID),
        (30, 3, ["noah 0", "noah"], 2 * 7731),
        (30, 3, ["noah 0", "rain 1", "leo"], PAID),
        (30, 3, ["leo 1", "noah 1", "off"], PAID),
        (5, 3, ["rain 0", "noah"], 3 * 7731),
        (5, 3, ["rain 0", "noah 1", "off"], PAID),
        (5, 1, ["rain 0", "noah"], 2 * 7731 + 3750),
        (5, 1, ["rain 0", "noah 1"], 2 * 7731 + 3750),
        (5, 1, ["rain 0", "noah 1", "leo"], 2 * 7731 + 2 * 3750),
        (5, 1, ["noah 0", "off"], PAID - 231),
    ],
)
async def test_every_cent_that_is_announced_arrives(api: httpx.AsyncClient, first_in: int, second: int, steps: list[str], back: int) -> None:
    camp = _Camp(api)
    await camp.open(first_in, (0, second), 15000)
    for step in steps:
        await camp.step(step)
    assert await camp._back() == back == await camp.in_money()


@pytest.mark.parametrize(
    "steps",
    [["rain 0", "noah", "leo"], ["noah 2", "leo 0", "off"], ["rain 2", "rain 1", "rain 0"], ["leo", "removed noah"], ["rain 1", "leo 0", "leo 2", "noah"]],
)
async def test_three_days_at_an_uneven_price_come_back_to_the_last_cent(api: httpx.AsyncClient, steps: list[str]) -> None:
    camp = _Camp(api)
    await camp.open(30, (0, 1, 2), 10000)
    [paid] = await db.db.query("SELECT sum(amount_cents + processing_fee_cents)::int AS n FROM payments WHERE status = 'succeeded'")
    for step in steps:
        await camp.step(step)
    assert await camp._back() == paid["n"] == await camp.in_money()
