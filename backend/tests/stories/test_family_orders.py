import re

import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.people import connect_card, pay_checkout


async def _camp(api: httpx.AsyncClient, methods: list[str]) -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await connect_card(api, teacher)
    await api.patch("/v1/coach/pay-methods", headers=await on_the_phone(teacher), json={"venmoHandle": "alex-tennis"})
    made = await api.post(
        "/v1/host/events",
        headers=await on_the_phone(teacher),
        json={
            "title": "Winter Camp",
            "locationName": "Central Park Courts",
            "audience": "juniors",
            "methods": methods,
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": _in_days(20), "endDate": _in_days(22), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Whole camp", "priceCents": 37500}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(await on_the_phone(teacher)), json={})
    assert published.status_code in (200, 204), published.text[:200]
    event = await api.get(f"/v1/host/events/{event_id}", headers=await on_the_phone(teacher))
    return {"teacher": teacher, "event_id": event_id, "option_id": event.json()["options"][0]["id"]}


def _in_days(n: int) -> str:
    return world.in_days(n)


async def _family(api: httpx.AsyncClient) -> dict:
    del api
    parent = await world.player("Dave Kim")
    kids = []
    for name, year in (("Noah Kim", 2014), ("Leo Kim", 2015)):
        kid = await world.junior(parent, name, year)
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
        kids.append(kid)
    return {"parent": parent, "kids": kids}


async def test_two_kid_venmo_order_is_one_to_pay_line(api: httpx.AsyncClient) -> None:
    camp = await _camp(api, ["venmo"])
    family = await _family(api)
    phone = await on_the_phone(family["parent"])
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(phone),
        json={
            "optionId": camp["option_id"],
            "photoConsent": True,
            "method": "venmo",
            "entries": [
                {"playerId": family["kids"][0]["id"], "optionId": camp["option_id"]},
                {"playerId": family["kids"][1]["id"], "optionId": camp["option_id"]},
            ],
        },
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    to_pay = await api.get("/v1/payments/to-pay", headers=phone)
    assert to_pay.status_code == 200, to_pay.text[:200]
    assert to_pay.json()["totalCents"] == 75000
    assert len(to_pay.json()["items"]) == 1
    assert to_pay.json()["items"][0]["playerName"] == "Noah and Leo"
    todo = await api.get("/v1/todo", headers=phone)
    assert todo.status_code == 200, todo.text[:200]
    assert len([card for card in todo.json()["cards"] if card["kind"] == "pay"]) == 1


async def test_receipts_cover_card_and_confirmed_venmo(api: httpx.AsyncClient) -> None:
    camp = await _camp(api, ["card"])
    family = await _family(api)
    phone = await on_the_phone(family["parent"])
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(phone),
        json={
            "optionId": camp["option_id"],
            "photoConsent": True,
            "method": "card",
            "entries": [
                {"playerId": family["kids"][0]["id"], "optionId": camp["option_id"]},
                {"playerId": family["kids"][1]["id"], "optionId": camp["option_id"]},
            ],
        },
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    await pay_checkout(api, signed.json()["checkoutUrl"])
    teacher = camp["teacher"]
    offering = await world.lesson(teacher, kind="group", title="Junior Clinic", audience="juniors", capacity=6, methods=["venmo"], priceCents=3000)
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    lesson = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [family["kids"][1]["id"]]})
    assert lesson.status_code == 201, lesson.text[:200]
    booking_id = lesson.json()["booking"]["id"]
    marked = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "venmo"})
    assert marked.status_code in (200, 204), marked.text[:200]
    mine = await api.get("/v1/payments", headers=phone)
    assert mine.status_code == 200, mine.text[:200]
    receipts = mine.json()["receipts"]
    assert len(receipts) == 2
    card = next(row for row in receipts if row["how"] == "Card")
    assert card["amountCents"] > 75000
    venmo = next(row for row in receipts if row["how"] == "Venmo")
    assert venmo["amountText"] == "$30"


