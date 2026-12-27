import httpx

from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _drop_first_day, _reported_order


async def _asked(api: httpx.AsyncClient, coach: dict[str, str]) -> tuple[str, str]:
    todo = (await api.get("/v1/todo/thread", headers=coach)).json()
    [mine] = [a["confirm"]["text"] for row in todo["open"] if row["kind"] == "claim" for a in row["actions"] if a["key"] == "yes"]
    money = (await api.get("/v1/money/ledger", headers=coach)).json()
    [there] = [a["confirm"] for row in money["pending"] for a in row["actions"] if a["key"] == "gotIt"]
    return mine, there


async def test_got_it_names_what_goes_back_in_to_do_as_it_does_in_money(api: httpx.AsyncClient) -> None:
    coach, _parent, event, _order, _noah, _leo = await _reported_order(api)
    for text in await _asked(api, coach):
        assert text.endswith("?") and "go back" not in text
    await _drop_first_day(api, coach, event)
    for text in await _asked(api, coach):
        assert text.endswith("? Part of it was cancelled, so $150 has to go back next.")


async def test_after_a_late_cancel_to_do_asks_what_money_asks(api: httpx.AsyncClient) -> None:
    coach, parent, event, _order, _noah, _leo = await _reported_order(api)
    wish = {"eventId": event}
    asked = await api.post("/v1/registrations/cancel-preview", headers=parent, json=wish)
    done = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={**wish, "version": asked.json()["version"], "reasonKey": "sick"})
    assert done.is_success, done.text[:300]
    mine, there = await _asked(api, coach)
    assert mine.partition("?")[2] == there.partition("?")[2]
