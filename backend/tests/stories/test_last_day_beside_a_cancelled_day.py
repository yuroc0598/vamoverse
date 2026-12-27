import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _card_coach, _dave_family, _pay
from tests.stories.test_order_payment_day_move import _camp

RAINED, SENDS, CARD = 5000, "You send $50 back by Venmo.", "goes back to the card ($50 + $"


async def _signed_up(api: httpx.AsyncClient, coach: dict[str, str], dave: dict[str, str], event_id: str, option_id: str, player: str, method: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={"entries": [{"playerId": player, "optionId": option_id}], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    reg = made.json()["registrations"][0]["id"]
    if method == "card":
        await _pay(api, reg)
    else:
        assert (await api.post(f"/v1/host/registrations/{reg}/mark-paid", headers=keyed(coach), json={})).is_success
    return reg


async def _take_off(api: httpx.AsyncClient, coach: dict[str, str], reg: str, day: str) -> dict:
    url = f"/v1/host/registrations/{reg}/days/takeoff"
    look = await api.post(f"{url}-preview", headers=coach, json={"dayIds": [day]})
    assert look.status_code == 200, look.text[:300]
    done = await api.post(url, headers=keyed(coach), json={"dayIds": [day], "version": look.json()["version"], "reasonKey": "sick"})
    assert done.status_code == 200, done.text[:300]
    return done.json()


async def _given_back(reg: str, method: str) -> list[int]:
    if method == "card":
        rows = await db.db.query(
            "SELECT r.amount_cents AS cents FROM payment_refunds r JOIN payments p ON p.id = r.payment_id WHERE p.registration_id = $1 ORDER BY r.id",
            [reg],
        )
    else:
        rows = await db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE registration_id = $1 ORDER BY created_at", [reg])
    return [row["cents"] for row in rows]


@pytest.mark.parametrize("method", ["venmo", "card"])
@pytest.mark.parametrize("order", [(0, 2), (2, 0)], ids=["first then last", "last then first"])
async def test_the_last_scheduled_day_closes_the_sign_up(api: httpx.AsyncClient, method: str, order: tuple[int, int]) -> None:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, 3)
    _parent, noah, leo, dave = await _dave_family(api)
    reg = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], method)
    other = await _signed_up(api, coach, dave, event_id, option_id, leo["id"], method)
    rain = await api.post(f"/v1/host/events/{event_id}/days/{days[1]}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert rain.is_success, rain.text[:300]
    assert await _given_back(reg, method) == [RAINED]
    first = await _take_off(api, coach, reg, days[order[0]])
    assert (first["wholeRemoved"], first["registration"]["status"]) == (False, "confirmed")
    last = await _take_off(api, coach, reg, days[order[1]])
    assert (last["wholeRemoved"], last["registration"]["status"]) == (True, "cancelled")
    for answer in (first, last):
        assert (SENDS if method == "venmo" else CARD) in answer["message"]
    assert await _given_back(reg, method) == [RAINED, 5000, 5000]
    assert await _given_back(other, method) == [RAINED]

    page = (await api.get(f"/v1/events/{event_id}", headers=dave)).json()
    assert page["options"][0]["seatsLeft"] == 19
    assert {row["playerName"]: row["status"] for row in page["myRegistrations"]} == {"Noah Kim": "cancelled", "Leo Kim": "confirmed"}
    host = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    assert (host["counts"]["confirmed"], host["counts"]["text"], host["options"][0]["seatsLeft"]) == (1, "1 signed up", 19)
    mine = await api.get(f"/v1/registrations/{reg}", headers=dave)
    assert (mine.status_code, mine.json()["registration"]["status"]) == (200, "cancelled"), mine.text[:300]
    again = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], method)
    [row] = await db.db.query("SELECT status, day_ids FROM event_registrations WHERE id = $1", [again])
    assert row["status"] == "confirmed"
    assert again != reg


@pytest.mark.parametrize("method", ["venmo", "card"])
async def test_calling_off_the_last_day_somebody_has_closes_the_sign_up(api: httpx.AsyncClient, method: str) -> None:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, 3)
    _parent, noah, leo, dave = await _dave_family(api)
    reg = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], method)
    other = await _signed_up(api, coach, dave, event_id, option_id, leo["id"], method)
    for day in (days[0], days[2]):
        assert (await _take_off(api, coach, reg, day))["wholeRemoved"] is False
    rain = await api.post(f"/v1/host/events/{event_id}/days/{days[1]}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert rain.is_success, rain.text[:300]
    assert await _given_back(reg, method) == [5000, 5000, RAINED]
    assert await _given_back(other, method) == [RAINED]
    rows = await db.db.query("SELECT player_name AS name, status FROM event_registrations WHERE event_id = $1", [event_id])
    assert {row["name"]: row["status"] for row in rows} == {"Noah Kim": "cancelled", "Leo Kim": "confirmed"}
    host = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    assert (host["counts"]["text"], host["options"][0]["seatsLeft"]) == ("1 signed up", 19)
    again = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], method)
    [row] = await db.db.query("SELECT status, price_cents FROM event_registrations WHERE id = $1", [again])
    assert (row["status"], row["price_cents"]) == ("confirmed", 10000)


async def test_a_camp_that_loses_every_day_stays_as_it_was(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, 2)
    _parent, noah, _leo, dave = await _dave_family(api)
    reg = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], "venmo")
    for day in days:
        rain = await api.post(f"/v1/host/events/{event_id}/days/{day}/cancel", headers=keyed(coach), json={"reason": "Rain"})
        assert rain.is_success, rain.text[:300]
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg])
    assert row["status"] == "confirmed"
    assert await _given_back(reg, "venmo") == [7500, 7500]


async def test_a_past_day_still_counts_as_attended(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach, 3)
    _parent, noah, _leo, dave = await _dave_family(api)
    reg = await _signed_up(api, coach, dave, event_id, option_id, noah["id"], "venmo")
    await db.db.query("UPDATE event_days SET starts_at = now() - interval '5 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [days[0]])
    await _take_off(api, coach, reg, days[1])
    last = await _take_off(api, coach, reg, days[2])
    assert (last["wholeRemoved"], last["registration"]["status"]) == (False, "confirmed")
    [row] = await db.db.query("SELECT day_ids, price_cents FROM event_registrations WHERE id = $1", [reg])
    assert (row["day_ids"], row["price_cents"]) == ([days[0]], 5000)
    assert await _given_back(reg, "venmo") == [5000, 5000]
