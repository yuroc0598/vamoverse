from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.types import Actor
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events as host_events_svc
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone, refusal


def _camp_data(**over: Any) -> NewEvent:
    data: dict[str, Any] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Summer Camp",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Whole camp", "priceCents": 0}],
    }
    data.update(over)
    return NewEvent.model_validate(data)


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _cash(option_id: str, player_id: str) -> dict[str, object]:
    return {"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "cash"}


def _venmo(option_id: str, player_id: str) -> dict[str, object]:
    return {"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "venmo"}


async def _self_player(actor: Actor) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    return row["id"]


async def _open_camp(coach: Actor) -> dict[str, Any]:
    assert coach["providerId"] is not None
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, _camp_data())
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def test_family_signs_up_and_manages(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    detail = await _open_camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    player_actor = await world.player()
    player = await on_the_phone(player_actor)
    player_id = await _self_player(player_actor)

    quoted = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=player, json={"playerIds": [player_id]})
    assert (quoted.status_code, quoted.json()["playerCount"]) == (200, 1)

    wish = {"optionId": option_id, "playerId": player_id, "photoConsent": True}
    placed = await api.post(f"/v1/events/{event_id}/registrations", headers=_new(player), json=wish)
    assert placed.status_code == 201
    body = placed.json()
    assert (body["registration"]["status"], body["checkoutUrl"]) == ("confirmed", None)
    assert body["registration"]["id"] in body["manageUrl"]
    registration_id = body["registration"]["id"]

    same = await api.post(f"/v1/events/{event_id}/registrations", headers=_new(player), json=wish)
    assert (same.status_code, same.json()["registration"]["id"], same.json()["message"]) == (201, registration_id, "Already signed up.")

    mine = (await api.get("/v1/registrations", headers=player)).json()
    assert [row["id"] for row in mine["items"]] == [registration_id]

    one = (await api.get(f"/v1/registrations/{registration_id}", headers=player)).json()
    assert (one["registration"]["id"], one["access"]) == (registration_id, "owner")

    day_id = one["days"][0]["id"]
    preview = (await api.get(f"/v1/registrations/{registration_id}/days/{day_id}/cancel-preview", headers=player)).json()
    assert (preview["dayId"], preview["wholeCancelled"]) == (day_id, False)

    undone = await api.post(f"/v1/registrations/{registration_id}/days/{day_id}/cancel", headers=_new(player))
    assert (undone.status_code, undone.json()["remainingDays"]) == (200, 2)

    cancelled = await api.post(f"/v1/registrations/{registration_id}/cancel", headers=_new(player))
    assert (cancelled.status_code, cancelled.json()["registration"]["status"]) == (200, "cancelled")


async def test_signup_access(api: httpx.AsyncClient) -> None:
    assert (await api.get("/v1/registrations")).status_code == 401
    stranger = await on_the_phone(await world.player("Stranger Danger"))
    assert refusal(await api.get("/v1/registrations/nope", headers=stranger)) == (404, "not_found", None)


async def test_signup_wrong_fields_are_named(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player())
    refused = await api.post("/v1/events/e1/registrations", headers=_new(player), json={"colour": "red"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    assert sorted(field["path"] for field in refused.json()["error"]["details"]["fields"]) == ["colour", "photoConsent"]


async def test_host_runs_signups(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1", [coach_actor["providerId"]])
    assert coach_actor["providerId"] is not None
    detail = await host_events_svc.create_event(
        db.db,
        coach_actor["providerId"],
        coach_actor,
        _camp_data(options=[{"label": "Week one", "priceCents": 0}, {"label": "Week two", "priceCents": 0}]),
    )
    event_id = detail["event"]["id"]
    await host_events_svc.publish_event(db.db, coach_actor, event_id)
    player_actor = await world.player()
    player = await on_the_phone(player_actor)
    [prow] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [player_actor["userId"]])
    wish = {"optionId": detail["options"][0]["id"], "playerId": prow["id"], "photoConsent": True}
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(player), json=wish)).json()
    registration_id = placed["registration"]["id"]

    assert refusal(await api.get(f"/v1/host/events/{event_id}/registrations", headers=player)) == (404, "not_found", None)

    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert [row["registrationId"] for row in rows] == [registration_id]

    summary = (await api.get(f"/v1/host/events/{event_id}/roster-summary", headers=coach)).json()
    assert summary["taken"] >= 1

    sheet = (await api.get(f"/v1/host/events/{event_id}/registrations/csv", headers=coach)).json()
    assert sheet["filename"].endswith(".csv") and "Maya Chen" in sheet["csv"]

    one = (await api.get(f"/v1/registrations/{registration_id}", headers=coach)).json()
    day_id = one["days"][0]["id"]
    taken = (await api.get(f"/v1/host/events/{event_id}/days/{day_id}/attendance", headers=coach)).json()
    assert [row["registrationId"] for row in taken["rows"]] == [registration_id]
    marked = (await api.put(f"/v1/host/registrations/{registration_id}/days/{day_id}/attendance", headers=_new(coach), json={"status": "present"})).json()
    assert marked["status"] == "present"

    targets = (await api.get(f"/v1/host/registrations/{registration_id}/move-targets", headers=coach)).json()
    assert any(target["optionId"] == detail["options"][1]["id"] for target in targets["targets"])

    moved = (
        await api.post(
            f"/v1/host/registrations/{registration_id}/move",
            headers=_new(coach),
            json={"toOptionId": detail["options"][1]["id"], "refund": "none"},
        )
    ).json()
    assert moved["registration"]["optionId"] == detail["options"][1]["id"]
    moved_id = moved["registration"]["registrationId"]

    assert coach_actor["providerId"] is not None
    priced = await host_events_svc.create_event(
        db.db,
        coach_actor["providerId"],
        coach_actor,
        _camp_data(title="Paid Camp", methods=["cash", "venmo", "zelle"], options=[{"label": "All in", "priceCents": 500}]),
    )
    await host_events_svc.publish_event(db.db, coach_actor, priced["event"]["id"])
    placed2 = (
        await api.post(
            f"/v1/events/{priced['event']['id']}/registrations",
            headers=_new(player),
            json=_cash(priced["options"][0]["id"], prow["id"]),
        )
    ).json()
    owed_id = placed2["registration"]["id"]

    paid = (await api.post(f"/v1/host/registrations/{owed_id}/mark-paid", headers=_new(coach), json={"method": "cash"})).json()
    assert paid["undoLabel"] != "" and paid["message"] != ""

    undone = (await api.post(f"/v1/host/registrations/{owed_id}/undo-mark-paid", headers=_new(coach))).json()
    assert undone["message"] != ""

    fixed = (await api.post(f"/v1/host/registrations/{owed_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})).json()
    changed = (await api.post(f"/v1/host/registrations/{owed_id}/change-paid", headers=_new(coach), json={"method": "zelle"})).json()
    assert (fixed["payMethod"], changed["payMethod"]) == ("venmo", "zelle")

    back = (await api.post(f"/v1/host/registrations/{owed_id}/mark-not-paid", headers=_new(coach))).json()
    assert back["message"] != ""

    sent = (await api.post(f"/v1/host/registrations/{moved_id}/refund-sent", headers=_new(coach), json={})).json()
    assert sent == {"sent": False}

    waived = (await api.post(f"/v1/host/registrations/{owed_id}/waive-fee", headers=_new(coach))).json()
    assert waived["id"] == owed_id

    gone = (await api.post(f"/v1/host/registrations/{moved_id}/remove", headers=_new(coach), json={"refund": "none"})).json()
    assert gone["registration"]["status"] == "cancelled"


async def _family_two(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, str]:
    coach = await world.coach()
    parent = await world.player("Pat Parent")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    first = await world.junior(parent, "Kid One", 2015)
    second = await world.junior(parent, "Tot Two", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return coach, await on_the_phone(parent), first["id"], second["id"]


async def _priced_camp(coach: dict, **over: object) -> dict:
    base: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Paid Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "All in", "priceCents": 500}],
    }
    base.update(over)
    assert coach["providerId"] is not None
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(base))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def test_two_children_one_payment(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach)
    option_id = detail["options"][0]["id"]
    entries = [{"playerId": first_id, "optionId": option_id}, {"playerId": second_id, "optionId": option_id}]
    made = await api.post(
        f"/v1/events/{detail['event']['id']}/registrations",
        headers=_new(parent),
        json={"entries": entries, "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    body = made.json()
    assert body["order"]["totalCents"] == 1000
    assert [row["status"] for row in body["registrations"]] == ["confirmed", "confirmed"]
    ids = [row["id"] for row in body["registrations"]]
    rows = await db.db.query("SELECT order_id, COUNT(*) AS n FROM event_registrations WHERE id = ANY($1) GROUP BY order_id", [ids])
    assert (len(rows), rows[0]["n"], rows[0]["order_id"] is not None) == (1, 2, True)


async def test_waitlist_opens_and_is_paid(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach, capacity=1, title="Tiny Camp")
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    first = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    second = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert (first["registration"]["status"], second["registration"]["status"]) == ("confirmed", "waitlisted")
    await api.post(f"/v1/registrations/{first['registration']['id']}/cancel", headers=_new(parent))
    mine = (await api.get("/v1/registrations", headers=parent)).json()
    opened = next(row for row in mine["items"] if row["id"] == second["registration"]["id"])
    assert (opened["status"], opened["paymentStatus"]) == ("invited", "none")
    taken = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert (taken["registration"]["id"], taken["registration"]["status"], taken["registration"]["paymentStatus"]) == (opened["id"], "confirmed", "due")
    coach_headers = await on_the_phone(coach)
    paid = (await api.post(f"/v1/host/registrations/{opened['id']}/mark-paid", headers=_new(coach_headers), json={"method": "cash"})).json()
    assert paid["paymentStatus"] == "paid_external"
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE registration_id = $1", [opened["id"]])
    assert [row["amount_cents"] for row in receipts] == [500]


async def test_cancelled_camp_day_refunds_exact_share(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    detail = await _priced_camp(coach, title="Share Camp", options=[{"label": "All in", "priceCents": 3000}])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    coach_headers = await on_the_phone(coach)
    await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "cash"})
    one = (await api.get(f"/v1/registrations/{registration_id}", headers=parent)).json()
    day_id = one["days"][0]["id"]
    undone = (await api.post(f"/v1/registrations/{registration_id}/days/{day_id}/cancel", headers=_new(parent))).json()
    assert (undone["refundedCents"], undone["remainingDays"]) == (0, 2)
    assert "$10 back in cash" in undone["refundLine"]
    due = await db.db.query("SELECT amount_cents FROM refunds_due WHERE registration_id = $1", [registration_id])
    assert [row["amount_cents"] for row in due] == [1000]


async def test_withdraw_pays_nothing_back(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    assert coach["providerId"] is not None
    detail = await host_events_svc.create_event(
        db.db,
        coach["providerId"],
        coach,
        NewEvent.model_validate(
            {
                "kind": "match",
                "title": "Open Singles",
                "audience": "all",
                "capacity": 64,
                "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["cash"],
                "options": [{"label": "Open", "priceCents": 500, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    actor = await world.player()
    player = await on_the_phone(actor)
    [prow] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    placed = (
        await api.post(
            f"/v1/events/{detail['event']['id']}/registrations",
            headers=_new(player),
            json=_cash(detail["options"][0]["id"], prow["id"]),
        )
    ).json()
    registration_id = placed["registration"]["id"]
    coach_headers = await on_the_phone(coach)
    gone = (await api.post(f"/v1/host/registrations/{registration_id}/withdraw", headers=_new(coach_headers), json={})).json()
    assert gone["status"] == "withdrawn"
    due = await db.db.query("SELECT amount_cents FROM refunds_due WHERE registration_id = $1", [registration_id])
    assert due == []


async def test_remove_refunds_in_full(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    detail = await _priced_camp(coach, title="Refund Camp")
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    coach_headers = await on_the_phone(coach)
    await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "cash"})
    gone = (await api.post(f"/v1/host/registrations/{registration_id}/remove", headers=_new(coach_headers), json={"refund": "full"})).json()
    assert (gone["registration"]["status"], gone["refundedCents"]) == ("cancelled", 0)
    due = await db.db.query("SELECT amount_cents, method FROM refunds_due WHERE registration_id = $1", [registration_id])
    assert [(row["amount_cents"], row["method"]) for row in due] == [(500, "cash")]


async def test_mark_paid_and_correct_with_cents(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1", [coach["providerId"]])
    detail = await _priced_camp(coach, title="Correct Camp", methods=["cash", "venmo", "zelle"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    assert placed["registration"]["paymentStatus"] == "due"
    coach_headers = await on_the_phone(coach)
    paid = (await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "cash"})).json()
    assert (paid["paymentStatus"], paid["payMethod"]) == ("paid_external", "cash")
    receipts = await db.db.query("SELECT amount_cents, method FROM outside_receipts WHERE registration_id = $1", [registration_id])
    assert [(row["amount_cents"], row["method"]) for row in receipts] == [(500, "cash")]
    repeat = await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "venmo"})
    assert repeat.status_code == 409
    changed = (await api.post(f"/v1/host/registrations/{registration_id}/change-paid", headers=_new(coach_headers), json={"method": "venmo"})).json()
    assert changed["payMethod"] == "venmo"


async def _card_camp(coach: dict, **over: object) -> dict:
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]])
    base: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Card Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["card"],
        "options": [{"label": "All in", "priceCents": 500}],
    }
    base.update(over)
    assert coach["providerId"] is not None
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(base))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def test_checkout_opens_a_card_payment(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    mine = await on_the_phone(parent)
    detail = await _card_camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (
        await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=_new(mine),
            json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True, "method": "card"},
        )
    ).json()
    registration_id = placed["registration"]["id"]
    assert placed["registration"]["status"] == "held"
    link = await api.post(f"/v1/registrations/{registration_id}/checkout", headers=_new(mine))
    assert link.status_code == 200, link.text[:300]
    assert link.json()["checkoutUrl"]
    pending = await db.db.query("SELECT amount_cents, status FROM payments WHERE registration_id = $1 AND mode = 'checkout'", [registration_id])
    assert [(row["amount_cents"], row["status"]) for row in pending] == [(500, "pending")]


