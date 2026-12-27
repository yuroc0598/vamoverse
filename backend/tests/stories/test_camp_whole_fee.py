import asyncio
import datetime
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
    late_pct: int = 50,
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
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": late_pct},
            "methods": methods or ["card"],
            "pricing": {"mode": "full", "priceCents": price},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def _order_signup(
    api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str, method: str = "card"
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


async def _preview(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, player_ids: list[str]) -> dict:
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, "playerIds": player_ids})
    assert preview.is_success, preview.text[:300]
    return preview.json()


async def _cancel(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, player_ids: list[str], version: str | None = None) -> httpx.Response:
    body: dict = {"eventId": event_id, "playerIds": player_ids, "reasonKey": "sick"}
    if version is not None:
        body["version"] = version
    return await api.post("/v1/registrations/cancel", headers=keyed(parent), json=body)


async def _bill_of(reg_id: str) -> tuple[str, int, str]:
    [row] = await db.db.query("SELECT status, price_cents AS price, payment_status AS pay FROM event_registrations WHERE id = $1", [reg_id])
    return row["status"], row["price"], row["pay"]


async def test_whole_cancel_in_time_bill_gone(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert (quote["together"]["owedCents"], quote["together"]["lateFeeCents"], quote["together"]["remainingBillCents"]) == (30000, 0, None)
    done = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert done.json()["message"] == "Cancelled. Alex is told."
    assert await _bill_of(noah) == ("cancelled", 15000, "none")
    assert await _bill_of(leo) == ("cancelled", 15000, "none")
    detail = await api.get(f"/v1/registrations/{leo}", headers=parent)
    assert detail.json()["parts"] == []


async def test_whole_cancel_late_half_keeps_150(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    together = quote["together"]
    assert (together["owedCents"], together["lateFeeCents"], together["remainingBillCents"]) == (30000, 15000, 15000)
    for player in quote["players"]:
        assert [(line["shareCents"], line["feeCents"]) for line in player["feeLines"]] == [(7500, 3750), (7500, 3750)]
        assert (player["money"]["owedCents"], player["money"]["lateFeeCents"]) == (15000, 7500)
        assert player["money"]["remainingBillCents"] == 22500, "when only this child leaves, the other one's $150 stays on the bill"
    done = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert done.json()["message"] == "Cancelled. $150 is left to pay. Alex is told."
    assert await _bill_of(noah) == ("late_cancelled", 7500, "due")
    assert await _bill_of(leo) == ("late_cancelled", 7500, "due")
    detail = await api.get(f"/v1/registrations/{leo}", headers=parent)
    parts = detail.json()["parts"]
    assert [(p["child"], p["amountCents"], p["lateFeeCents"]) for p in parts].count(("Leo Kim", 0, 3750)) == 2
    assert sum(p["amountCents"] + p["lateFeeCents"] for p in parts) == 15000
    again = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert again.status_code == 409


async def test_whole_cancel_sequential_days_match(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first_day, second_day] = await _day_ids(event_id)
    first = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": first_day, "reasonKey": "sick"})
    assert first.is_success, first.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 22500
    second = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": second_day, "reasonKey": "sick"})
    assert second.is_success, second.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 15000


async def test_whole_cancel_full_price_stays_300(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, late_pct=0)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 30000


async def test_whole_cancel_nothing_owed(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, late_pct=100)
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert done.json()["message"] == "Cancelled. Alex is told."
    assert (await _bill_of(noah))[0] == "cancelled"


async def test_whole_cancel_mixed_children_75(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [first_day, _second] = await _day_ids(event_id)
    removed = await api.post(f"/v1/host/registrations/{noah}/days/{first_day}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.status_code == 200, removed.text[:300]
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert quote["together"]["lateFeeCents"] == 7500
    done = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[0] == "cancelled"
    assert await _bill_of(leo) == ("late_cancelled", 7500, "due")


async def test_whole_cancel_keeps_signup_rule(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    edited = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0}})
    assert edited.is_success, edited.text[:300]
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 15000


async def test_whole_cancel_after_coach_day_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [_first, second_day] = await _day_ids(event_id)
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{second_day}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 15000
    rows = await db.db.query("SELECT count(*)::int AS n FROM event_day_kept_fees WHERE registration_id = ANY($1)", [[noah, leo]])
    assert rows[0]["n"] == 0
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 7500


async def test_whole_late_cancel_bills_only_the_fee_after_the_coach_dropped_a_day(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    [_first, second_day] = await _day_ids(event_id)
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{second_day}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    owed = await db.db.query("SELECT balance_due_cents AS due FROM event_registrations WHERE id = ANY($1)", [[noah, leo]])
    assert [row["due"] for row in owed] == [7500, 7500]
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert done.json()["message"] == "Cancelled. $75 is left to pay. Alex is told."
    for headers, sign in ((parent, -1), (coach, 1)):
        pending = (await api.get("/v1/money/ledger", headers=headers)).json()["pending"]
        assert [row["amountCents"] for row in pending] == [sign * 7500], pending


async def test_whole_cancel_started_full_price(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '6 days', ends_at = ends_at - interval '6 days' WHERE event_id = $1", [event_id])
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert quote["together"]["lateFeeCents"] == 30000
    done = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 30000


async def test_whole_cancel_double_tap_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    first, second = await asyncio.gather(
        _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"]),
        _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"]),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]


async def test_tournament_withdraw_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Holiday Junior Open",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(5), "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(5)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Singles", "priceCents": 3000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    assert (await _bill_of(made.json()["registration"]["id"]))[0] == "held"
    done = await _cancel(api, parent, event_id, [noah_id])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(made.json()["registration"]["id"]))[0] == "cancelled"


async def test_whole_cancel_reported_keeps_claim(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    for reg_id in (noah, leo):
        sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
        assert sent.is_success, sent.text[:300]
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert quote["together"]["lateFeeCents"] == 15000
    done = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert (await _bill_of(noah))[1] + (await _bill_of(leo))[1] == 15000
    [row] = await db.db.query("SELECT sent_at, sent_back_cents AS back FROM event_registrations WHERE id = $1", [leo])
    assert row["sent_at"] is not None and row["back"] == 7500


async def test_whole_cancel_fee_bill_pays(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    _noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    done = await _cancel(api, parent, event_id, [noah_id, leo_id])
    assert done.is_success, done.text[:300]
    assert await _bill_of(leo) == ("late_cancelled", 7500, "due")
    opened = await api.post(f"/v1/registrations/{leo}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json()["checkoutUrl"] is not None
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    [row] = await db.db.query("SELECT amount_cents AS amount FROM payments WHERE id = $1", [payment])
    assert row["amount"] == 7500
    bill = (await api.get(f"/v1/registrations/{leo}", headers=parent)).json()
    assert sum(p["lateFeeCents"] for p in bill["parts"]) == bill["balanceDueCents"] == 15000
    assert bill["payFor"]["playersText"] == "Noah and Leo"
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _bill_of(leo) == ("late_cancelled", 7500, "paid")
    paid = (await api.get(f"/v1/registrations/{leo}", headers=parent)).json()
    assert [p["child"].split()[0] for p in paid["parts"]] == ["Leo", "Leo"]
    assert (sum(p["lateFeeCents"] for p in paid["parts"]), paid["balanceDueCents"]) == (7500, 0)


async def test_whole_cancel_fee_bill_pays_when_the_camp_is_full_again(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    await db.db.query("UPDATE events SET capacity = 2 WHERE id = $1", [event_id])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    assert (await _cancel(api, parent, event_id, [noah_id, leo_id])).is_success
    others = await world.player("Olga Other")
    kids = [(await world.junior(others, name, 2015))["id"] for name in ("Uma Other", "Vic Other")]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [kids])
    await _order_signup(api, await on_the_phone(others), event_id, option_id, kids[0], kids[1])
    opened = await api.post(f"/v1/registrations/{leo}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json()["checkoutUrl"] is not None
    assert await _bill_of(noah) == ("late_cancelled", 7500, "due")
    assert await _bill_of(leo) == ("late_cancelled", 7500, "due")
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _bill_of(noah) == ("late_cancelled", 7500, "paid")
    assert await _bill_of(leo) == ("late_cancelled", 7500, "paid")


async def test_one_child_fee_bill_pays_when_the_camp_is_full_again(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    await db.db.query("UPDATE events SET capacity = 1 WHERE id = $1", [event_id])
    signup = {"playerId": noah_id, "optionId": option_id, "photoConsent": True, "method": "card"}
    noah = (await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(parent), json=signup)).json()["registration"]["id"]
    assert (await _cancel(api, parent, event_id, [noah_id])).is_success
    assert await _bill_of(noah) == ("late_cancelled", 7500, "due")
    others = await world.player("Olga Other")
    uma = (await world.junior(others, "Uma Other", 2015))["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [uma])
    taken = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(await on_the_phone(others)), json={**signup, "playerId": uma})
    assert taken.json()["registration"]["status"] == "held"
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    assert opened.json()["checkoutUrl"] is not None
    assert await _bill_of(noah) == ("late_cancelled", 7500, "due")


async def test_stale_day_cancel_refuses_after_start(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    [_first, second_day] = await _day_ids(event_id)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": second_day})
    assert preview.is_success, preview.text[:300]
    assert preview.json()["players"][0]["money"]["lateFeeCents"] == 3750
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '6 days', ends_at = ends_at - interval '6 days' WHERE event_id = $1", [event_id])
    stale = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": second_day, "version": preview.json()["version"]})
    assert stale.status_code == 409, stale.text[:300]
    assert (await _bill_of(reg_id))[0] == "held"
    quote = stale.json()["error"]["details"]["cancelQuote"]
    assert quote["players"][0]["money"]["lateFeeCents"] == 7500


async def test_stale_signup_cancel_refuses_after_start(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [noah_id, leo_id])
    assert quote["together"]["lateFeeCents"] == 15000
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '6 days', ends_at = ends_at - interval '6 days' WHERE event_id = $1", [event_id])
    stale = await _cancel(api, parent, event_id, [noah_id, leo_id], quote["version"])
    assert stale.status_code == 409, stale.text[:300]
    assert (await _bill_of(noah))[0] == "held"
    assert stale.json()["error"]["details"]["cancelQuote"]["together"]["lateFeeCents"] == 30000


async def test_waitlist_join_needs_no_method(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Tiny Camp",
            "audience": "all",
            "capacity": 1,
            "schedule": {"startDate": _in(9), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert first.status_code == 201, first.text[:300]
    second = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": leo_id, "photoConsent": True}
    )
    assert second.status_code == 201, second.text[:300]
    assert second.json()["registration"]["status"] == "waitlisted"
    assert second.json()["registration"]["payMethod"] is None


async def test_moved_session_free_others_keep_deadline(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Moved Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(6), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    days = await db.db.query("SELECT id, starts_at AS starts FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    [first_id, moved_id] = [d["id"] for d in days]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    await db.db.query(
        "UPDATE event_days SET moved_by_coach = true, moved_at = now(), moved_from_start = starts_at, moved_from_end = ends_at WHERE id = $1",
        [moved_id],
    )
    previewed = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id]})
    assert previewed.is_success, previewed.text[:300]
    [player] = previewed.json()["players"]
    fees = {line["dayId"]: line["feeCents"] for line in player["feeLines"]}
    assert fees == {first_id: 3750, moved_id: 0}
    assert player["money"]["lateFeeCents"] == 3750
    done = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(parent),
        json={"eventId": event_id, "playerIds": [noah_id], "reasonKey": "sick", "version": previewed.json()["version"]},
    )
    assert done.is_success, done.text[:300]
    [row] = await db.db.query("SELECT price_cents AS price, status FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["status"], row["price"]) == ("late_cancelled", 3750)


async def test_family_cancel_posts_chat_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 11)
    day_ids = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]

    async def bodies() -> list[str]:
        rows = await db.db.query(
            "SELECT body FROM messages WHERE update_kind = 'booking_cancelled_family' ORDER BY created_at",
        )
        return [r["body"] for r in rows]

    previewed = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": day_ids[0]})
    assert previewed.is_success, previewed.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day_ids[0], "playerIds": [noah_id], "reasonKey": "sick", "version": previewed.json()["version"]},
    )
    assert done.is_success, done.text[:300]
    lines = await bodies()
    assert len(lines) == 2
    assert any("You cancelled" in body for body in lines)
    assert any("cancelled" in body and "You cancelled" not in body for body in lines)
    again = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day_ids[0], "playerIds": [noah_id], "reasonKey": "sick", "version": previewed.json()["version"]},
    )
    assert again.status_code == 409, again.text[:300]
    assert len(await bodies()) == 2


async def test_takeoff_per_child_reads_stored(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10)
    [d1, d2] = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    paid = await db.db.query(
        "SELECT registration_id AS id, amount_cents + processing_fee_cents AS paid FROM payments WHERE registration_id = ANY($1) AND status = 'succeeded'",
        [[noah["id"], leo["id"]]],
    )
    by_reg = {p["id"]: p["paid"] for p in paid}
    assert sum(by_reg.values()) == 30927

    async def take_off(reg_id: str) -> tuple[int, int]:
        previewed = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [d1, d2]})
        assert previewed.is_success, previewed.text[:300]
        quoted = sum(d["refundedCents"] for d in previewed.json()["days"])
        done = await api.post(
            f"/v1/host/registrations/{reg_id}/days/takeoff",
            headers=keyed(coach),
            json={"dayIds": [d1, d2], "version": previewed.json()["version"], "reasonKey": "sick"},
        )
        assert done.is_success, done.text[:300]
        return quoted, sum(r["refundedCents"] for r in done.json()["results"])

    one = await api.post(f"/v1/host/registrations/{noah['id']}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [d1]})
    [first_day] = one.json()["days"]
    assert first_day["refundedCents"] == 7731
    noah_quoted, noah_back = await take_off(noah["id"])
    assert (noah_quoted, noah_back) == (15462, 15462)
    leo_quoted, leo_back = await take_off(leo["id"])
    assert (leo_quoted, leo_back) == (15465, 15465)
    assert noah_back + leo_back == 30927
    left = await db.db.query(
        "SELECT COALESCE(sum(amount_cents + processing_fee_cents - refund_requested_cents - fee_refund_requested_cents), 0)::int AS left"
        " FROM payments WHERE registration_id = ANY($1)",
        [[noah["id"], leo["id"]]],
    )
    assert left[0]["left"] == 0


async def test_reported_fee_bill_confirms(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    assert (await _cancel(api, parent, event_id, [noah_id, leo_id])).is_success
    assert (await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).status_code == 200
    assert (await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})).status_code == 200


