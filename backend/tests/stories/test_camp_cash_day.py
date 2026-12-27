import httpx
import pytest

from app.core import db, text
from app.shared import time
from app.shared.format_money import format_money
from app.shared.wording import TO_PAY_COPY
from tests.stories.test_camp_day_accepted_terms import _cancel, _move_at_once, _ok, _start
from tests.stories.test_camp_whole_fee import _camp, _coach, _day_ids, _family, _order_signup

LA = "America/Los_Angeles"


async def _world(api: httpx.AsyncClient, method: str) -> dict:
    coach = await _coach(api)
    pat, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 21, 23, methods=["cash", "venmo"])
    noah_reg, leo_reg = await _order_signup(api, pat, event_id, option_id, noah, leo, method=method)
    [one, two] = await _day_ids(event_id)
    return {"coach": coach, "event": event_id, "one": one, "two": two, "pat": pat, "noah": noah, "leo": leo, "noah_reg": noah_reg, "leo_reg": leo_reg}


async def _bring(cents: int, day_id: str) -> tuple[str, list[str]]:
    start = await _start(day_id)
    page, listed = (time.format_date_time(start, LA, {"hour": None, "minute": None, **more}) for more in ({"weekday": None}, {}))
    return text.fill(TO_PAY_COPY["bringCashOn"], amount=format_money(cents), when=page), [
        text.fill(TO_PAY_COPY["bringCashCamp"], amount=format_money(cents), when=listed)
    ]


async def _said(api: httpx.AsyncClient, at: dict, reg: str) -> tuple[str, list[str]]:
    page = await _ok(await api.get(f"/v1/registrations/{reg}", headers=at["pat"]))
    pay = await _ok(await api.get("/v1/payments/to-pay", headers=at["pat"]))
    return page["headline"]["body"], [item["dueText"] for item in pay["items"]]


@pytest.mark.parametrize("days", [5, 22, 40])
async def test_cash_is_brought_on_the_day_the_camp_really_starts(api: httpx.AsyncClient, database: db.Db, days: int) -> None:
    at = await _world(api, "cash")
    assert await _said(api, at, at["noah_reg"]) == await _bring(30000, at["one"])
    await _move_at_once(api, at, days)
    first = at["one"] if days < 23 else at["two"]
    assert await _said(api, at, at["noah_reg"]) == await _bring(30000, first)


async def test_cash_after_a_child_gave_up_the_first_day(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, "cash")
    await _cancel(api, at, at["pat"], at["noah"], at["noah_reg"], "one")
    assert await _said(api, at, at["noah_reg"]) == await _bring(22500, at["one"])
    await _cancel(api, at, at["pat"], at["leo"], at["leo_reg"], "one")
    assert await _said(api, at, at["noah_reg"]) == await _bring(15000, at["two"])


async def test_pay_by_still_follows_the_late_fee_after_a_move(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, "venmo")
    before = await _said(api, at, at["noah_reg"])
    await _move_at_once(api, at, 5)
    assert await _said(api, at, at["noah_reg"]) == before
