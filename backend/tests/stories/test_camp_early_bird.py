import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _coach() -> tuple[dict, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


def _event(early_price: int | None, early_until: str | None) -> dict:
    option: dict = {"label": "Whole camp", "priceCents": 30000}
    if early_price is not None:
        option["earlyPriceCents"] = early_price
    if early_until is not None:
        option["earlyUntil"] = early_until
    return {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Junior Camp",
        "audience": "adults",
        "capacity": 10,
        "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["cash"],
        "options": [option],
    }


async def test_early_bird_needs_both_sides(api: httpx.AsyncClient) -> None:
    _, coach = await _coach()
    only_price = await api.post("/v1/host/events", headers=coach, json=_event(25000, None))
    assert refusal(only_price)[0:2] == (400, "bad_request"), only_price.text[:200]
    only_date = await api.post("/v1/host/events", headers=coach, json=_event(None, world.in_days(5)))
    assert refusal(only_date)[0:2] == (400, "bad_request"), only_date.text[:200]


async def test_early_bird_must_be_below_regular(api: httpx.AsyncClient) -> None:
    _, coach = await _coach()
    too_high = await api.post("/v1/host/events", headers=coach, json=_event(30000, world.in_days(5)))
    assert refusal(too_high)[0:2] == (400, "bad_request"), too_high.text[:200]
    too_low = await api.post("/v1/host/events", headers=coach, json=_event(50, world.in_days(5)))
    assert refusal(too_low)[0:2] == (400, "bad_request"), too_low.text[:200]


async def test_priceless_camp_cannot_take_money(api: httpx.AsyncClient) -> None:
    _, coach = await _coach()
    free = {**_event(None, None), "methods": [], "options": [{"label": "Whole camp", "priceCents": 0}]}
    assert (await api.post("/v1/host/events", headers=coach, json=free)).status_code == 201
    paid_free = await api.post("/v1/host/events", headers=coach, json={**free, "methods": ["cash"]})
    assert paid_free.status_code == 201, paid_free.text[:200]
    blocked = await api.post(f"/v1/host/events/{paid_free.json()['event']['id']}/publish", headers=coach)
    assert blocked.status_code == 400, blocked.text[:200]
    assert "price" in blocked.json()["error"]["details"]["missing"]


async def test_quote_locks_early_price_while_open(api: httpx.AsyncClient) -> None:
    _, coach = await _coach()
    made = await api.post("/v1/host/events", headers=coach, json=_event(25000, world.in_days(5)))
    assert made.status_code == 201, made.text[:200]
    detail = made.json()
    event = detail["event"]
    [option] = detail["options"]
    person = await world.player("Leo Kim")
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    quote = await api.post(f"/v1/events/{event['id']}/options/{option['id']}/quote", headers=await on_the_phone(person), json={"playerIds": [mine["id"]]})
    assert quote.status_code == 200, quote.text[:200]
    assert quote.json()["option"]["priceCents"] == 25000


async def _held_card_signup(api: httpx.AsyncClient) -> tuple[str, str, dict[str, str]]:
    _, coach = await _coach()
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    made = await api.post("/v1/host/events", headers=keyed(coach), json={**_event(25000, world.in_days(5)), "methods": ["card"]})
    assert made.status_code == 201, made.text[:200]
    event_id, option_id = made.json()["event"]["id"], made.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    person = await world.player("Leo Kim")
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    phone = await on_the_phone(person)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": mine["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code == 201, signed.text[:300]
    return signed.json()["registrations"][0]["id"], option_id, phone


async def test_held_early_bird_opens_its_payment_again(api: httpx.AsyncClient) -> None:
    reg_id, _, phone = await _held_card_signup(api)
    opened = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(phone))
    assert opened.status_code == 200, opened.text[:300]
    [row] = await _db.db.query("SELECT status, price_cents AS cents FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["status"], row["cents"]) == ("held", 25000)


async def test_held_early_bird_takes_the_full_price_once_it_is_over(api: httpx.AsyncClient) -> None:
    reg_id, option_id, phone = await _held_card_signup(api)
    await _db.db.query("UPDATE event_options SET early_until = $2 WHERE id = $1", [option_id, world.in_days(-1)])
    stopped = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(phone))
    [row] = await _db.db.query("SELECT price_cents AS cents FROM event_registrations WHERE id = $1", [reg_id])
    assert row["cents"] == 30000, stopped.text[:300]
