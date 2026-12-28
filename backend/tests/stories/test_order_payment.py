import re
from datetime import date, timedelta

import httpx

from app.core import clock, db
from app.shared.format_money import format_money
from app.shared.time_display import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [provider])
    return coach_headers


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], price_cents: int = 15000) -> tuple[str, str]:
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _dave_family(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict[str, str]]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return parent, noah, leo, await on_the_phone(parent)


async def _pay(api: httpx.AsyncClient, reg_id: str) -> None:
    [row] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1", [reg_id])
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": row["id"]})


async def test_camp_order_paid_by_card(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    _parent, noah, leo, dave = await _dave_family(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    for reg in regs:
        await _pay(api, reg["id"])
    [order] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert order["order_id"]
    [same] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[1]["id"]])
    assert same["order_id"] == order["order_id"]
    shown = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["title"] == "Winter Junior Camp · Noah and Leo"
    [paid] = await db.db.query(
        "SELECT max(paid_at) AS at FROM payments WHERE registration_id = ANY($1) AND paid_at IS NOT NULL", [[regs[0]["id"], regs[1]["id"]]]
    )
    [zone] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    assert body["dateText"] == format_date_time(paid["at"], zone["timezone"], {"hour": None, "minute": None})
    assert body["amountCents"] == 30000
    assert body["method"] == "card"
    assert body["status"] == "paid"
    assert (body["fromName"], body["toName"]) == ("Dave Kim", "Alex Rivera")
    assert body["players"] == ["Noah Kim", "Leo Kim"]
    assert body["playersText"] == "Noah and Leo"
    [fee] = await db.db.query(
        "SELECT COALESCE(sum(processing_fee_cents), 0)::int AS f FROM payments "
        "WHERE registration_id = ANY($1) AND status IN ('succeeded','partially_refunded','refunded')",
        [[regs[0]["id"], regs[1]["id"]]],
    )
    assert fee["f"] > 0
    assert body["cardFeeCents"] == fee["f"]
    assert [(line["playersText"], line["amountCents"], line["lateFeeCents"], line["cancelled"], line["backText"]) for line in body["lines"]] == [
        ("Noah", 7500, 0, False, None),
        ("Noah", 7500, 0, False, None),
        ("Leo", 7500, 0, False, None),
        ("Leo", 7500, 0, False, None),
    ]
    assert all(line["place"] == "Central Park Courts" for line in body["lines"])
    assert body["lateFeeCents"] == 0
    assert body["leftToPayCents"] == 0
    assert body["orderStatus"] is None
    assert body["eventId"] == event_id
    assert body["eventKind"] == "camp"
    assert body["messageTarget"] == {"kind": "registration", "id": regs[0]["id"]}
    coach_shown = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=coach_headers)
    assert coach_shown.status_code == 200, coach_shown.text[:400]
    assert coach_shown.json()["title"] == body["title"]


