import httpx

from app.core import db as _db
from app.domains.schedule.service import day_cancel as day_cancel_svc
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _camp(api: httpx.AsyncClient, coach: dict) -> tuple[str, list[str], str]:
    patched = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    start = world.in_days(10)
    end = world.in_days(12)
    created = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "audience": "juniors",
            "methods": ["venmo"],
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "All three days", "priceCents": 24000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})
    assert published.status_code == 200, published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    return event_id, [day["id"] for day in detail["days"]], detail["options"][0]["id"]


async def _register(api: httpx.AsyncClient, coach: dict, event_id: str, option_id: str, player_id: str, payer: dict, days: list[str] | None) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=payer,
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    registration_id = made.json()["registration"]["id"]
    if days is not None:
        await _db.db.query("UPDATE event_registrations SET day_ids = $2, price_cents = $3 WHERE id = $1", [registration_id, days, len(days) * 8000])
    return registration_id


async def _family() -> tuple[dict, str, str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2016)
    leo = await world.junior(parent, "Leo Kim", 2017)
    return parent, noah["id"], leo["id"]


async def test_covered_day_settles_and_legacy_still_cancels(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    parent, noah, leo = await _family()
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [noah])
    payer = await on_the_phone(parent)
    chosen = await _register(api, coach, event_id, option_id, noah, payer, [day_ids[1], day_ids[2]])
    legacy = await _register(api, coach, event_id, option_id, leo, payer, None)
    settled = await api.post(f"/v1/host/events/{event_id}/days/{day_ids[1]}/cancel", headers=coach, json={"reason": "Rain"})
    assert settled.status_code == 200, settled.text[:200]
    assert settled.json()["notified"] == 2
    assert settled.json()["summary"] == "Cancelled. Everyone is told."
    [day] = await _db.db.query("SELECT status FROM event_days WHERE id = $1", [day_ids[1]])
    assert day["status"] == "cancelled"
    assert settled.json()["owedReducedCents"] == 16000
    [cut] = await _db.db.query("SELECT price_cents, balance_due_cents, day_ids, status FROM event_registrations WHERE id = $1", [chosen])
    assert (cut["price_cents"], cut["balance_due_cents"], cut["day_ids"], cut["status"]) == (8000, 8000, [day_ids[1], day_ids[2]], "confirmed")
    [kept] = await _db.db.query("SELECT price_cents, balance_due_cents, status FROM event_registrations WHERE id = $1", [legacy])
    assert (kept["price_cents"], kept["balance_due_cents"], kept["status"]) == (16000, 16000, "confirmed")
    preview = await api.get(f"/v1/host/events/{event_id}/days/{day_ids[2]}/cancel-preview", headers=coach)
    assert preview.status_code == 200, preview.text[:200]
    assert preview.json()["notified"] == 2
    done = await api.post(f"/v1/host/events/{event_id}/days/{day_ids[0]}/cancel", headers=coach, json={"reason": "Rain"})
    assert done.json()["notified"] == 1, done.text[:200]
    [first] = await _db.db.query("SELECT status FROM event_days WHERE id = $1", [day_ids[0]])
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [legacy])
    assert (first["status"], reg["status"]) == ("cancelled", "confirmed")


async def test_legacy_registration_keeps_every_day_cancellable(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    parent, noah, _ = await _family()
    await _register(api, coach, event_id, option_id, noah, await on_the_phone(parent), None)
    for day_id in day_ids:
        done = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=coach, json={"reason": "Rain"})
        assert done.status_code == 200, done.text[:200]
    rows = await _db.db.query("SELECT status FROM event_days ORDER BY date")
    assert [row["status"] for row in rows] == ["cancelled", "cancelled", "cancelled"]


async def test_whole_camp_cancel_works_with_chosen_days(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    parent, noah, _ = await _family()
    registration_id = await _register(api, coach, event_id, option_id, noah, await on_the_phone(parent), [day_ids[0], day_ids[2]])
    done = await api.post(f"/v1/host/events/{event_id}/cancel", headers=coach, json={"reason": "Weather"})
    assert done.json()["notified"] == 1, done.text[:200]
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [registration_id])
    assert reg["status"] != "confirmed"


