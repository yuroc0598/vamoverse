import re
from datetime import date, timedelta

import httpx

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers, provider


async def _self_player(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


async def _camp(
    api: httpx.AsyncClient,
    coach_headers: dict[str, str],
    start: str,
    end: str,
    price_cents: int,
    *,
    weekdays: list[int] | None = None,
    refund: dict[str, int] | None = None,
) -> tuple[str, str]:
    body: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": refund or {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "options": [{"label": "Whole camp", "priceCents": price_cents}],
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


async def test_281_two_children_cancel_with_different_last_free_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)])
    [first_day, second_day] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    assert made.json()["order"]["totalCents"] == 30927
    [noah, leo] = made.json()["registrations"]

    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first_day}/remove", headers=keyed(coach_headers), json={"reasonKey": "sick"})
    assert removed.status_code == 200, removed.text[:300]
    assert (removed.json()["refundedCents"], removed.json()["priceAfterCents"], removed.json()["remainingDays"]) == (7731, 7500, 1)
    [row] = await db.db.query("SELECT refund_first_day_id AS day FROM event_registrations WHERE id = $1", [noah["id"]])
    assert row["day"] == second_day

    preview_noah = await api.get(f"/v1/registrations/{noah['id']}/days/{second_day}/cancel-preview", headers=parent)
    assert preview_noah.is_success, preview_noah.text[:200]
    assert (preview_noah.json()["wholeCancelled"], preview_noah.json()["refundedCents"]) == (True, 7731)
    preview_leo = await api.get(f"/v1/registrations/{leo['id']}/days/{second_day}/cancel-preview", headers=parent)
    assert preview_leo.is_success, preview_leo.text[:200]
    assert (preview_leo.json()["wholeCancelled"], preview_leo.json()["refundedCents"]) == (False, 3750)

    cancel_noah = await api.post(f"/v1/registrations/{noah['id']}/days/{second_day}/cancel", headers=keyed(parent))
    assert cancel_noah.is_success, cancel_noah.text[:300]
    assert cancel_noah.json()["refundedCents"] == 7731
    cancel_leo = await api.post(f"/v1/registrations/{leo['id']}/days/{second_day}/cancel", headers=keyed(parent))
    assert cancel_leo.is_success, cancel_leo.text[:300]
    assert cancel_leo.json()["refundedCents"] == 3750
    assert 7731 + 3750 == 11481

    rows = await db.db.query(
        "SELECT registration_id AS id, COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS back "
        "FROM payments WHERE registration_id = ANY($1) GROUP BY registration_id",
        [[noah["id"], leo["id"]]],
    )
    back = {row["id"]: row["back"] for row in rows}
    assert back[noah["id"]] == 7731 + 7731
    assert back[leo["id"]] == 3750

    rows = await db.db.query("SELECT id, refund_first_day_id AS day FROM event_registrations WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    firsts = {row["id"]: row["day"] for row in rows}
    assert firsts[noah["id"]] == second_day
    assert firsts[leo["id"]] == first_day


async def test_15_cancel_one_camp_day_back_exact_share(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(8), _in(10), 25500)
    [first_day, _, _] = await _day_ids(event_id)
    parent, leo_id = await _self_player(api, "Leo Kim")
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": leo_id, "photoConsent": True, "method": "card"}
    )
    await _pay_order(api, made)
    reg_id = made.json()["registration"]["id"]
    [paid] = await db.db.query("SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS total FROM payments WHERE registration_id = $1", [reg_id])
    assert paid["total"] == 26293

    preview = await api.get(f"/v1/registrations/{reg_id}/days/{first_day}/cancel-preview", headers=parent)
    assert preview.is_success, preview.text[:200]
    assert (preview.json()["wholeCancelled"], preview.json()["refundedCents"]) == (False, 8764)
    cancelled = await api.post(f"/v1/registrations/{reg_id}/days/{first_day}/cancel", headers=keyed(parent))
    assert cancelled.is_success, cancelled.text[:300]
    assert cancelled.json()["refundedCents"] == 8764


async def test_15_late_day_keeps_the_card_fee_and_started_first_day_pays_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(7), 25500)
    [first_day, second_day] = await _day_ids(event_id)
    parent, leo_id = await _self_player(api, "Leo Kim")
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": leo_id, "photoConsent": True, "method": "card"}
    )
    await _pay_order(api, made)
    reg_id = made.json()["registration"]["id"]

    preview = await api.get(f"/v1/registrations/{reg_id}/days/{second_day}/cancel-preview", headers=parent)
    assert preview.is_success, preview.text[:200]
    assert (preview.json()["wholeCancelled"], preview.json()["refundedCents"]) == (False, 6375)
    cancelled = await api.post(f"/v1/registrations/{reg_id}/days/{second_day}/cancel", headers=keyed(parent))
    assert cancelled.is_success, cancelled.text[:300]
    assert cancelled.json()["refundedCents"] == 6375
    [fee] = await db.db.query("SELECT COALESCE(sum(fee_refund_requested_cents), 0)::int AS n FROM payments WHERE registration_id = $1", [reg_id])
    assert fee["n"] == 0

    await db.db.query("UPDATE event_days SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [first_day])
    preview = await api.get(f"/v1/registrations/{reg_id}/days/{first_day}/cancel-preview", headers=parent)
    assert preview.status_code == 409, preview.text[:200]
    late = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(parent))
    assert late.is_success, late.text[:300]
    detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
    assert detail.json()["registration"]["status"] == "cancelled"


async def test_121_coach_day_cancel_moves_free_time_to_the_next_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(6), _in(9), 15000, weekdays=[_weekday(6) % 7, _weekday(8) % 7, _weekday(9) % 7])
    [first_day, second_day, _] = await _day_ids(event_id)
    parent, kid_id = await _self_player(api, "Kid Camper")
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": kid_id, "photoConsent": True, "method": "card"}
    )
    await _pay_order(api, made)
    reg_id = made.json()["registration"]["id"]
    detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
    assert detail.json()["cancelTerms"]["refundCents"] == 7500

    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{first_day}/cancel", headers=keyed(coach_headers), json={"reason": "Weather"})
    assert cancelled.is_success, cancelled.text[:300]
    [row] = await db.db.query("SELECT refund_first_day_id AS day FROM event_registrations WHERE id = $1", [reg_id])
    assert row["day"] == second_day
    [start] = await db.db.query("SELECT starts_at AS at FROM event_days WHERE id = $1", [second_day])
    deadline = start["at"] - timedelta(days=7)
    clock.pin(deadline - timedelta(minutes=1))
    try:
        detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
        assert detail.json()["cancelTerms"]["refundCents"] == 10000
        assert "Full refund" in detail.json()["cancelTerms"]["summary"]
        clock.pin(deadline + timedelta(minutes=1))
        detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
        assert detail.json()["cancelTerms"]["refundCents"] == 5000
    finally:
        clock.pin(None)
