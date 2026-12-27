from datetime import date, timedelta

import httpx
import pytest

from app.core import db
from app.shared.format_money import format_money
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _card_coach, _dave_family, _pay, _register_both

NOT_THE_PAGE = ("activity_log", "auth_sessions", "rate_limits")


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], count: int = 2) -> tuple[str, str, list[str]]:
    ways = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-rivera", "takesCash": True})
    assert ways.is_success, ways.text[:300]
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
                "startDate": (date.today() + timedelta(days=5)).isoformat(),
                "endDate": (date.today() + timedelta(days=4 + count)).isoformat(),
                "startTime": "09:00",
                "endTime": "12:00",
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo", "cash"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return event_id, created.json()["options"][0]["id"], [day["id"] for day in days]


async def _ask_to_move(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str) -> str:
    wish = {"date": (date.today() + timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    look = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert look.status_code == 200, look.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach),
        json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["card"]["changeId"]


async def _rows() -> dict[str, str]:
    names = await db.db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()")
    kept: dict[str, str] = {}
    for name in sorted(row["name"] for row in names if row["name"] not in NOT_THE_PAGE):
        [row] = await db.db.query(f"SELECT md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM \"{name}\" x")
        kept[name] = row["sum"]
    return kept


async def _lines(api: httpx.AsyncClient, headers: dict[str, str], order_id: str, event_id: str, method: str) -> list[tuple[str, int, bool, str | None]]:
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=headers)
    assert shown.status_code == 200, shown.text[:300]
    body = shown.json()
    assert (body["title"], body["method"], body["eventId"]) == ("Winter Junior Camp · Noah and Leo", method, event_id)
    return [(line["playersText"], line["amountCents"], line["cancelled"], line["backText"]) for line in body["lines"]]


@pytest.mark.parametrize("method", ["card", "venmo", "cash"])
async def test_a_paid_bill_lists_its_days_while_a_day_is_asked_to_move(api: httpx.AsyncClient, method: str) -> None:
    coach = await _card_coach(api)
    event_id, option_id, days = await _camp(api, coach)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, method)
    for reg in regs:
        if method == "card":
            await _pay(api, reg["id"])
        else:
            await api.post(f"/v1/host/registrations/{reg['id']}/mark-paid", headers=keyed(coach), json={})
    plain = [("Noah", 7500, False, None), ("Noah", 7500, False, None), ("Leo", 7500, False, None), ("Leo", 7500, False, None)]
    for headers in (dave, coach):
        assert await _lines(api, headers, order_id, event_id, method) == plain
    change_id = await _ask_to_move(api, coach, event_id, days[1])
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=dave)).json()
    told = {booking["playerId"]: booking["back"]["totalCents"] for booking in seen["dates"][0]["bookings"]}
    assert all(cents > 7500 for cents in told.values()) if method == "card" else set(told.values()) == {7500}
    noahs, leos = (f"{format_money(told[child['id']])} back" for child in (noah, leo))
    before = await _rows()
    for headers in (dave, coach):
        assert await _lines(api, headers, order_id, event_id, method) == [plain[0], ("Noah", 7500, False, noahs), plain[2], ("Leo", 7500, False, leos)]
    assert await _rows() == before
    answers = [{"playerId": noah["id"], "choice": "yes"}, {"playerId": leo["id"], "choice": "no"}]
    answered = await api.post(f"/v1/move-requests/{change_id}/answers", headers=keyed(dave), json={"version": seen["version"], "answers": answers})
    assert answered.status_code == 200, answered.text[:300]
    for headers in (dave, coach):
        assert await _lines(api, headers, order_id, event_id, method) == [plain[0], plain[1], plain[2], ("Leo", 7500, True, leos)]
    given = "SELECT sum(amount_cents)::int AS cents FROM refunds_due"
    if method == "card":
        given = "SELECT sum(amount_cents + processing_fee_cents)::int AS cents FROM payment_refunds"
    assert await db.db.query(given) == [{"cents": told[leo["id"]]}]