async def test_cancel_terms_follow_day_shares_for_chosen_and_all_days(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    parent, noah, leo = await _family()
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [noah])
    payer = await on_the_phone(parent)
    chosen = await _register(api, coach, event_id, option_id, noah, payer, [day_ids[2]])
    legacy = await _register(api, coach, event_id, option_id, leo, payer, None)
    await _db.db.query(
        "UPDATE event_registrations SET price_cents = 8000, payment_status = 'paid_external', paid_external_cents = 8000 WHERE id = ANY($1)", [[chosen, legacy]]
    )
    await _db.db.query("UPDATE event_days SET starts_at = starts_at - interval '5 days', ends_at = ends_at - interval '5 days'")
    a = (await api.get(f"/v1/registrations/{chosen}", headers=payer)).json()
    b = (await api.get(f"/v1/registrations/{legacy}", headers=payer)).json()
    assert (a["cancelTerms"]["summary"], a["cancelTerms"]["rule"], a["cancelTerms"]["outsideBackCents"]) == (
        "Late cancellation: 50% back. Alex sends $40 back by Venmo.",
        "Cancelling now keeps $40.",
        4000,
    )
    assert (b["cancelTerms"]["summary"], b["cancelTerms"]["rule"], b["cancelTerms"]["outsideBackCents"]) == (
        "Late cancellation: Alex sends $40.01 back by Venmo.",
        "Cancelling now keeps $39.99.",
        4001,
    )
    assert (a["cancelTerms"]["refundCents"], a["cancelTerms"]["claimBackCents"], a["cancelTerms"]["lateRefundPct"]) == (0, 0, 50)
    assert (b["cancelTerms"]["refundCents"], b["cancelTerms"]["claimBackCents"], b["cancelTerms"]["lateRefundPct"]) == (0, 0, 50)


async def test_day_cancel_is_all_or_nothing(api: httpx.AsyncClient, monkeypatch) -> None:
    teacher, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    [day] = await _db.db.query("SELECT date::text AS day FROM event_days WHERE id = $1", [day_ids[0]])
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=4000, methods=["cash"], startDate=day["day"], startTime="14:00")
    session = {"id": await people.session_id(made["offering"]["id"])}
    parent, noah, _ = await _family()
    await _register(api, coach, event_id, option_id, noah, await on_the_phone(parent), None)
    [date] = await _db.db.query(
        "SELECT ((s.starts_at AT TIME ZONE o.timezone)::date)::text AS day FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [session["id"]],
    )
    preview = await api.get(f"/v1/coach/days/{date['day']}/cancel-preview", headers=coach)
    assert preview.status_code == 200, preview.text[:200]

    async def boom(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(day_cancel_svc, "cancel_event_day", boom)
    failed = await api.post(f"/v1/coach/days/{date['day']}/cancel", headers=coach, json={"reason": "Rain", "version": preview.json()["version"]})
    assert failed.status_code == 500, failed.text[:200]
    [row] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [session["id"]])
    assert row["status"] == "scheduled"
    assert await _db.db.query("SELECT 1 FROM notifications WHERE kind = 'session.cancelled'") == []
    assert await _db.db.query("SELECT 1 FROM payments WHERE refund_requested_cents > 0") == []


async def test_rainy_day_cancel_settles_chosen_and_cancels_legacy(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    event_id, day_ids, option_id = await _camp(api, coach)
    [date] = await _db.db.query("SELECT date::text AS day FROM event_days WHERE id = $1", [day_ids[1]])
    made = await world.lesson(
        teacher, kind="private", capacity=1, audience="all", priceCents=9000, methods=["cash"], title="Private lesson", startDate=date["day"], startTime="14:00"
    )
    session = {"id": await people.session_id(made["offering"]["id"])}
    parent, noah, leo = await _family()
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [noah])
    payer = await on_the_phone(parent)
    lesson_booking = await api.post("/v1/bookings", headers=payer, json={"sessionId": session["id"], "playerIds": [noah], "method": "cash"})
    assert lesson_booking.status_code == 201, lesson_booking.text[:200]
    chosen = await _register(api, coach, event_id, option_id, leo, payer, [day_ids[1], day_ids[2]])
    preview = await api.get(f"/v1/coach/days/{date['day']}/cancel-preview", headers=coach)
    assert preview.status_code == 200, preview.text[:200]
    rainy = await api.post(f"/v1/coach/days/{date['day']}/cancel", headers=coach, json={"reason": "Rain", "version": preview.json()["version"]})
    assert rainy.status_code == 200, rainy.text[:200]
    assert (rainy.json()["lessons"], rainy.json()["campDays"]) == (1, 1), rainy.text[:200]
    [row] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [session["id"]])
    assert row["status"] == "cancelled"
    [day] = await _db.db.query("SELECT status FROM event_days WHERE id = $1", [day_ids[1]])
    assert day["status"] == "cancelled"
    [cut] = await _db.db.query("SELECT price_cents, balance_due_cents, status FROM event_registrations WHERE id = $1", [chosen])
    assert (cut["price_cents"], cut["balance_due_cents"], cut["status"]) == (8000, 8000, "confirmed")