async def test_fee_bill_all_outside_doors(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    assert (await _cancel(api, parent, event_id, [noah_id, leo_id])).is_success
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])

    async def status(reg_id: str) -> tuple[str, str]:
        [row] = await db.db.query("SELECT status, payment_status AS pay FROM event_registrations WHERE id = $1", [reg_id])
        return row["status"], row["pay"]

    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    paid = await api.post(f"/v1/orders/{order_row['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    assert await status(noah) == ("late_cancelled", "paid_external")
    assert await status(leo) == ("late_cancelled", "paid_external")
    undone = await api.post(f"/v1/host/registrations/{noah}/undo-mark-paid", headers=keyed(coach), json={})
    assert undone.status_code == 409, undone.text[:300]
    cleared = await api.post(f"/v1/host/registrations/{noah}/mark-not-paid", headers=keyed(coach), json={})
    assert cleared.is_success, cleared.text[:300]
    assert await status(noah) == ("late_cancelled", "due")
    repaid = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert repaid.is_success, repaid.text[:300]
    fresh_undo = await api.post(f"/v1/host/registrations/{noah}/undo-mark-paid", headers=keyed(coach), json={})
    assert fresh_undo.is_success, fresh_undo.text[:300]
    assert await status(noah) == ("late_cancelled", "due")
    repaid = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert repaid.is_success, repaid.text[:300]
    changed = await api.post(f"/v1/host/registrations/{noah}/change-paid", headers=keyed(coach), json={"method": "zelle"})
    assert changed.is_success, changed.text[:300]
    cleared = await api.post(f"/v1/host/registrations/{noah}/mark-not-paid", headers=keyed(coach), json={})
    assert cleared.is_success, cleared.text[:300]
    assert await status(noah) == ("late_cancelled", "due")
    waived = await api.post(f"/v1/host/registrations/{noah}/waive-fee", headers=keyed(coach), json={})
    assert waived.is_success, waived.text[:300]
    assert await status(noah) == ("late_cancelled", "waived")


async def test_fee_bill_one_reported_then_card(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    assert (await _cancel(api, parent, event_id, [noah_id, leo_id])).is_success
    assert (await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).status_code == 200
    assert (await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})).status_code == 200
    [row] = await db.db.query("SELECT payment_status AS pay FROM event_registrations WHERE id = $1", [leo])
    assert row["pay"] == "due"
    assert (await api.post(f"/v1/registrations/{leo}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).status_code == 200
    assert (await api.post(f"/v1/host/registrations/{leo}/mark-paid", headers=keyed(coach), json={})).status_code == 200
    opened = await api.post(f"/v1/registrations/{leo}/checkout", headers=keyed(parent))
    assert opened.status_code == 409, opened.text[:300]


async def test_fee_bill_card_while_reported_pays_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    assert (await _cancel(api, parent, event_id, [noah_id, leo_id])).is_success
    assert (await api.post(f"/v1/registrations/{noah}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).status_code == 200
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [row] = await db.db.query("SELECT payment_status AS pay, price_cents AS price FROM event_registrations WHERE id = $1", [noah])
    assert row["pay"] == "paid"
    rows = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [noah])
    assert rows[0]["n"] == 1


async def test_order_bill_posts_one_line_per_side(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10, methods=["venmo"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah["id"]])

    async def bodies(kind: str) -> list[tuple[str, str]]:
        rows = await db.db.query("SELECT audience, body FROM messages WHERE update_kind = $1 ORDER BY created_at", [kind])
        return [(r["audience"], r["body"]) for r in rows]

    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    lines = await bodies("payment_sent")
    assert len(lines) == 2
    by_aud = dict(lines)
    assert by_aud["coach"].startswith("Pat says they sent $300 by Venmo for Winter Junior Camp (Noah and Leo)")
    assert by_aud["others"].startswith("You told Alex that you paid $300 by Venmo for Winter Junior Camp (Noah and Leo)")
    paid = await api.post(f"/v1/orders/{order_row['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    got = await bodies("payment_received")
    assert len(got) == 2
    by_aud = dict(got)
    assert by_aud["coach"].startswith("You got $300 from Pat for Winter Junior Camp (Noah and Leo)")
    assert by_aud["others"].startswith("Alex got your $300 for Winter Junior Camp (Noah and Leo)")


async def test_mark_signup_paid_posts_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10, methods=["venmo"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "venmo")
    done = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert done.is_success, done.text[:300]
    rows = await db.db.query("SELECT count(*)::int AS n FROM messages WHERE update_kind = 'payment_received'")
    assert rows[0]["n"] == 2


async def test_cancel_outcomes_recorded(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10, methods=["card"])
    [d1, _d2] = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})

    async def rows(reg_id: str) -> list[dict]:
        return await db.db.query(
            'SELECT day_id AS "day", cancelled_by AS "by", late, fee_cents AS fee, card_back_cents AS card, outside_back_cents AS outside'
            " FROM event_day_cancel_outcomes WHERE registration_id = $1 ORDER BY day_id",
            [reg_id],
        )

    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": d1, "playerIds": [noah_id], "reasonKey": "sick"})
    assert done.is_success, done.text[:300]
    [first] = await rows(noah["id"])
    assert (first["by"], first["late"], first["fee"], first["card"], first["outside"]) == ("family", False, 0, 7731, 0)
    removed = await api.post(f"/v1/host/registrations/{leo['id']}/remove", headers=keyed(coach), json={"refund": "full"})
    assert removed.is_success, removed.text[:300]
    both = await rows(leo["id"])
    assert len(both) == 2
    assert all(r["by"] == "coach" and r["late"] is False and r["fee"] == 0 for r in both)
    assert sum(r["card"] for r in both) == removed.json()["refundedCents"]


async def test_family_cancel_day_then_whole_posts_two_lines(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10)
    day_ids = await _day_ids(event_id)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]

    async def bodies() -> list[str]:
        rows = await db.db.query("SELECT body FROM messages WHERE update_kind = 'booking_cancelled_family' ORDER BY created_at")
        return [r["body"] for r in rows]

    day = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day_ids[0], "playerIds": [noah_id], "reasonKey": "sick"})
    assert day.is_success, day.text[:300]
    assert len(await bodies()) == 2
    whole = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id], "reasonKey": "sick"})
    assert whole.is_success, whole.text[:300]
    assert len(await bodies()) == 4


