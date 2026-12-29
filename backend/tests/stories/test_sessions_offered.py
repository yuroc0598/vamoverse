import httpx

from app.core import db as _db
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import business_at


async def _offered(api: httpx.AsyncClient, coach: dict, scope: str) -> list[dict]:
    listed = await api.get("/v1/coach/offered-sessions", headers=coach, params={"scope": scope})
    assert listed.status_code == 200, listed.text[:300]
    return listed.json()["items"]


async def _card_coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    await people.pay_methods(api, coach)
    return teacher, coach


async def test_group_total_is_the_ledger_sum(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    made = await world.lesson(
        teacher, kind="group", title="Clinic", capacity=4, priceCents=6000, methods=["card", "venmo"], cardTiming="at_booking", startDate=world.in_days(4)
    )
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    leo = await world.player("Leo Park")
    carded = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    assert carded.status_code == 201, carded.text[:300]
    await people.pay_checkout(api, carded.json()["checkoutUrl"])
    venmo = await api.post("/v1/bookings", headers=await on_the_phone(leo), json={"sessionId": session, "method": "venmo"})
    assert venmo.status_code == 201, venmo.text[:300]
    await _db.db.query("UPDATE bookings SET price_cents = 4000, balance_due_cents = 4000 WHERE id = $1", [venmo.json()["booking"]["id"]])
    [row] = await _offered(api, coach, "upcoming")
    assert row["id"] == session and row["title"] == "Clinic"
    assert row["counterpart"] is None and row["bookingAmountCents"] is None
    assert row["totalCents"] == 10000


async def test_cancelled_and_refunded_money_leaves_the_total(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    made = await world.lesson(
        teacher, kind="group", title="Clinic", capacity=4, priceCents=6000, methods=["card"], cardTiming="at_booking", startDate=world.in_days(4)
    )
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    made_booking = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    await people.pay_checkout(api, made_booking.json()["checkoutUrl"])
    assert (await _offered(api, coach, "upcoming"))[0]["totalCents"] == 6000
    [pay] = await _db.db.query("SELECT id, payment_intent_id AS intent FROM payments WHERE booking_id = $1", [made_booking.json()["booking"]["id"]])
    await apply_processor_event(_db.db, "evt_refund_1", {"type": "payment.refunded", "paymentIntentId": pay["intent"], "refundedCents": 6000}, "dev")
    cancelled = await api.post(f"/v1/bookings/{made_booking.json()['booking']['id']}/cancel", headers=await on_the_phone(maya), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert (await _offered(api, coach, "upcoming"))[0]["totalCents"] == 0


async def test_each_series_date_carries_its_own_total(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=4,
        priceCents=6000,
        methods=["venmo"],
        startDate=world.next_weekday(1),
        repeatWeekdays=[1, 3],
        endDate=world.in_days(30),
    )
    ids = await people.session_ids(made["offering"]["id"])
    assert len(ids) > 2
    maya = await world.player("Maya Chen")
    await people.book(api, maya, ids[0], method="venmo")
    by_id = {r["id"]: r for r in await _offered(api, coach, "upcoming")}
    assert by_id[ids[0]]["totalCents"] == 6000
    assert by_id[ids[1]]["totalCents"] == 0
    assert by_id[ids[0]]["title"] == by_id[ids[1]]["title"]
    assert by_id[ids[0]]["startsAt"] != by_id[ids[1]]["startsAt"]


async def test_one_to_one_keeps_counterpart_and_groups_carry_no_names(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    solo = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(4))
    group = await world.lesson(
        teacher, kind="group", title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startDate=world.in_days(4), startTime="10:00"
    )
    maya = await world.player("Maya Chen")
    sid1 = await people.session_id(solo["offering"]["id"])
    sid2 = await people.session_id(group["offering"]["id"])
    await people.book(api, maya, sid1, method="venmo")
    await people.book(api, maya, sid2, method="venmo")
    by_id = {r["id"]: r for r in await _offered(api, coach, "upcoming")}
    assert by_id[sid1]["counterpart"] == "Maya Chen" and by_id[sid1]["bookingAmountCents"] == 9000 and by_id[sid1]["totalCents"] == 9000
    assert by_id[sid2]["counterpart"] is None and by_id[sid2]["bookingAmountCents"] is None and by_id[sid2]["totalCents"] == 6000
    for row in by_id.values():
        assert "Leo" not in str(row)


async def test_offered_scopes_to_the_provider(api: httpx.AsyncClient) -> None:
    _, coach = await _card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    await world.lesson(teacher, title="Clinic", capacity=4, startDate=world.in_days(4))
    hitter = await world.coach("Sam Okafor")
    await _db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true, safety_status = 'verified' WHERE id = $1", [hitter["providerId"]])
    await world.lesson(hitter, kind="hitting", title="Hit", capacity=1, startDate=world.in_days(4))
    mine = await _offered(api, coach, "upcoming")
    assert len(mine) > 0
    assert all(r["title"] == "Clinic" for r in mine)
    assert await _offered(api, await on_the_phone(hitter), "past") == []


async def test_business_clock_parity_for_offered_and_mine(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    teacher, coach = await people.coach("Alex Rivera")
    await people.pay_methods(api, coach)
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startDate="2026-12-04")
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    await people.book(api, maya, session, method="venmo")
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '2 days' - interval '1 hour', ends_at = now() - interval '2 days' WHERE id = $1", [session]
    )
    assert session in [r["id"] for r in await _offered(api, coach, "upcoming")]
    assert session not in [r["id"] for r in await _offered(api, coach, "past")]
    mine_up = await api.get("/v1/bookings", headers=await on_the_phone(maya), params={"scope": "upcoming"})
    mine_past = await api.get("/v1/bookings", headers=await on_the_phone(maya), params={"scope": "past"})
    assert session in [b["sessionId"] for b in mine_up.json()["items"]]
    assert session not in [b["sessionId"] for b in mine_past.json()["items"]]


async def test_cancelled_session_keeps_status_for_badging(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach("Alex Rivera")
    teacher = await people.teacher("Alex Rivera")
    made = await world.lesson(teacher, title="Clinic", capacity=4, startDate=world.in_days(4))
    session = await people.session_id(made["offering"]["id"])
    cancelled = await api.post(f"/v1/coach/sessions/{session}/cancel", headers=coach, json={"reason": "rain"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session])
    past = await _offered(api, coach, "past")
    assert len(past) == 1
    assert past[0]["id"] == session and past[0]["status"] == "cancelled"
    assert isinstance(past[0]["totalCents"], int) and past[0]["counterpart"] is None
    live = await world.lesson(teacher, title="Live", capacity=4, startDate=world.in_days(5))
    live_session = await people.session_id(live["offering"]["id"])
    up2 = await _offered(api, coach, "upcoming")
    assert next(r for r in up2 if r["id"] == live_session)["status"] == "scheduled"


async def test_unsettled_flags_and_free_settles(api: httpx.AsyncClient) -> None:
    teacher, coach = await _card_coach(api)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, audience="all", priceCents=6000, methods=["venmo"], startTime="18:00")
    priv = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", priceCents=6000, methods=["venmo"], startTime="10:00")
    maya = await world.player("Maya Chen")
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    gid = await people.session_id(group["offering"]["id"])
    pid = await people.session_id(priv["offering"]["id"])
    await people.book(api, maya, gid, method="venmo")
    await people.book(api, maya, pid, method="venmo")
    by_id = {r["id"]: r for r in await _offered(api, coach, "upcoming")}
    assert by_id[gid]["unsettled"] is True
    assert by_id[pid]["unsettled"] is True and by_id[pid]["counterpart"] == "Maya Chen"
    free = await world.lesson(teacher, kind="group", title="Freehit", capacity=4, audience="all", startTime="12:00")
    fid = await people.session_id(free["offering"]["id"])
    again = {r["id"]: r for r in await _offered(api, coach, "upcoming")}
    assert again[fid]["unsettled"] is False and again[fid]["totalCents"] == 0


async def test_past_camp_row_carries_totals_and_drafts_stay_out(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    made = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Boot Camp",
            "audience": "adults",
            "capacity": 8,
            "methods": ["venmo"],
            "schedule": {"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Full", "priceCents": 15000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})).status_code == 200
    draft = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Draft Camp",
            "audience": "adults",
            "capacity": 8,
            "methods": ["venmo"],
            "schedule": {"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Full", "priceCents": 15000}],
        },
    )
    draft_id = draft.json()["event"]["id"]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    maya_headers, maya_player = await people.camper(api, "Maya Chen")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=maya_headers,
        json={"entries": [{"playerId": maya_player, "optionId": detail["options"][0]["id"]}], "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '24 days', ends_at = ends_at - interval '24 days' WHERE event_id = $1", [event_id]
    )
    rows = await _offered(api, coach, "past")
    row = next(r for r in rows if r["eventId"] == event_id)
    assert row["kind"] == "camp" and row["status"] == "published" and row["totalCents"] == 15000
    assert row["unsettled"] is True and row["counterpart"] is None and row["bookingAmountCents"] is None and row["offeringId"] is None
    assert not any(r["eventId"] == draft_id for r in rows)


async def test_cancelled_camp_keeps_its_badge(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    made = await api.post(
        "/v1/host/events",
        headers=coach,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Boot Camp",
            "audience": "adults",
            "capacity": 8,
            "methods": ["venmo"],
            "schedule": {"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [{"label": "Full", "priceCents": 5000}],
        },
    )
    event_id = made.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=coach, json={})).status_code == 200
    assert (await api.post(f"/v1/host/events/{event_id}/cancel", headers=coach, json={"reasonKey": "weather"})).status_code == 200
    await _db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '24 days', ends_at = ends_at - interval '24 days' WHERE event_id = $1", [event_id]
    )
    rows = await _offered(api, coach, "past")
    assert next(r for r in rows if r["eventId"] == event_id)["status"] == "cancelled"
