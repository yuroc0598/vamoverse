from datetime import date, timedelta

import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_camp_day_by_day import PRICE, _world
from tests.stories.test_sequential_day_fee import _camp, _coach, _day_ids, _family, _order


@pytest.mark.parametrize("whole", [True, False])
async def test_one_child_is_cancelled_with_the_answer_that_was_asked_for_that_child(api: httpx.AsyncClient, database: db.Db, whole: bool) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event, option = await _camp(api, coach, [5, 8])
    await _order(api, parent, event, option, [noah, leo])
    path = "/v1/registrations/cancel" if whole else "/v1/registrations/days/cancel"
    at = {"eventId": event} if whole else {"dayId": (await _day_ids(event))[0]}
    both = (await api.post(f"{path}-preview", headers=keyed(parent), json=at)).json()
    only = (await api.post(f"{path}-preview", headers=keyed(parent), json={**at, "playerIds": [leo]})).json()
    assert [p["playerId"] for p in only["players"]] == [leo]
    assert only["players"][0]["money"] == next(p["money"] for p in both["players"] if p["playerId"] == leo)
    wish = {**at, "playerIds": [leo], "reasonKey": "sick"}
    stale = await api.post(path, headers=keyed(parent), json={**wish, "version": both["version"]})
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed")
    done = await api.post(path, headers=keyed(parent), json={**wish, "version": only["version"]})
    assert done.is_success, done.text[:300]


async def test_the_second_question_names_only_what_is_cancelled_now(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event, option = await _camp(api, coach, [5, 8])
    await _order(api, parent, event, option, [noah, leo])
    day = {"dayId": (await _day_ids(event))[0], "playerIds": [noah]}
    asked = (await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json=day)).json()
    first = asked["players"][0]["money"]
    assert (first["owedCents"], first["lateFeeCents"], first["remainingBillCents"]) == (7500, 3750, 26250)
    gone = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={**day, "version": asked["version"], "reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    rest = {"eventId": event, "playerIds": [noah]}
    asked = (await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json=rest)).json()
    money = asked["players"][0]["money"]
    assert (money["owedCents"], money["lateFeeCents"], money["back"]["totalCents"]) == (7500, 3750, 3750), "the first day's fee isn't part of this question"
    assert (money["remainingBillCents"], money["feePercent"]) == (22500, 50)
    done = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={**rest, "version": asked["version"], "reasonKey": "sick"})
    assert "$225 is left to pay" in done.json()["message"]


