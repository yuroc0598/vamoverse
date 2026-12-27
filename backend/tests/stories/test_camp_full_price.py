import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


async def _camp_priced(
    api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, pricing: dict[str, object], *, weekdays: list[int] | None = None
) -> tuple[str, str]:
    body: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "pricing": pricing,
    }
    if weekdays is not None:
        body["schedule"] = {**body["schedule"], "weekdays": weekdays}  # type: ignore[dict-item]
    created = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def _pay_order(api: httpx.AsyncClient, made: httpx.Response) -> None:
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


_PAID_TOTAL_SQL = (
    "SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS total FROM payments "
    "WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded','refunded')"
)


async def test_146_per_day_price_is_accepted_and_quoted(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp_priced(api, coach, _in(9), _in(12), {"mode": "per_day", "pricePerDayCents": 8500}, weekdays=[_weekday(9), _weekday(12)])
    shown = await api.get(f"/v1/events/{event_id}", headers=coach)
    assert shown.is_success, shown.text[:200]
    assert shown.json()["event"]["pricing"] == {"mode": "per_day", "pricePerDayCents": 8500}
    [option] = [o for o in shown.json()["options"] if o["id"] == option_id]
    assert (option["priceCents"], option["currentPriceCents"], option["dayCount"], option["perDayCents"]) == (17000, 17000, 2, 8500)
    parent, noah_id, _leo_id = await _family_two(api)
    quoted = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=parent, json={"playerIds": [noah_id]})
    assert quoted.is_success, quoted.text[:300]
    assert quoted.json()["option"] == {"id": option_id, "label": "Whole camp", "priceCents": 17000, "dayCount": 2, "perDayCents": 8500}
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    [row] = await db.db.query("SELECT price_cents AS price, per_day_cents AS perday FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["price"], row["perday"]) == (17000, 8500)


async def test_146_per_day_cancels_use_the_entered_figure_exactly(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp_priced(
        api, coach, _in(9), _in(11), {"mode": "per_day", "pricePerDayCents": 8500}, weekdays=[_weekday(9), _weekday(10), _weekday(11)]
    )
    assert len(await _day_ids(event_id)) == 3
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    assert made.json()["order"] is None
    reg_id = made.json()["registration"]["id"]
    [first, second, third] = await _day_ids(event_id)
    backs = []
    for day in (first, second):
        preview = await api.get(f"/v1/registrations/{reg_id}/days/{day}/cancel-preview", headers=parent)
        assert preview.is_success, preview.text[:300]
        assert preview.json()["shareCents"] == 8500
        done = await api.post(f"/v1/registrations/{reg_id}/days/{day}/cancel", headers=keyed(parent))
        assert done.is_success, done.text[:300]
        backs.append(done.json()["refundedCents"])
    last = await api.post(f"/v1/registrations/{reg_id}/days/{third}/cancel", headers=keyed(parent))
    assert last.is_success, last.text[:300]
    backs.append(last.json()["refundedCents"])
    [paid] = await db.db.query(_PAID_TOTAL_SQL, [reg_id])
    assert sum(backs) == paid["total"]


async def test_146_full_price_splits_with_leftover_last(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp_priced(
        api, coach, _in(9), _in(11), {"mode": "full", "priceCents": 10000}, weekdays=[_weekday(9), _weekday(10), _weekday(11)]
    )
    parent, noah_id, _leo_id = await _family_two(api)
    quoted = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=parent, json={"playerIds": [noah_id]})
    assert quoted.json()["option"] == {"id": option_id, "label": "Whole camp", "priceCents": 10000, "dayCount": 3, "perDayCents": 3333}
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    reg_id = made.json()["registration"]["id"]
    [first, second, third] = await _day_ids(event_id)
    first_preview = await api.get(f"/v1/registrations/{reg_id}/days/{first}/cancel-preview", headers=parent)
    assert first_preview.json()["shareCents"] == 3333
    backs = []
    for day in (first, second, third):
        done = await api.post(f"/v1/registrations/{reg_id}/days/{day}/cancel", headers=keyed(parent))
        assert done.is_success, done.text[:300]
        backs.append(done.json()["refundedCents"])
    [paid] = await db.db.query(_PAID_TOTAL_SQL, [reg_id])
    assert sum(backs) == paid["total"]


async def test_146_old_signups_keep_their_price_basis(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp_priced(api, coach, _in(9), _in(12), {"mode": "per_day", "pricePerDayCents": 8500}, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    noah_reg = made.json()["registration"]["id"]
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"pricing": {"mode": "per_day", "pricePerDayCents": 9000}})
    assert edited.is_success, edited.text[:300]
    quoted = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=parent, json={"playerIds": [leo_id]})
    assert (quoted.json()["option"]["priceCents"], quoted.json()["option"]["perDayCents"]) == (18000, 9000)
    [first, _second] = await _day_ids(event_id)
    preview = await api.get(f"/v1/registrations/{noah_reg}/days/{first}/cancel-preview", headers=parent)
    assert preview.json()["shareCents"] == 8500

    full_id, full_option = await _camp_priced(api, coach, _in(9), _in(12), {"mode": "full", "priceCents": 15000}, weekdays=[_weekday(9), _weekday(12)])
    made2 = await api.post(
        f"/v1/events/{full_id}/registrations",
        headers=keyed(parent),
        json={"optionId": full_option, "playerId": leo_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made2)
    leo_reg = made2.json()["registration"]["id"]
    switched = await api.patch(f"/v1/host/events/{full_id}", headers=keyed(coach), json={"pricing": {"mode": "per_day", "pricePerDayCents": 8000}})
    assert switched.is_success, switched.text[:300]
    [full_first, _full_second] = await _day_ids(full_id)
    preview2 = await api.get(f"/v1/registrations/{leo_reg}/days/{full_first}/cancel-preview", headers=parent)
    assert preview2.json()["shareCents"] == 7500


async def test_cancel_terms_carry_the_rule(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp_priced(api, coach, _in(5), _in(8), {"mode": "full", "priceCents": 15000}, weekdays=[_weekday(5), _weekday(8)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah, leo] = made.json()["registrations"]
    [first, _second] = await _day_ids(event_id)
    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.is_success, removed.text[:300]
    free_detail = await api.get(f"/v1/registrations/{noah['id']}", headers=parent)
    assert free_detail.json()["cancelTerms"]["rule"].startswith("Free to cancel")
    late_detail = await api.get(f"/v1/registrations/{leo['id']}", headers=parent)
    assert late_detail.json()["cancelTerms"]["rule"] == "Cancelling now keeps $75."