async def test_tournament_entrant_becomes_the_coach_client(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=await on_the_phone(teacher), json={"venmoHandle": "alex-tennis"})
    made = await api.post(
        "/v1/host/events",
        headers=await on_the_phone(teacher),
        json={
            "kind": "match",
            "locationName": "Central Park Courts",
            "title": "Open",
            "audience": "adults",
            "methods": ["venmo"],
            "capacity": 32,
            "schedule": {"startDate": _in_days(14), "endDate": _in_days(15), "startTime": "08:00", "endTime": "18:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "options": [{"label": "Singles", "priceCents": 6000, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=await on_the_phone(teacher), json={})).status_code in (200, 204)
    event = await api.get(f"/v1/host/events/{event_id}", headers=await on_the_phone(teacher))
    option_id = event.json()["options"][0]["id"]
    maya = await world.player("Maya Chen")
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(maya)),
        json={"optionId": option_id, "playerId": maya["playerId"], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    assert await _db.db.query("SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], maya["playerId"]]) == [
        {"status": "active"}
    ]


async def test_moved_kid_lesson_names_the_kid_and_both_times(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    family = await _family(api)
    offering = await world.lesson(
        teacher, kind="group", title="Junior Development", audience="juniors", capacity=6, methods=["cash"], priceCents=3000, startTime="15:30"
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    phone = await on_the_phone(family["parent"])
    lesson = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [family["kids"][1]["id"]]})
    assert lesson.status_code == 201, lesson.text[:200]
    moved = await api.post(f"/v1/coach/sessions/{session['id']}/move", headers=keyed(await on_the_phone(teacher)), json={"startTime": "16:30"})
    assert moved.status_code in (200, 204), moved.text[:200]
    detail = await api.get(f"/v1/bookings/{lesson.json()['booking']['id']}", headers=phone)
    assert detail.status_code == 200, detail.text[:200]
    text = detail.json()["moveAsk"]["text"]
    assert re.match(r"^Alex moved Leo’s Junior Development from [A-Z][a-z]{2} 3:30 to 4:30 PM\.$", text), text
    [note] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [family["parent"]["userId"]])
    assert note["body"] == f"{text} Tap to answer."


async def test_cash_switch_off_needs_another_way_and_no_cash_lesson(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Sam Okafor")
    phone = await on_the_phone(coach)
    denied = await api.patch("/v1/coach/pay-methods", headers=phone, json={"takesCash": False})
    assert denied.status_code == 400, denied.text[:200]
    assert denied.json()["error"]["details"]["reason"] == "last_method"
    assert (await api.patch("/v1/coach/pay-methods", headers=phone, json={"venmoHandle": "sam-hits"})).status_code == 200
    assert (await api.patch("/v1/coach/pay-methods", headers=phone, json={"takesCash": True})).status_code == 200
    offering = await world.lesson(coach, title="Hit", capacity=1, methods=["cash"], priceCents=5000)
    offering_id = offering["offering"]["id"]
    in_use = await api.patch("/v1/coach/pay-methods", headers=phone, json={"takesCash": False})
    assert in_use.status_code == 409, in_use.text[:200]
    assert in_use.json()["error"]["details"]["reason"] == "method_in_use"
    assert (await api.patch(f"/v1/coach/offerings/{offering_id}", headers=phone, json={"methods": ["venmo"]})).status_code == 200
    assert (await api.patch("/v1/coach/pay-methods", headers=phone, json={"takesCash": False})).status_code == 200
    with pytest.raises(Exception, match="cash"):
        await world.lesson(coach, title="Cash hit", capacity=1, methods=["cash"], priceCents=5000)
    assert (await api.patch("/v1/coach/pay-methods", headers=phone, json={"takesCash": True})).status_code == 200
    stuck = await api.patch("/v1/coach/pay-methods", headers=phone, json={"venmoHandle": None})
    assert stuck.status_code == 409, stuck.text[:200]
    assert stuck.json()["error"]["details"]["reason"] == "method_in_use"


async def test_card_signup_holds_the_kid_until_paid(api: httpx.AsyncClient) -> None:
    camp = await _camp(api, ["card"])
    family = await _family(api)
    phone = await on_the_phone(family["parent"])
    signed = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(phone),
        json={
            "optionId": camp["option_id"],
            "photoConsent": True,
            "method": "card",
            "entries": [{"playerId": family["kids"][0]["id"], "optionId": camp["option_id"]}],
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    registration_id = signed.json()["registration"]["id"]
    assert signed.json()["checkoutUrl"]
    detail = await api.get(f"/v1/registrations/{registration_id}", headers=phone)
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["registration"]["status"] == "held"
    await pay_checkout(api, signed.json()["checkoutUrl"])
    paid = await api.get(f"/v1/registrations/{registration_id}", headers=phone)
    assert paid.json()["registration"]["status"] == "confirmed"
