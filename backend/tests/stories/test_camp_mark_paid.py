from datetime import date, timedelta

import httpx

from app.core import db
from app.shared.events_format import event_session_label
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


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
) -> tuple[str, str]:
    body: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["cash", "zelle"],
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


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def test_got_it_marks_the_child_it_names(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    order_id = made.json()["order"]["id"]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]

    got_it = await api.post(f"/v1/host/registrations/{noah['id']}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert got_it.status_code == 200, got_it.text[:300]
    assert got_it.json()["message"] == "Marked paid"
    rows = await db.db.query(
        "SELECT payment_status AS ps, paid_external_cents AS outside FROM event_registrations WHERE id = ANY($1)", [[noah["id"], leo["id"]]]
    )
    assert sorted((r["ps"], r["outside"]) for r in rows) == [("due", 0), ("paid_external", 15000)]
    assert [r["n"] for r in await db.db.query("SELECT amount_cents AS n FROM outside_receipts")] == [15000]

    undone = await api.post(f"/v1/host/registrations/{noah['id']}/undo-mark-paid", headers=keyed(coach), json={})
    assert undone.status_code == 200, undone.text[:300]
    rows = await db.db.query("SELECT payment_status AS ps FROM event_registrations WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    assert [r["ps"] for r in rows] == ["due", "due"]


async def test_signup_dates_name_each_day_when_there_is_a_gap(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)])
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    detail = await api.get(f"/v1/registrations/{made.json()['registration']['id']}", headers=parent)
    live = await db.db.query(
        "SELECT d.date::text AS day, d.starts_at AS \"startsAt\" FROM event_days d WHERE d.event_id = $1 AND d.status = 'scheduled' ORDER BY d.starts_at",
        [event_id],
    )
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    want = event_session_label([(r["day"], r["startsAt"]) for r in live], ev["timezone"])
    assert want in detail.json()["groupLine"], detail.json()["groupLine"]

    solid_id, solid_option = await _camp(api, coach, _in(5), _in(7), 15000)
    made2 = await api.post(
        f"/v1/events/{solid_id}/registrations",
        headers=keyed(parent),
        json={"optionId": solid_option, "playerId": noah_id, "photoConsent": True, "method": "zelle"},
    )
    assert made2.status_code == 201, made2.text[:300]
    detail2 = await api.get(f"/v1/registrations/{made2.json()['registration']['id']}", headers=parent)
    assert "\u2013" in detail2.json()["groupLine"]
    assert " and " not in detail2.json()["groupLine"]


async def test_reported_order_sentence_shows_whole_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(10), 7500)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    order_id = made.json()["order"]["id"]

    async def how_to_pay(reg_id: str) -> dict | None:
        detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
        assert detail.is_success, detail.text[:300]
        return detail.json()["howToPay"]

    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    pay = await how_to_pay(noah["id"])
    assert pay is not None
    assert pay["sent"]["amountCents"] == 15000
    assert pay["sentLabel"] == "I’ve sent it by Zelle"
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(parent), json={"eventId": event_id, "playerIds": [noah_id, leo_id]})
    assert preview.is_success, preview.text[:300]
    for player in preview.json()["players"]:
        arrived = [line["priceCents"] for line in player["money"]["back"]["lines"] if line["way"] == "if_arrived"]
        assert arrived == [7500]
    together_arrived = [line["priceCents"] for line in preview.json()["together"]["back"]["lines"] if line["way"] == "if_arrived"]
    assert together_arrived == [7500, 7500]
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.is_success, paid.text[:300]
    assert await how_to_pay(noah["id"]) is None


async def test_reported_order_sentence_after_cancel_or_dispute(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(10), 7500)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    order_id = made.json()["order"]["id"]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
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
