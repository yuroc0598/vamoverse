import asyncio
import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _camp(
    api: httpx.AsyncClient,
    coach: dict[str, str],
    first_in: int,
    second_in: int,
    *,
    price: int = 15000,
    methods: list[str] | None = None,
) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(first_in),
                "endDate": _in(second_in),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(first_in), _weekday(second_in)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods or ["card", "venmo"],
            "pricing": {"mode": "full", "priceCents": price},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _order_signup(
    api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str, method: str = "venmo"
) -> tuple[str, str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    return noah["id"], leo["id"]


async def _cancel_whole(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, player_ids: list[str]) -> httpx.Response:
    return await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "playerIds": player_ids, "reasonKey": "sick"})


async def _pay_id(url: str) -> str:
    return re.search(r"id=(pay_[0-9a-f]+)", url).group(1)  # type: ignore[union-attr]


async def _succeeded(reg_id: str) -> list[tuple[int, int]]:
    rows = await db.db.query(
        "SELECT amount_cents AS n, processing_fee_cents AS f FROM payments WHERE registration_id = $1 AND status = 'succeeded' ORDER BY created_at",
        [reg_id],
    )
    return [(row["n"], row["f"]) for row in rows]


async def test_fee_pay_balance_charges_fee_plus_card_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    assert (await _cancel_whole(api, parent, event_id, [noah_id])).is_success
    [row] = await db.db.query("SELECT status, price_cents AS price FROM event_registrations WHERE id = $1", [reg["id"]])
    assert (row["status"], row["price"]) == ("late_cancelled", 7500)
    opened = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert (await _succeeded(reg["id"])) == []
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": await _pay_id(opened.json()["checkoutUrl"])})
    assert await _succeeded(reg["id"]) == [(7500, 255)]
    [paid] = await db.db.query("SELECT payment_status AS pay FROM event_registrations WHERE id = $1", [reg["id"]])
    assert paid["pay"] == "paid"
    backs = await db.db.query("SELECT count(*)::int AS n FROM refunds_due WHERE registration_id = $1", [reg["id"]])
    assert backs[0]["n"] == 0
    again = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers=keyed(parent))
    assert again.status_code == 409, again.text[:300]


async def test_fee_order_pay_balance_pays_both_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    assert (await _cancel_whole(api, parent, event_id, [noah_id, leo_id])).is_success
    opened = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": await _pay_id(opened.json()["checkoutUrl"])})
    first, second = await _succeeded(noah), await _succeeded(leo)
    assert len(first) == 1 and len(second) == 1
    assert first[0][0] + second[0][0] == 15000
    assert first[0][1] + second[0][1] == 479
    rows = await db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE id = ANY($1) AND payment_status = 'paid'", [[noah, leo]])
    assert rows[0]["n"] == 2


async def test_fee_pay_twice_and_webhook_twice_charge_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "card")
    assert (await _cancel_whole(api, parent, event_id, [noah_id])).is_success
    first, second = await asyncio.gather(
        api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent)),
        api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent)),
    )
    assert first.is_success and second.is_success, (first.text[:200], second.text[:200])
    pid = await _pay_id(first.json()["checkoutUrl"])
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pid})
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pid})
    assert await _succeeded(noah) == [(7500, 255)]
    again = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert again.status_code == 409, again.text[:300]


async def test_reported_fee_blocks_card_until_denied(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    assert (await _cancel_whole(api, parent, event_id, [noah_id, leo_id])).is_success
    assert (await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).status_code == 200
    blocked = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert blocked.status_code == 409, blocked.text[:300]
    denied = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"registrationId": noah, "got": False})
    assert denied.is_success, denied.text[:300]
    opened = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": await _pay_id(opened.json()["checkoutUrl"])})
    assert await _succeeded(noah) == [(7500, 238)]
    assert await _succeeded(leo) == [(7500, 241)]


async def test_fee_pay_with_saved_card(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    [reg] = made.json()["registrations"]
    assert (await _cancel_whole(api, parent, event_id, [noah_id])).is_success
    [user] = await db.db.query("SELECT booked_by_user_id AS id FROM event_registrations WHERE id = $1", [reg["id"]])
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_fee_saved', $1, 'dev', 'visa', '4242', true)",
        [user["id"]],
    )
    opened = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": await _pay_id(opened.json()["checkoutUrl"])})
    assert await _succeeded(reg["id"]) == [(7500, 255)]


async def test_single_day_fee_payable_by_card(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at DESC LIMIT 1", [event_id])
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": day["id"], "playerIds": [noah_id]})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day["id"], "playerIds": [noah_id], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    [row] = await db.db.query(
        "SELECT status, price_cents AS price, balance_due_cents AS bal, payment_status AS pay FROM event_registrations WHERE id = $1", [noah]
    )
    assert (row["status"], row["pay"]) == ("confirmed", "due")
    owed = row["bal"] if row["bal"] is not None else row["price"]
    assert owed == 11250
    opened = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": await _pay_id(opened.json()["checkoutUrl"])})
    got = await _succeeded(noah)
    assert len(got) == 1 and got[0][0] == 11250


async def test_day_cancel_message_states_left_to_pay(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at DESC LIMIT 1", [event_id])
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": day["id"], "playerIds": [noah_id]})
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day["id"], "playerIds": [noah_id], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    assert "$112.50 is left to pay." in done.json()["message"]


async def test_report_then_whole_cancel_opens_backed_checks(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    assert (await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).is_success
    assert (await _cancel_whole(api, parent, event_id, [noah_id, leo_id])).is_success
    checks = await db.db.query(
        "SELECT claim_cents AS c, back_cents AS b FROM claim_checks WHERE registration_id = ANY($1) AND answered_at IS NULL", [[noah, leo]]
    )
    assert sorted((c["c"], c["b"]) for c in checks) == [(15000, 7500), (15000, 7500)]
    for child in (noah, leo):
        got = await api.post(f"/v1/host/registrations/{child}/mark-paid", headers=keyed(coach), json={})
        assert got.is_success, got.text[:300]
    rows = await db.db.query("SELECT paid_external_cents AS n FROM event_registrations WHERE id = ANY($1)", [[noah, leo]])
    assert sorted(r["n"] for r in rows) == [7500, 7500]
    backs = await db.db.query("SELECT amount_cents AS n FROM refunds_due WHERE registration_id = ANY($1)", [[noah, leo]])
    assert sorted(b["n"] for b in backs) == [7500, 7500]


async def test_day_cancel_message_mixed_deadlines(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    _noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first, second] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    took = await api.post(f"/v1/host/registrations/{leo}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert took.is_success, took.text[:300]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": second["id"], "playerIds": [noah_id, leo_id]})
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": second["id"], "playerIds": [noah_id, leo_id], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    assert "$112.50 is left to pay." in done.json()["message"]
    [leo_row] = await db.db.query("SELECT status, payment_status AS pay FROM event_registrations WHERE id = $1", [leo])
    assert (leo_row["status"], leo_row["pay"]) == ("cancelled", "none")


async def test_fee_order_checkout_mixed_held_and_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "card")
    cancelled = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id], "reasonKey": "sick"})
    assert cancelled.is_success, cancelled.text[:300]
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    pid = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pid})
    rows = await db.db.query("SELECT amount_cents AS n, processing_fee_cents AS f FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [noah])
    sibs = await db.db.query("SELECT amount_cents AS n, processing_fee_cents AS f FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [leo])
    assert [(row["n"], row["f"]) for row in rows] == [(7500, 234)]
    assert [(row["n"], row["f"]) for row in sibs] == [(15000, 469)]
