import re
from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.payments.service.camp_day_text import camp_days_text
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _card_coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)  # type: ignore[union-attr]
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers


async def _family_one(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    del api
    parent = await world.player("Pat Parent")
    [noah] = [await world.junior(parent, "Noah Kim", 2015)]
    return await on_the_phone(parent), noah["id"]


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], days: list[int]) -> tuple[str, str]:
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
                "startDate": _in(days[0]),
                "endDate": _in(days[-1]),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(d) for d in days],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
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


async def _simulate_checkout(api: httpx.AsyncClient, url: str) -> None:
    payment = re.search(r"id=(pay_[0-9a-f]+)", url).group(1)  # type: ignore[union-attr]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})


async def _camp_starts(event_id: str) -> list:
    rows = await db.db.query('SELECT starts_at AS "startsAt" FROM event_days WHERE event_id = $1 ORDER BY starts_at', [event_id])
    return [r["startsAt"] for r in rows]


async def _event_tz(event_id: str) -> str:
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    return ev["timezone"]


async def _reg_billed(event_id: str, player_id: str) -> tuple[list, list]:
    [reg] = await db.db.query(
        'SELECT billed_day_starts AS "billed", billed_late_day_starts AS "late" FROM event_registrations WHERE event_id = $1 AND player_id = $2',
        [event_id, player_id],
    )
    return sorted(reg["billed"] or []), list(reg["late"] or [])


async def _want_for(event_id: str, player_id: str) -> str:
    billed, _ = await _reg_billed(event_id, player_id)
    return f"For {camp_days_text(billed, await _event_tz(event_id))}"


async def _want_fee_text(event_id: str, player_id: str) -> str:
    billed, late_raw = await _reg_billed(event_id, player_id)
    tz = await _event_tz(event_id)
    camp = await _camp_starts(event_id)
    late = sorted(set(late_raw))
    booked = [day for day in billed if day not in late]
    late_text = f"{camp_days_text(late, tz, camp)} {'late fee' if len(late_raw) == 1 else 'late fees'}"
    return f"{camp_days_text(booked, tz, camp)} + {late_text}" if booked else late_text


def _payment_texts(ledger: dict, amount: str) -> list[str]:
    return sorted(r["forText"] for m in ledger["completed"] for r in m["rows"] if r["amountText"] == amount and (r["forText"] or "").find(" For ") < 0)


async def test_fee_only_payment_names_late_days(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, [2, 3, 4])
    [_first, second, _third] = await _day_ids(event_id)
    parent, noah_id = await _family_one(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{second}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    quote = (await api.post("/v1/registrations/cancel-preview", headers=parent, json={"eventId": event_id, "playerIds": [noah_id]})).json()
    done = await api.post(
        "/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id], "version": quote["version"], "reasonKey": "sick"}
    )
    assert done.status_code == 200, done.text[:300]
    opened = await api.post(f"/v1/registrations/{reg['id']}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    await _simulate_checkout(api, opened.json()["checkoutUrl"])
    want = await _want_fee_text(event_id, noah_id)
    family = (await api.get("/v1/money/ledger", headers=parent)).json()
    assert want in _payment_texts(family, "−$51.81"), _payment_texts(family, "−$51.81")
    coach_view = (await api.get("/v1/money/ledger", headers=coach)).json()
    assert want in _payment_texts(coach_view, "+$50"), _payment_texts(coach_view, "+$50")


async def test_late_cancel_after_paying_changes_nothing(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, [2, 3])
    [_first, second] = await _day_ids(event_id)
    parent, noah_id = await _family_one(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    await _simulate_checkout(api, made.json()["checkoutUrl"])
    quote = (await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second, "playerIds": [noah_id]})).json()
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": second, "playerIds": [noah_id], "version": quote["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]
    want = await _want_for(event_id, noah_id)
    family = (await api.get("/v1/money/ledger", headers=parent)).json()
    assert [r["forText"] for m in family["completed"] for r in m["rows"] if r["amountText"] == "−$154.79"] == [want]


async def test_day_cancelled_by_the_coach_stays_on_the_receipt(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, [9, 10, 11])
    [_first, second, _third] = await _day_ids(event_id)
    parent, noah_id = await _family_one(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    await _simulate_checkout(api, made.json()["checkoutUrl"])
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{second}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    want = await _want_for(event_id, noah_id)
    family = (await api.get("/v1/money/ledger", headers=parent)).json()
    assert any(want == r["forText"] for m in family["completed"] for r in m["rows"] if r["amountText"] == "−$154.79"), want