async def test_pay_balance_opens_a_card_payment(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    mine = await on_the_phone(parent)
    detail = await _card_camp(coach, methods=["card", "cash"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(mine), json=_cash(option_id, junior["id"]))).json()
    registration_id = placed["registration"]["id"]
    link = await api.post(f"/v1/registrations/{registration_id}/pay-balance", headers=_new(mine))
    assert link.status_code == 200, link.text[:300]
    assert link.json()["checkoutUrl"]


async def test_mark_sent_succeeds(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [coach["providerId"]])
    detail = await _priced_camp(coach, title="Sent Camp", methods=["venmo"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_venmo(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    sent = (await api.post(f"/v1/registrations/{registration_id}/mark-sent", headers=_new(parent), json={"method": "venmo"})).json()
    assert sent["registration"]["id"] == registration_id
    rows = await db.db.query("SELECT sent_at FROM event_registrations WHERE id = $1", [registration_id])
    assert rows[0]["sent_at"] is not None


async def test_admit_from_the_waitlist(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach, capacity=1, title="Full Camp")
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    first = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    second = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert second["registration"]["status"] == "waitlisted"
    coach_headers = await on_the_phone(coach)
    admitted = (await api.post(f"/v1/host/registrations/{second['registration']['id']}/admit", headers=_new(coach_headers))).json()
    assert admitted["message"] != ""
    one = (await api.get(f"/v1/registrations/{second['registration']['id']}", headers=parent)).json()
    assert (one["registration"]["status"], one["registration"]["paymentStatus"]) == ("invited", "none")
    taken = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert (taken["registration"]["id"], taken["registration"]["status"], taken["registration"]["paymentStatus"]) == (
        second["registration"]["id"],
        "confirmed",
        "due",
    )
    await api.post(f"/v1/registrations/{first['registration']['id']}/cancel", headers=_new(parent))


async def test_refund_sent_marks_a_real_refund(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [coach["providerId"]])
    detail = await _priced_camp(coach, title="Refund Sent Camp", methods=["venmo"], options=[{"label": "All in", "priceCents": 3000}])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_venmo(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    coach_headers = await on_the_phone(coach)
    await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "venmo"})
    one = (await api.get(f"/v1/registrations/{registration_id}", headers=parent)).json()
    await api.post(f"/v1/registrations/{registration_id}/days/{one['days'][0]['id']}/cancel", headers=_new(parent))
    sent = (await api.post(f"/v1/host/registrations/{registration_id}/refund-sent", headers=_new(coach_headers), json={})).json()
    assert sent == {"sent": True}
    due = await db.db.query("SELECT sent_at FROM refunds_due WHERE registration_id = $1", [registration_id])
    assert len(due) == 1 and due[0]["sent_at"] is not None


async def test_camp_bill_without_method_shows_and_pays(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    assert coach_actor["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach_actor["providerId"]])
    detail = await host_events_svc.create_event(
        db.db, coach_actor["providerId"], coach_actor, _camp_data(audience="all", methods=["venmo"], options=[{"label": "Both days", "priceCents": 15000}])
    )
    await host_events_svc.publish_event(db.db, coach_actor, detail["event"]["id"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    coach = await on_the_phone(coach_actor)
    parent = await world.player("Camp Parent")
    mine = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Camp", 2015)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=_new(mine),
        json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code == 201, placed.text[:200]
    reg_id = placed.json()["registration"]["id"]
    await db.db.query("UPDATE event_registrations SET pay_method = NULL WHERE id = $1", [reg_id])
    topay = (await api.get("/v1/payments/to-pay", headers=mine)).json()
    [item] = [i for i in topay["items"] if i["registrationId"] == reg_id]
    assert (item["amountCents"], item["method"]) == (15000, None)
    mine_ledger = (await api.get("/v1/money/ledger", headers=mine)).json()
    [row] = [r for r in mine_ledger["pending"] if r["ref"] == reg_id]
    assert {a["key"] for a in row["actions"]} >= {"pay", "iPaid"}
    theirs = (await api.get("/v1/money/ledger", headers=coach)).json()
    [their_row] = [r for r in theirs["pending"] if r["ref"] == reg_id]
    assert {a["key"] for a in their_row["actions"]} >= {"gotIt", "remind"}
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]


async def test_camp_day_refund_rows_name_child_and_day(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    assert coach_actor["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach_actor["providerId"]])
    detail = await host_events_svc.create_event(
        db.db,
        coach_actor["providerId"],
        coach_actor,
        _camp_data(
            audience="all",
            methods=["venmo"],
            refund={"fullRefundDaysBefore": 0, "lateRefundPct": 0},
            options=[{"label": "Both days", "priceCents": 15000}],
        ),
    )
    await host_events_svc.publish_event(db.db, coach_actor, detail["event"]["id"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    coach = await on_the_phone(coach_actor)
    parent = await world.player("Camp Parent")
    mine = await on_the_phone(parent)
    first = await world.junior(parent, "Noah Camp", 2015)
    second = await world.junior(parent, "Leo Camp", 2016)
    reg_ids = []
    for junior in (first, second):
        placed = await api.post(
            f"/v1/events/{event_id}/registrations", headers=_new(mine), json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True}
        )
        assert placed.status_code == 201, placed.text[:200]
        reg_ids.append(placed.json()["registration"]["id"])
    for reg_id in reg_ids:
        paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})
        assert paid.status_code == 200, paid.text[:200]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    for reg_id in reg_ids:
        undone = await api.post(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel", headers=_new(mine), json={})
        assert undone.status_code == 200, undone.text[:200]
    theirs = (await api.get("/v1/money/ledger", headers=coach)).json()
    coach_rows = [r for r in theirs["pending"] if r["ref"] in reg_ids]
    assert {r["title"] for r in coach_rows} == {"Refund for Noah’s Summer Camp", "Refund for Leo’s Summer Camp"}
    assert all(r["forText"] and r["forText"].startswith("For ") for r in coach_rows)
    assert all(r["whenText"] == (r["forText"] or "")[4:] for r in coach_rows)
    assert all("iRefunded" in [a["key"] for a in r["actions"]] for r in coach_rows)
    [noah_row] = [r for r in coach_rows if "Noah" in r["title"]]
    [ask] = [a for a in noah_row["actions"] if a["key"] == "iRefunded"]
    assert ask["confirm"] == f"Record {noah_row['amountText'][1:]} refund to Camp by Venmo?"
    mine_ledger = (await api.get("/v1/money/ledger", headers=mine)).json()
    family_rows = [r for r in mine_ledger["pending"] if r["ref"] in reg_ids]
    assert len(family_rows) == 2
    assert all(r["label"] == "Alex still has to send it" and r["actions"] == [] for r in family_rows)


async def test_freed_camp_spot_is_offered(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach, capacity=1, title="Offered Camp")
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    first = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    second = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert (first["registration"]["status"], second["registration"]["status"]) == ("confirmed", "waitlisted")
    coach_headers = await on_the_phone(coach)
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers)).json()["items"]
    [row] = [r for r in rows if r["registrationId"] == first["registration"]["id"]]
    assert row["freedText"] == "Tot Two, who is waiting for All in, is offered the spot."


async def test_shared_camp_order_row_links_first_signup(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    assert coach_actor["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach_actor["providerId"]])
    detail = await host_events_svc.create_event(
        db.db, coach_actor["providerId"], coach_actor, _camp_data(audience="all", methods=["venmo"], options=[{"label": "Both days", "priceCents": 15000}])
    )
    await host_events_svc.publish_event(db.db, coach_actor, detail["event"]["id"])
    parent = await world.player("Camp Parent")
    mine = await on_the_phone(parent)
    first = await world.junior(parent, "Noah Camp", 2015)
    second = await world.junior(parent, "Leo Camp", 2016)
    placed = await api.post(
        f"/v1/events/{detail['event']['id']}/registrations",
        headers=_new(mine),
        json={
            "entries": [
                {"playerId": first["id"], "optionId": detail["options"][0]["id"]},
                {"playerId": second["id"], "optionId": detail["options"][0]["id"]},
            ],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert placed.status_code == 201, placed.text[:200]
    body = placed.json()
    reg_ids = [r["id"] for r in body["registrations"]]
    mine_ledger = (await api.get("/v1/money/ledger", headers=mine)).json()
    [row] = [r for r in mine_ledger["pending"] if r["ref"] == body["order"]["id"]]
    assert row["destination"] == {"kind": "event", "path": f"/r/{reg_ids[0]}"}


async def test_whole_camp_refund_for_one_cancelled_day_names_only_it(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    assert coach_actor["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach_actor["providerId"]])
    detail = await host_events_svc.create_event(
        db.db,
        coach_actor["providerId"],
        coach_actor,
        _camp_data(
            audience="all",
            methods=["venmo"],
            refund={"fullRefundDaysBefore": 0, "lateRefundPct": 0},
            options=[{"label": "Whole camp", "priceCents": 15000}],
        ),
    )
    await host_events_svc.publish_event(db.db, coach_actor, detail["event"]["id"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    coach = await on_the_phone(coach_actor)
    parent = await world.player("Camp Parent")
    mine = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Camp", 2015)
    placed = await api.post(
        f"/v1/events/{event_id}/registrations", headers=_new(mine), json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True}
    )
    assert placed.status_code == 201, placed.text[:200]
    reg_id = placed.json()["registration"]["id"]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    [day] = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    undone = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=_new(coach), json={"reason": "rain"})
    assert undone.status_code == 200, undone.text[:200]
    theirs = (await api.get("/v1/money/ledger", headers=coach)).json()
    [row] = [r for r in theirs["pending"] if r["ref"] == reg_id]
    assert row["title"] == "Refund for Noah’s Summer Camp"
    assert row["forText"] == f"For {format_date_time(day['starts_at'], detail['event']['timezone'], {'hour': None, 'minute': None})}"


async def test_refund_ack_action_carries_command_on_the_wire(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, _ = await _family_two(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [coach["providerId"]])
    detail = await _priced_camp(coach, title="Refund Ack Camp", methods=["venmo"], options=[{"label": "All in", "priceCents": 3000}])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    placed = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_venmo(option_id, first_id))).json()
    registration_id = placed["registration"]["id"]
    coach_headers = await on_the_phone(coach)
    await api.post(f"/v1/host/registrations/{registration_id}/mark-paid", headers=_new(coach_headers), json={"method": "venmo"})
    one = (await api.get(f"/v1/registrations/{registration_id}", headers=parent)).json()
    await api.post(f"/v1/registrations/{registration_id}/days/{one['days'][0]['id']}/cancel", headers=_new(parent))
    sent = await api.post(f"/v1/host/registrations/{registration_id}/refund-sent", headers=_new(coach_headers), json={})
    assert sent.status_code == 200, sent.text[:200]
    mine_ledger = (await api.get("/v1/money/ledger", headers=parent)).json()
    [row] = [r for r in mine_ledger["pending"] if r["ref"] == registration_id]
    [ack] = [a for a in row["actions"] if a["key"] == "gotIt"]
    assert ack["command"] == "money.refundGotIt"
    assert ack["input"]["refundId"]


async def test_day_list_shows_only_players_in_that_day(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach, capacity=1)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    [day_one, day_two, _day_three] = detail["days"]
    first = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))).json()
    second = (await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, second_id))).json()
    assert (first["registration"]["status"], second["registration"]["status"]) == ("confirmed", "waitlisted")
    coach_headers = await on_the_phone(coach)
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers, params={"dayId": day_one["id"]})).json()["items"]
    assert [(r["playerName"], r["status"], r["statusLabel"]) for r in rows] == [("Kid One", "confirmed", "Signed up"), ("Tot Two", "waitlisted", "Waitlist")]
    assert set(rows[0]["actions"]) >= {"attendance", "move", "withdraw"}
    dropped = await api.post(f"/v1/registrations/{first['registration']['id']}/days/{day_two['id']}/cancel", headers=_new(parent), json={})
    assert dropped.is_success, dropped.text[:300]
    day_two_rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers, params={"dayId": day_two["id"]})).json()["items"]
    assert [(r["playerName"], r["status"]) for r in day_two_rows] == [("Tot Two", "waitlisted")]
    day_one_rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers, params={"dayId": day_one["id"]})).json()["items"]
    assert [r["playerName"] for r in day_one_rows] == ["Kid One", "Tot Two"]
    alien = await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers, params={"dayId": "eday_00000000000000000000000000"})
    assert alien.status_code == 404


async def test_day_list_skips_invited_and_unbooked(api: httpx.AsyncClient) -> None:
    coach, parent, first_id, second_id = await _family_two(api)
    detail = await _priced_camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    [day_one, *_rest] = detail["days"]
    await api.post(f"/v1/events/{event_id}/registrations", headers=_new(parent), json=_cash(option_id, first_id))
    coach_headers = await on_the_phone(coach)
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=_new(coach_headers), json={"playerId": second_id})
    assert invited.status_code == 201, invited.text[:300]
    await world.junior(await world.player("May Parent"), "May June", 2017)
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach_headers, params={"dayId": day_one["id"]})).json()["items"]
    assert [r["playerName"] for r in rows] == ["Kid One"]
