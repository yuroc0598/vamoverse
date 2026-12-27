import asyncio
import re
import uuid

import httpx

from app.core import db
from app.domains.events.repo import parts as parts_repo
from app.domains.events.service import whole_fee as whole_fee_svc
from app.domains.events.service.events import get_event_row
from app.domains.events.service.registration_records import get_registration
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _bill_of, _cancel, _coach, _family, _in, _preview, _weekday


async def _tourney(
    api: httpx.AsyncClient,
    coach: dict[str, str],
    first_in: int,
    *,
    late_pct: int = 50,
    price: int = 3000,
    methods: list[str] | None = None,
    capacity: int = 20,
    option_capacity: int = 8,
) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Holiday Junior Open",
            "audience": "all",
            "capacity": capacity,
            "schedule": {"startDate": _in(first_in), "endDate": _in(first_in), "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(first_in)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": late_pct},
            "methods": methods or ["card", "venmo"],
            "options": [{"label": "Singles", "priceCents": price, "capacity": option_capacity, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _connect(api: httpx.AsyncClient, coach_headers: dict[str, str], camper_headers: dict[str, str], camper_id: str) -> None:
    lesson = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 500,
            "methods": ["cash"],
            "startDate": _in(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert lesson.is_success, lesson.text[:300]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson.json()["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**camper_headers, "Idempotency-Key": uuid.uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [camper_id], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]


async def _signup_both(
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


async def _kept(reg_id: str) -> int:
    return sum(row["kept"] for row in await db.db.query(parts_repo.KEPT_FOR_REG, [reg_id]))


async def _pending(api: httpx.AsyncClient, headers: dict[str, str]) -> list[int]:
    return [row["amountCents"] for row in (await api.get("/v1/money/ledger", headers=headers)).json()["pending"]]


async def test_tournament_late_withdraw_keeps_15_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    assert (await _bill_of(leo))[0] == "confirmed"
    quote = await _preview(api, parent, event_id, [leo_id])
    [player] = quote["players"]
    assert [(line["shareCents"], line["feeCents"]) for line in player["feeLines"]] == [(3000, 1500)]
    assert (player["money"]["owedCents"], player["money"]["lateFeeCents"], player["money"]["remainingBillCents"]) == (3000, 1500, 4500)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert done.json()["message"] == "Leo Kim’s sign-up cancelled. Noah Kim is still signed up. $45 is left to pay. Alex is told."
    assert await _bill_of(noah) == ("confirmed", 3000, "due")
    assert await _bill_of(leo) == ("late_cancelled", 1500, "due")
    assert await _kept(leo) == 1500
    assert await db.db.query("SELECT id FROM payments WHERE registration_id = ANY($1)", [[noah, leo]]) == []
    assert await _pending(api, parent) == [-4500]
    assert await _pending(api, coach) == [4500]
    detail = await api.get(f"/v1/registrations/{noah}", headers=parent)
    assert detail.is_success, detail.text[:200]
    opened = await api.post(f"/v1/registrations/{noah}/pay-balance", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    [row] = await db.db.query("SELECT amount_cents AS amount FROM payments WHERE id = $1", [payment])
    assert row["amount"] == 3000
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _bill_of(noah) == ("confirmed", 3000, "paid")
    assert await _bill_of(leo) == ("late_cancelled", 1500, "paid")
    pays = await db.db.query("SELECT amount_cents AS amount, status FROM payments WHERE registration_id = ANY($1) ORDER BY amount_cents", [[noah, leo]])
    assert [(p["amount"], p["status"]) for p in pays] == [(1500, "succeeded"), (3000, "succeeded")]


async def test_tournament_late_withdraw_double_tap_once(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [leo_id])
    first, second = await asyncio.gather(
        _cancel(api, parent, event_id, [leo_id], quote["version"]),
        _cancel(api, parent, event_id, [leo_id], quote["version"]),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]
    assert await _kept(leo) == 1500
    assert await _bill_of(leo) == ("late_cancelled", 1500, "due")


async def test_tournament_early_withdraw_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 30)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [leo_id])
    assert (quote["players"][0]["money"]["lateFeeCents"], quote["players"][0]["money"]["remainingBillCents"]) == (0, 3000)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _bill_of(leo) == ("cancelled", 3000, "none")
    assert await _kept(leo) == 0
    assert await _pending(api, parent) == [-3000]
    assert await _pending(api, coach) == [3000]


async def test_tournament_coach_remove_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    removed = await api.post(f"/v1/host/registrations/{leo}/remove", headers=keyed(coach), json={"refund": "full"})
    assert removed.is_success, removed.text[:300]
    assert await _kept(leo) == 0
    assert await _bill_of(noah) == ("confirmed", 3000, "due")
    assert await _pending(api, parent) == [-3000]
    assert await _pending(api, coach) == [3000]


async def test_tournament_paid_withdraw_half_back(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id, method="card")
    opened = await api.post(f"/v1/registrations/{leo}/checkout", headers=keyed(parent))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _bill_of(leo) == ("confirmed", 3000, "paid")
    quote = await _preview(api, parent, event_id, [leo_id])
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _kept(leo) == 0
    assert await _bill_of(noah) == ("confirmed", 3000, "paid")
    rows = await db.db.query(
        "SELECT status, amount_cents AS amount, refunded_cents AS refunded FROM payments WHERE registration_id = $1 ORDER BY created_at", [leo]
    )
    assert [(row["status"], row["amount"], row["refunded"]) for row in rows] == [("partially_refunded", 3000, 1500)]


async def test_tournament_reported_withdraw_fee_owed(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    sent = await api.post(f"/v1/registrations/{leo}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    quote = await _preview(api, parent, event_id, [leo_id])
    assert quote["players"][0]["money"]["lateFeeCents"] == 1500
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _bill_of(leo) == ("late_cancelled", 1500, "due")
    [row] = await db.db.query("SELECT sent_at, sent_back_cents AS back FROM event_registrations WHERE id = $1", [leo])
    assert row["sent_at"] is not None and row["back"] == 1500


async def test_tournament_waitlisted_withdraw_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5, capacity=1, option_capacity=1)
    first = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    assert first.status_code == 201, first.text[:300]
    second = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": leo_id, "photoConsent": True}
    )
    assert second.status_code == 201, second.text[:300]
    leo = second.json()["registration"]["id"]
    assert second.json()["registration"]["status"] == "waitlisted"
    quote = await _preview(api, parent, event_id, [leo_id])
    assert quote["players"][0]["money"]["lateFeeCents"] == 0
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _kept(leo) == 0


async def test_tournament_invited_decline_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, _noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    await _connect(api, coach, parent, leo_id)
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": leo_id})
    assert invite.status_code == 201, invite.text[:300]
    leo = invite.json()["registrationId"]
    assert (await _bill_of(leo))[0] == "invited"
    declined = await api.post(f"/v1/registrations/{leo}/decline", headers=keyed(parent), json={})
    assert declined.is_success, declined.text[:300]
    assert await _kept(leo) == 0


async def test_tournament_late_pct_zero_full_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5, late_pct=0)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [leo_id])
    assert (quote["players"][0]["money"]["lateFeeCents"], quote["players"][0]["money"]["remainingBillCents"]) == (3000, 6000)
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _bill_of(leo) == ("late_cancelled", 3000, "due")
    assert await _pending(api, parent) == [-6000]
    assert await _pending(api, coach) == [6000]


async def test_tournament_late_pct_full_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5, late_pct=100)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    quote = await _preview(api, parent, event_id, [leo_id])
    assert quote["players"][0]["money"]["lateFeeCents"] == 0
    done = await _cancel(api, parent, event_id, [leo_id], quote["version"])
    assert done.is_success, done.text[:300]
    assert await _bill_of(leo) == ("cancelled", 3000, "none")
    assert await _kept(leo) == 0
    assert await _pending(api, parent) == [-3000]
    assert await _pending(api, coach) == [3000]


async def test_tournament_dayless_division_no_fee(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _tourney(api, coach, 5)
    _noah, leo = await _signup_both(api, parent, event_id, option_id, noah_id, leo_id)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1", [event_id])
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(coach), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    event = await get_event_row(db.db, event_id)
    assert event is not None
    reg = await get_registration(db.db, leo)
    assert reg is not None
    sim = await whole_fee_svc.whole_fee_for(db.db, event, reg)
    assert (sim["lines"], sim["totalFee"]) == ([], 0)
    assert await _kept(leo) == 0