async def test_bill_line_lists_only_live_days(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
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
                "startDate": _in(9),
                "endDate": _in(13),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(9), _weekday(11), _weekday(13)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "pricing": {"mode": "full", "priceCents": 15000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    [d1, d2, d3] = await _day_ids(event_id)
    dates = await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    label = {d["id"]: f"{datetime.date.fromisoformat(d['day']).strftime('%b')} {datetime.date.fromisoformat(d['day']).day}" for d in dates}
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{d1}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah["id"]])
    dropped2 = await api.post(f"/v1/host/events/{event_id}/days/{d2}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped2.is_success, dropped2.text[:300]
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    rows = await db.db.query("SELECT body FROM messages WHERE update_kind = 'payment_sent' ORDER BY created_at")
    assert len(rows) == 2
    assert label[d3] in rows[0]["body"] and label[d1] not in rows[0]["body"] and label[d2] not in rows[0]["body"]
    paid = await api.post(f"/v1/orders/{order_row['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    rows = await db.db.query("SELECT body FROM messages WHERE update_kind = 'payment_received' ORDER BY created_at")
    assert len(rows) == 2
    assert label[d3] in rows[0]["body"] and label[d1] not in rows[0]["body"] and label[d2] not in rows[0]["body"]


async def test_reported_order_sentence_shows_whole_bill(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10, methods=["venmo"], price=7500)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah["id"]])

    async def how_to_pay(reg_id: str) -> dict | None:
        detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
        assert detail.is_success, detail.text[:300]
        return detail.json()["howToPay"]

    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    pay = await how_to_pay(noah["id"])
    assert pay is not None
    assert pay["sent"]["amountCents"] == 15000
    assert pay["sentLabel"] == "I’ve sent it by Venmo"
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id, leo_id]})
    assert preview.is_success, preview.text[:300]
    assert sorted(p["money"]["owedCents"] for p in preview.json()["players"]) == [7500, 7500]
    assert preview.json()["together"]["owedCents"] == 15000
    paid = await api.post(f"/v1/orders/{order_row['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    assert await how_to_pay(noah["id"]) is None


async def test_reported_order_sentence_after_cancel_or_dispute(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 9, 10, methods=["venmo"], price=7500)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah["id"]])
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    gone = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "playerIds": [leo_id], "reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    detail = await api.get(f"/v1/registrations/{noah['id']}", headers=parent)
    assert detail.json()["howToPay"]["sent"]["amountCents"] == 7500
    await db.db.query(
        "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, not_received_at = now() WHERE id = $1", [noah["id"]]
    )
    detail = await api.get(f"/v1/registrations/{noah['id']}", headers=parent)
    assert detail.json()["howToPay"]["sent"] is None
    assert detail.json()["howToPay"]["amountCents"] == 7500


async def test_whole_cancel_started_paid_states_nothing_owed(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card"])
    noah, _leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, "card")
    opened = await api.post(f"/v1/registrations/{noah}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '6 days', ends_at = ends_at - interval '6 days' WHERE event_id = $1", [event_id])
    quote = await _preview(api, parent, event_id, [noah_id])
    done = await _cancel(api, parent, event_id, [noah_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert "left to pay" not in done.json()["message"]
