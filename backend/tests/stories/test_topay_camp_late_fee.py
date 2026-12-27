import re
from datetime import date, timedelta
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.domains.bookings.service.settling import charge_later, no_effects
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _coach(api: httpx.AsyncClient) -> dict:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified',"
        " stripe_account_id = 'acct_tp', charges_enabled = true WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family(name: str) -> tuple[dict, str, str]:
    parent = await world.player(name)
    mia = await world.junior(parent, "Mia Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[mia["id"], leo["id"]]])
    return await on_the_phone(parent), mia["id"], leo["id"]


async def _camp(
    api: httpx.AsyncClient, coach: dict, *, late_pct: int, price: int = 17500, methods: list[str] | None = None, first_in: int = 5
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
                "endDate": _in(first_in + 1),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(first_in), _weekday(first_in + 1)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": late_pct},
            "methods": methods or ["card"],
            "pricing": {"mode": "full", "priceCents": price},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _signup(api: httpx.AsyncClient, mine: dict, event_id: str, option_id: str, kids: list[str], method: str = "card") -> list[str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={"entries": [{"playerId": k, "optionId": option_id} for k in kids], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return [r["id"] for r in made.json()["registrations"]]


async def _cancel(api: httpx.AsyncClient, mine: dict, event_id: str, kid: str) -> None:
    gone = await api.post("/v1/registrations/cancel", headers=keyed(mine), json={"eventId": event_id, "playerIds": [kid], "reasonKey": "sick"})
    assert gone.status_code == 200, gone.text[:300]


async def _topay(api: httpx.AsyncClient, mine: dict) -> int:
    top = await api.get("/v1/payments/to-pay", headers=mine)
    assert top.status_code == 200, top.text[:200]
    return top.json()["totalCents"]


async def _page_total(api: httpx.AsyncClient, mine: dict, reg_id: str) -> int:
    page = await api.get(f"/v1/registrations/{reg_id}", headers=mine)
    assert page.status_code == 200, page.text[:200]
    body = page.json()
    if body["order"] is not None:
        return body["order"]["totalCents"]
    return body["orderStatus"]["amountCents"]


async def _charged(api: httpx.AsyncClient, mine: dict, reg_id: str, reg_ids: list[str]) -> int:
    opened = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=keyed(mine))
    assert opened.status_code == 200, opened.text[:300]
    pid = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pid})
    pays = await db.db.query(
        "SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE registration_id = ANY($1) AND status = 'succeeded'", [reg_ids]
    )
    return sum(p["a"] + p["f"] for p in pays)


@pytest.mark.parametrize("late_pct", [0, 25, 50, 100])
async def test_two_children_camp_late_cancel(api: httpx.AsyncClient, late_pct: int) -> None:
    coach = await _coach(api)
    mine, mia, leo = await _family(f"Pat {late_pct}")
    event_id, option_id = await _camp(api, coach, late_pct=late_pct)
    regs = await _signup(api, mine, event_id, option_id, [mia, leo])
    await _cancel(api, mine, event_id, mia)
    todo = await _topay(api, mine)
    page = await _page_total(api, mine, regs[1])
    assert todo == page
    assert await _charged(api, mine, regs[1], regs) == todo


async def test_one_child_camp_late_cancel(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    mine, mia, _leo = await _family("Pat Solo")
    event_id, option_id = await _camp(api, coach, late_pct=50)
    [reg] = await _signup(api, mine, event_id, option_id, [mia])
    await _cancel(api, mine, event_id, mia)
    todo = await _topay(api, mine)
    assert todo == await _page_total(api, mine, reg)
    assert await _charged(api, mine, reg, [reg]) == todo


async def test_cancel_before_free_days_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    mine, mia, leo = await _family("Pat Early")
    event_id, option_id = await _camp(api, coach, late_pct=50, first_in=10)
    regs = await _signup(api, mine, event_id, option_id, [mia, leo])
    await _cancel(api, mine, event_id, mia)
    todo = await _topay(api, mine)
    assert todo == await _page_total(api, mine, regs[1])
    assert await _charged(api, mine, regs[1], regs) == todo


async def test_lesson_two_children_after_session(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_lt', charges_enabled = true,"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    person = await world.player("Pam Lesson")
    noah = await world.junior(person, "Noah Les", 2015)
    leo = await world.junior(person, "Leo Les", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_les1', $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    mine = await on_the_phone(person)
    lesson = await world.lesson(
        teacher, kind="group", capacity=8, priceCents=3000, methods=["card"], audience="all", card_timing="after_session", startDate=world.in_days(2)
    )
    [s] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": s["id"], "playerIds": [noah["id"], leo["id"]], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    bids = {b["playerId"]: b["id"] for b in made.json()["bookings"]}
    clock.pin(s["starts_at"] - timedelta(hours=12))
    try:
        gone = await api.post(f"/v1/bookings/{bids[noah['id']]}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
        assert gone.status_code == 200, gone.text[:300]
    finally:
        clock.pin(None)
    top = (await api.get("/v1/payments/to-pay", headers=mine)).json()
    by_name = {i["playerName"]: i["amountCents"] for i in top["items"]}
    pages = {}
    for kid, bid in (("Noah Les", bids[noah["id"]]), ("Leo Les", bids[leo["id"]])):
        pg = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
        pages[kid] = pg["plannedCharge"]["totalCents"]
    assert by_name == pages
    assert top["scheduledCents"] == sum(pages.values())
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [s["id"]])
    coach = await on_the_phone(teacher)
    marked = await api.put(f"/v1/coach/bookings/{bids[leo['id']]}/attendance", headers=coach, json={"outcome": "attended"})
    assert marked.status_code == 200, marked.text[:200]
    [lp] = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1", [bids[leo["id"]]])
    assert lp["a"] + lp["f"] == pages["Leo Les"]
    from app.core.db import tx

    async with tx() as t:
        [nb] = await t.query("SELECT * FROM bookings WHERE id = $1", [bids[noah["id"]]])
        booking = {
            "id": nb["id"],
            "providerId": nb["provider_id"],
            "bookedByUserId": nb["booked_by_user_id"],
            "priceCents": nb["price_cents"],
            "feeShareCents": nb["fee_share_cents"],
            "orderId": nb["order_id"],
            "cardTiming": nb["card_timing"],
            "playerName": nb["player_name"],
        }
        [ns] = await t.query("SELECT * FROM sessions WHERE id = $1", [s["id"]])
        await charge_later(t, booking, {"providerName": "", "title": "", "startsAt": ns["starts_at"], "timezone": "UTC"}, "booking", 1500, no_effects())
    [np] = await db.db.query(
        "SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1", [bids[noah["id"]]]
    )
    assert np["a"] + np["f"] == pages["Noah Les"]


@pytest.mark.parametrize("method", ["venmo", "cash"])
async def test_camp_late_cancel_no_card_fee(api: httpx.AsyncClient, method: str) -> None:
    coach = await _coach(api)
    mine, mia, leo = await _family(f"Pat {method}")
    event_id, option_id = await _camp(api, coach, late_pct=50, methods=["venmo", "cash"])
    regs = await _signup(api, mine, event_id, option_id, [mia, leo], method)
    await _cancel(api, mine, event_id, mia)
    todo = await _topay(api, mine)
    assert todo == await _page_total(api, mine, regs[1])
    assert todo == 17500 + 8750