@pytest.mark.parametrize("paid", ["open", "reported", "received", "card"])
async def test_each_question_names_only_the_part_that_is_cancelled_now(api: httpx.AsyncClient, database: db.Db, paid: str) -> None:
    at = await _world(api, paid, 50)
    parent, leo = at["parent"], at["ids"]["leo"]
    steps = [("/v1/registrations/days/cancel", {"dayId": at["days"][0]}), ("/v1/registrations/cancel", {"eventId": at["event"]})]
    for path, what in steps:
        wish = {**what, "playerIds": [leo]}
        asked = (await api.post(f"{path}-preview", headers=keyed(parent), json=wish)).json()
        [player] = asked["players"]
        money = player["money"]
        charged = money.get("chargedCents") or money["paidCents"] or money["owedCents"]
        assert (charged - money["cardFeeKeptCents"], money["lateFeeCents"], money["back"]["totalCents"]) == (PRICE // 2, PRICE // 4, PRICE // 4)
        assert charged == money["back"]["totalCents"] + money["lateFeeCents"] + money["cardFeeKeptCents"], "the rows add up"
        assert ((money["cardFeeKeptCents"] > 0), money["feePercent"]) == (paid == "card", 50)
        assert money.get("reportedCents") == (PRICE if paid == "reported" else None)
        done = await api.post(path, headers=keyed(parent), json={**wish, "version": asked["version"], "reasonKey": "sick"})
        assert done.is_success, done.text[:300]


async def test_every_child_brings_its_own_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event, option = await _camp(api, coach, [5, 8])
    await _order(api, parent, event, option, [noah, leo])
    first, second = await _day_ids(event)

    async def asked(path: str, **what: object) -> dict:
        return (await api.post(f"{path}-preview", headers=keyed(parent), json=what)).json()

    def days(quote: dict) -> dict[str, list[str]]:
        return {p["playerId"]: [d["id"] for d in p["days"]] for p in quote["players"]}

    whole, day = "/v1/registrations/cancel", "/v1/registrations/days/cancel"
    quote = await asked(day, dayId=first, playerIds=[leo])
    assert days(quote) == {leo: [first]}
    gone = await api.post(day, headers=keyed(parent), json={"dayId": first, "playerIds": [leo], "version": quote["version"], "reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    both = await asked(whole, eventId=event)
    assert days(both) == {noah: [first, second], leo: [second]}
    assert days(await asked(whole, eventId=event, playerIds=[noah])) == {noah: [first, second]}
    assert days(await asked(whole, eventId=event, playerIds=[leo])) == {leo: [second]}
    old = await api.post(whole, headers=keyed(parent), json={"eventId": event, "playerIds": [noah], "version": both["version"], "reasonKey": "sick"})
    [fresh] = old.json()["error"]["details"]["cancelQuote"]["players"]
    assert (old.status_code, [d["id"] for d in fresh["days"]]) == (409, [first, second])


@pytest.mark.parametrize(("first_in", "steps", "fees"), [(5, ["all"], [465]), (5, ["0", "all"], [231, 234]), (30, ["all"], [0]), (30, ["0", "all"], [0, 0])])
async def test_paid_by_card_every_question_adds_up(api: httpx.AsyncClient, database: db.Db, first_in: int, steps: list[str], fees: list[int]) -> None:
    at = await _world(api, "card", 50, first_in)
    asked = []
    for step in steps:
        path = "/v1/registrations/cancel" if step == "all" else "/v1/registrations/days/cancel"
        what = {"playerIds": [at["ids"]["leo"]], **({"eventId": at["event"]} if step == "all" else {"dayId": at["days"][int(step)]})}
        quote = (await api.post(f"{path}-preview", headers=keyed(at["parent"]), json=what)).json()
        money = quote["players"][0]["money"]
        charged = money.get("chargedCents") or money["paidCents"]
        assert charged == money["back"]["totalCents"] + money["lateFeeCents"] + money["cardFeeKeptCents"], (step, money)
        asked.append((charged, money["cardFeeKeptCents"]))
        assert (await api.post(path, headers=keyed(at["parent"]), json={**what, "version": quote["version"], "reasonKey": "sick"})).is_success
    assert (sum(c for c, _ in asked), [fee for _, fee in asked]) == (PRICE + 465, fees)


async def test_the_page_and_the_camp_name_the_childs_own_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event, option = await _camp(api, coach, [5, 8])
    regs = dict(zip((noah, leo), await _order(api, parent, event, option, [noah, leo]), strict=True))

    async def lines(kid: str) -> tuple[str | None, str | None]:
        page = (await api.get(f"/v1/registrations/{regs[kid]}", headers=parent)).json()
        found = (await api.get(f"/v1/events/{event}", headers=parent)).json()["myRegistrations"]
        return page["ownLine"], next(r["daysText"] for r in found if r["playerId"] == kid)

    assert (await lines(noah), await lines(leo)) == ((None, None), (None, None))
    day = {"dayId": (await _day_ids(event))[0], "playerIds": [leo]}
    quote = (await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json=day)).json()
    await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={**day, "version": quote["version"], "reasonKey": "sick"})
    first, second = (f"{date.today() + timedelta(days=n):%b %-d}" for n in (5, 8))
    page, found = await lines(leo)
    assert page is not None and page.startswith("Leo Kim · Winter Junior Camp") and second in page and first not in page
    assert found == second
    page, found = await lines(noah)
    assert page is not None and page.startswith("Noah Kim · ") and first in page and second in page
    assert found is None