async def _register_both(
    api: httpx.AsyncClient, event_id: str, option_id: str, noah: dict, leo: dict, dave: dict[str, str], method: str
) -> tuple[list[dict], str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    [order] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    assert order["order_id"]
    return regs, order["order_id"]


async def test_camp_order_reported_by_venmo(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "venmo")
    for reg in regs:
        sent = await api.post(f"/v1/registrations/{reg['id']}/mark-sent", headers=keyed(dave), json={"method": "venmo"})
        assert sent.is_success, sent.text[:300]
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["status"] == "sent"
    assert body["orderStatus"] == "sent"
    assert body["method"] == "venmo"
    assert body["amountCents"] == 30000
    assert body["leftToPayCents"] == 30000
    assert body["cardFeeCents"] is None
    assert [line["cancelled"] for line in body["lines"]] == [False, False, False, False]


async def test_order_payment_forbidden(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    stranger_parent = await world.player("Sam Lee")
    stranger = await on_the_phone(stranger_parent)
    denied = await api.get(f"/v1/orders/{order_id}/payment", headers=stranger)
    assert denied.status_code == 404, denied.text[:300]
    other_parent = await world.player("Priya Rao")
    other_kid = await world.junior(other_parent, "Ava Rao", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [other_kid["id"]])
    other = await on_the_phone(other_parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(other),
        json={"entries": [{"playerId": other_kid["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    other_denied = await api.get(f"/v1/orders/{order_id}/payment", headers=other)
    assert other_denied.status_code == 404, other_denied.text[:300]
    missing = await api.get("/v1/orders/ord_000000000000000000000000/payment", headers=dave)
    assert missing.status_code == 404, missing.text[:300]


async def test_camp_day_cancelled(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    quote = await api.post("/v1/registrations/days/cancel-preview", headers=dave, json={"dayId": days[0]["id"]})
    assert quote.is_success, quote.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(dave), json={"dayId": days[0]["id"], "version": quote.json()["version"], "reasonKey": "sick"}
    )
    assert done.is_success, done.text[:300]
    [back] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS b FROM payments WHERE registration_id = ANY($1)",
        [[reg["id"] for reg in regs]],
    )
    assert back["b"] > 0
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["amountCents"] == 30000
    assert [line["cancelled"] for line in body["lines"]] == [True, False, True, False]
    assert [line["amountCents"] for line in body["lines"]] == [7500, 7500, 7500, 7500]
    assert [line["lateFeeCents"] for line in body["lines"]] == [3750, 0, 3750, 0]
    assert body["lateFeeCents"] == 7500
    assert body["lines"][0]["backText"] == f"{format_money(back['b'] // 2)} back"
    assert body["lines"][2]["backText"] == body["lines"][0]["backText"]
    assert body["lines"][1]["backText"] is None
    assert body["status"] == "paid"
    assert body["orderStatus"] is None


async def test_a_bill_and_its_refunds_are_told_apart_and_the_receipt_stays(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    receipt = (await api.get(f"/v1/orders/{order_id}/payment", headers=dave)).json()
    assert [line["lateBilled"] for line in receipt["lines"]] == [False] * 4
    for kid in (noah, leo):
        body = {"dayId": days[0]["id"], "playerIds": [kid["id"]]}
        quote = await api.post("/v1/registrations/days/cancel-preview", headers=dave, json=body)
        done = await api.post("/v1/registrations/days/cancel", headers=keyed(dave), json={**body, "version": quote.json()["version"], "reasonKey": "sick"})
        assert done.is_success, done.text[:300]
    for viewer in (dave, coach_headers):
        ledger = await api.get("/v1/money/ledger", headers=viewer)
        assert ledger.status_code == 200, ledger.text[:300]
        rows = [row for month in ledger.json()["completed"] for row in month["rows"] if row["ref"] == order_id]
        assert len({row["id"] for row in rows}) == len(rows)
        [paid] = [row for row in rows if not row["refund"]]
        assert paid["childrenText"] == "Noah and Leo" and sorted(paid["covers"]) == sorted(reg["id"] for reg in regs)
        refunds = {row["childrenText"]: row["covers"] for row in rows if row["refund"]}
        assert refunds == {reg["playerName"].split()[0]: [reg["id"]] for reg in regs}
    after = (await api.get(f"/v1/orders/{order_id}/payment", headers=dave)).json()
    assert after["cardFeeCents"] == receipt["cardFeeCents"] and after["amountCents"] == receipt["amountCents"]
    assert [line["lateFeeCents"] for line in after["lines"]] == [3750, 0, 3750, 0]
    assert [(line["billed"], line["lateBilled"]) for line in after["lines"]] == [(True, False)] * 4


async def test_camp_child_off(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    leo_reg = regs[1] if regs[0]["playerName"] == "Noah Kim" else regs[0]
    leo = await db.db.query("SELECT player_id FROM event_registrations WHERE id = $1", [leo_reg["id"]])
    quote = await api.post("/v1/registrations/cancel-preview", headers=dave, json={"eventId": event_id, "playerIds": [leo[0]["player_id"]]})
    assert quote.is_success, quote.text[:300]
    done = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(dave),
        json={"eventId": event_id, "playerIds": [leo[0]["player_id"]], "version": quote.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert [line["cancelled"] for line in body["lines"]] == [False, False, True, True]
    assert body["lines"][2]["backText"] is not None
    assert body["lines"][0]["backText"] is None
    assert body["amountCents"] == 30000


async def test_host_remove_day_shows_recorded_refund_once(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    seen = await api.get(f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel-preview", headers=coach_headers)
    assert seen.is_success, seen.text[:300]
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{days[0]['id']}/cancel",
        headers=keyed(coach_headers),
        json={"version": seen.json()["question"]["version"], "reasonKey": "weather"},
    )
    assert done.is_success, done.text[:300]
    [back] = await db.db.query(
        "SELECT COALESCE(sum(r.amount_cents + r.processing_fee_cents), 0)::int AS b FROM payment_refunds r JOIN payments p ON p.id = r.payment_id "
        "WHERE p.registration_id = $1 AND r.day_id = $2",
        [regs[0]["id"], days[0]["id"]],
    )
    assert back["b"] > 0
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert [line["cancelled"] for line in body["lines"]] == [True, False, True, False]
    assert body["lines"][0]["backText"] == f"{format_money(back['b'])} back"


async def _long_camp(api: httpx.AsyncClient, coach_headers: dict[str, str], days_count: int = 4, price_cents: int = 20000) -> tuple[str, str]:
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=5 + days_count - 1)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "16:00", "endTime": "17:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def test_weekly_camp_with_cancelled_date(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _long_camp(api, coach_headers)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 4
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    quote = await api.post("/v1/registrations/days/cancel-preview", headers=dave, json={"dayId": days[1]["id"], "playerIds": [noah["id"]]})
    assert quote.is_success, quote.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(dave),
        json={"dayId": days[1]["id"], "playerIds": [noah["id"]], "version": quote.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["title"] == "Winter Junior Camp · Noah and Leo"
    assert body["amountCents"] == 40000
    assert [line["cancelled"] for line in body["lines"]] == [False, True, False, False, False, False, False, False]
    assert [line["amountCents"] for line in body["lines"]] == [5000] * 8
    [back] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS b FROM payments WHERE registration_id = ANY($1)",
        [[reg["id"] for reg in regs]],
    )
    assert back["b"] > 0
    assert body["lines"][1]["backText"] == f"{format_money(back['b'])} back"
    assert body["lines"][0]["backText"] is None
    assert body["lines"][4]["backText"] is None


async def _group_session(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> str:
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    start = date.today() + timedelta(days=2)
    payload = {
        "kind": "group",
        "title": "Saturday Clinic",
        "audience": "all",
        "capacity": 8,
        "priceCents": 5000,
        "methods": ["card", "cash", "venmo"],
        "courtId": court.json()["id"],
        "startDate": start.isoformat(),
        "startTime": "16:00",
        "durationMinutes": 60,
        "allowOverlap": True,
        "holidays": "keep",
    }
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json=payload,
    )
    assert offered.is_success, offered.text[:300]
    [session] = await db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1", [offered.json()["offering"]["id"]]
    )
    return session["id"]


async def _pay_booking(api: httpx.AsyncClient, booking_id: str) -> None:
    [row] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1", [booking_id])
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": row["id"]})


async def test_lesson_order_with_cancelled_spot(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    session_id = await _group_session(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    booked = await api.post("/v1/bookings", headers=keyed(dave), json={"sessionId": session_id, "playerIds": [noah["id"], leo["id"]], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    bookings = booked.json()["bookings"]
    assert len(bookings) == 2
    for booking in bookings:
        await _pay_booking(api, booking["id"])
    [order] = await db.db.query("SELECT order_id FROM bookings WHERE id = $1", [bookings[0]["id"]])
    assert order["order_id"]
    cancelled = await api.post(f"/v1/bookings/{bookings[0]['id']}/cancel", headers=keyed(dave), json={})
    assert cancelled.is_success, cancelled.text[:300]
    shown = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["amountCents"] == 10000
    assert body["method"] == "card"
    assert body["eventId"] is None
    assert body["eventKind"] == "clinic"
    assert [line["cancelled"] for line in body["lines"]] == [True, False]
    assert [line["amountCents"] for line in body["lines"]] == [5000, 5000]
    [back] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS b FROM payments WHERE booking_id = $1",
        [bookings[0]["id"]],
    )
    assert back["b"] > 0
    assert body["lines"][0]["backText"] == f"{format_money(back['b'])} back"
    assert body["lines"][1]["backText"] is None
    assert body["messageTarget"] == {"kind": "booking", "id": bookings[0]["id"]}
    assert body["status"] == "paid"


async def _weekly_twice_daily(api: httpx.AsyncClient, coach_headers: dict[str, str], methods: list[str]) -> list[dict]:
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    start = date.today() + timedelta(days=6)
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "private",
            "title": "Wednesday Class",
            "audience": "all",
            "capacity": 1,
            "priceCents": 4000,
            "methods": methods,
            "courtId": court.json()["id"],
            "startDate": start.isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [start.weekday()],
            "slotsPerDay": 2,
            "endDate": (start + timedelta(days=14)).isoformat(),
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    return await db.db.query(
        "SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at",
        [offered.json()["offering"]["id"]],
    )


async def test_weekly_venmo_order_four_lines(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    dates = await _weekly_twice_daily(api, coach_headers, ["venmo"])
    assert len(dates) == 4
    assert dates[0]["starts_at"].date() == dates[1]["starts_at"].date()
    _parent, noah, _leo, dave = await _dave_family(api)
    quote = await api.post(
        "/v1/quotes",
        headers=dave,
        json={"sessionId": dates[0]["id"], "playerIds": [noah["id"]], "method": "venmo", "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()}},
    )
    assert quote.is_success, quote.text[:300]
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(dave),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [noah["id"]],
            "method": "venmo",
            "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()},
            "repeatVersion": quote.json()["repeatVersion"],
            "sent": True,
            "seenTotalCents": 16000,
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    placed = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1) ORDER BY s.starts_at, b.created_at, b.id",
        [[b["id"] for b in booked.json()["bookings"]]],
    )
    bookings = [{"id": row["id"]} for row in placed]
    assert len(bookings) == 4
    [order] = await db.db.query("SELECT order_id FROM bookings WHERE id = $1", [bookings[0]["id"]])
    assert order["order_id"]
    shown = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["amountCents"] == 16000
    assert body["method"] == "venmo"
    assert body["status"] == "sent"
    assert body["leftToPayCents"] == 16000
    assert body["cardFeeCents"] is None
    assert [line["playersText"] for line in body["lines"]] == ["Noah"] * 4
    assert [line["amountCents"] for line in body["lines"]] == [4000] * 4
    assert body["lines"][0]["whenText"] != body["lines"][1]["whenText"]
    paid = await api.post(f"/v1/orders/{order['order_id']}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    cancelled = await api.post(f"/v1/bookings/{bookings[2]['id']}/cancel", headers=keyed(dave), json={})
    assert cancelled.is_success, cancelled.text[:300]
    again = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=dave)
    assert again.status_code == 200, again.text[:400]
    body = again.json()
    assert [line["cancelled"] for line in body["lines"]] == [False, False, True, False]
    [back] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS b FROM payments WHERE booking_id = $1",
        [bookings[2]["id"]],
    )
    [owed] = await db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS b FROM refunds_due WHERE booking_id = $1", [bookings[2]["id"]])
    assert back["b"] + owed["b"] > 0
    assert body["lines"][2]["backText"] == f"{format_money(back['b'] + owed['b'])} back"
    assert body["amountCents"] == 16000


async def test_weekly_zelle_order(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    [provider] = await db.db.query("SELECT id FROM providers WHERE venmo_handle = 'alex-rivera' ORDER BY created_at DESC LIMIT 1", [])
    await db.db.query("UPDATE providers SET zelle_contact = 'alex@example.com' WHERE id = $1", [provider["id"]])
    dates = await _weekly_twice_daily(api, coach_headers, ["zelle"])
    assert len(dates) == 4
    _parent, noah, _leo, dave = await _dave_family(api)
    quote = await api.post(
        "/v1/quotes",
        headers=dave,
        json={"sessionId": dates[0]["id"], "playerIds": [noah["id"]], "method": "zelle", "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()}},
    )
    assert quote.is_success, quote.text[:300]
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(dave),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [noah["id"]],
            "method": "zelle",
            "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()},
            "repeatVersion": quote.json()["repeatVersion"],
            "sent": True,
            "seenTotalCents": 16000,
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    assert len(booked.json()["bookings"]) == 4
    [order] = await db.db.query("SELECT order_id FROM bookings WHERE id = $1", [booked.json()["bookings"][0]["id"]])
    assert order["order_id"]
    shown = await api.get(f"/v1/orders/{order['order_id']}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    assert shown.json()["method"] == "zelle"
    assert len(shown.json()["lines"]) == 4


async def test_weekly_card_makes_no_order(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    dates = await _weekly_twice_daily(api, coach_headers, ["card"])
    assert len(dates) == 4
    _parent, noah, _leo, dave = await _dave_family(api)
    quote = await api.post(
        "/v1/quotes",
        headers=dave,
        json={"sessionId": dates[0]["id"], "playerIds": [noah["id"]], "method": "card", "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()}},
    )
    assert quote.is_success, quote.text[:300]
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(dave),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [noah["id"]],
            "method": "card",
            "repeat": {"untilDate": dates[3]["starts_at"].date().isoformat()},
            "repeatVersion": quote.json()["repeatVersion"],
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    assert len(booked.json()["bookings"]) == 4
    [order] = await db.db.query("SELECT order_id FROM bookings WHERE id = $1", [booked.json()["bookings"][0]["id"]])
    assert order["order_id"] is None


async def _pay_order_by_card(api: httpx.AsyncClient, dave: dict[str, str], order_id: str) -> None:
    checkout = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers=keyed(dave))
    assert checkout.status_code == 200, checkout.text[:300]
    [lead] = await db.db.query("SELECT id FROM payments WHERE order_id = $1 AND status = 'pending' AND checkout_session_id IS NOT NULL", [order_id])
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": lead["id"]})
    assert done.is_success, done.text[:300]


async def _host_cancel_day(api: httpx.AsyncClient, coach_headers: dict[str, str], event_id: str, day_id: str) -> None:
    seen = await api.get(f"/v1/host/events/{event_id}/days/{day_id}/cancel-preview", headers=coach_headers)
    assert seen.is_success, seen.text[:300]
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/cancel",
        headers=keyed(coach_headers),
        json={"version": seen.json()["question"]["version"], "reasonKey": "weather"},
    )
    assert done.is_success, done.text[:300]


async def test_coach_cancelled_days_keep_full_line_amounts(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _long_camp(api, coach_headers, days_count=3, price_cents=22500)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 3
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    await _host_cancel_day(api, coach_headers, event_id, days[1]["id"])
    await _host_cancel_day(api, coach_headers, event_id, days[2]["id"])
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["amountCents"] == 45000
    assert [line["amountCents"] for line in body["lines"]] == [7500] * 6
    assert [line["cancelled"] for line in body["lines"]] == [False, True, True, False, True, True]
    assert all(line["backText"] is not None for i, line in enumerate(body["lines"]) if i % 3)
    assert body["status"] == "paid"


async def test_fee_share_sent_back_stays_on_the_receipt_and_is_named_on_its_refund(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _long_camp(api, coach_headers, days_count=3, price_cents=22500)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "card")
    for reg in regs:
        await _pay(api, reg["id"])
    receipt = (await api.get(f"/v1/orders/{order_id}/payment", headers=dave)).json()
    ids = [reg["id"] for reg in regs]
    [paid] = await db.db.query("SELECT sum(processing_fee_cents)::int AS fee FROM payments WHERE registration_id = ANY($1)", [ids])
    assert (receipt["amountCents"], receipt["cardFeeCents"]) == (45000, paid["fee"])
    await _host_cancel_day(api, coach_headers, event_id, days[1]["id"])
    backs = await db.db.query(
        "SELECT registration_id AS id, sum(refund_requested_cents)::int AS base, sum(fee_refund_requested_cents)::int AS fee"
        " FROM payments WHERE registration_id = ANY($1) GROUP BY registration_id",
        [ids],
    )
    assert len(backs) == 2 and all(back["base"] == 7500 and 0 < back["fee"] < paid["fee"] for back in backs)
    for viewer in (dave, coach_headers):
        after = (await api.get(f"/v1/orders/{order_id}/payment", headers=viewer)).json()
        assert (after["amountCents"], after["cardFeeCents"], after["status"]) == (45000, paid["fee"], "paid")
        rows = [row for month in (await api.get("/v1/money/ledger", headers=viewer)).json()["completed"] for row in month["rows"]]
        mine = [row for row in rows if set(row["covers"] or []) & set(ids)]
        [bill] = [row for row in mine if not row["refund"]]
        assert abs(bill["amountCents"]) == 45000 + (paid["fee"] if viewer is dave else 0)
        refunds = [row for row in mine if row["refund"]]
        assert len({row["id"] for row in refunds}) == len(refunds) and bill["id"] not in {row["id"] for row in refunds}
        shown = sum(abs(row["amountCents"]) for row in refunds)
        assert shown == sum(back["base"] + (back["fee"] if viewer is dave else 0) for back in backs)
        assert {name for row in refunds for name in row["childrenText"].split(" and ")} == {"Noah", "Leo"}


async def test_method_follows_actual_card_payment(api: httpx.AsyncClient) -> None:
    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "venmo")
    assert len(regs) == 2
    await _pay_order_by_card(api, dave, order_id)
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    body = shown.json()
    assert body["method"] == "card"
    assert body["cardFeeCents"] is not None and body["cardFeeCents"] > 0
    assert body["status"] == "paid"


async def test_date_text_paid_on_and_pay_by(api: httpx.AsyncClient) -> None:
    from app.domains.payments.repo.to_pay import TO_PAY_CAMPS_SQL

    coach_headers = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers)
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    _parent, noah, leo, dave = await _dave_family(api)
    regs, order_id = await _register_both(api, event_id, option_id, noah, leo, dave, "venmo")
    [parent] = await db.db.query("SELECT booked_by_user_id FROM event_registrations WHERE id = $1", [regs[0]["id"]])
    money = await db.db.query(TO_PAY_CAMPS_SQL, [parent["booked_by_user_id"]])
    mine = [row for row in money if row["id"] in (regs[0]["id"], regs[1]["id"])]
    assert len(mine) == 2
    [zone] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert shown.status_code == 200, shown.text[:400]
    assert shown.json()["status"] == "due"
    assert mine[0]["dueAt"] < clock.now()
    assert shown.json()["dateText"] == format_date_time(clock.now(), zone["timezone"], {"hour": None, "minute": None})
    await _pay_order_by_card(api, dave, order_id)
    paid_shown = await api.get(f"/v1/orders/{order_id}/payment", headers=dave)
    assert paid_shown.status_code == 200, paid_shown.text[:400]
    [paid] = await db.db.query(
        "SELECT max(paid_at) AS at FROM payments WHERE registration_id = ANY($1) AND paid_at IS NOT NULL", [[regs[0]["id"], regs[1]["id"]]]
    )
    assert paid_shown.json()["dateText"] == format_date_time(paid["at"], zone["timezone"], {"hour": None, "minute": None})
