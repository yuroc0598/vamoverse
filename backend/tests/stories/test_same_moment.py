import asyncio
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone

ROUNDS = 20


def _once(headers: dict[str, str], key: str | None = None) -> dict[str, str]:
    return {**headers, "Idempotency-Key": key or uuid4().hex}


async def _class(teacher: dict, capacity: int, methods: list[str], price_cents: int = 0, audience: str = "adults", slot: int = 0) -> str:
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=capacity,
        priceCents=price_cents,
        methods=methods,
        audience=audience,
        startDate=world.in_days(2 + slot // 8),
        startTime=f"{10 + (slot % 8):02}:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return row["id"]


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _money_sane(session_id: str) -> None:
    [seats] = await db.db.query(
        "SELECT (SELECT count(*) FROM bookings WHERE session_id = $1 AND status IN ('held','invited','confirmed','offered','attended','no_show')) AS n,"
        " (SELECT capacity FROM sessions WHERE id = $1) AS cap",
        [session_id],
    )
    assert seats["n"] <= seats["cap"], seats
    dupes = await db.db.query(
        "SELECT booking_id FROM payments WHERE purpose = 'booking' AND status = 'succeeded' AND booking_id IN"
        " (SELECT id FROM bookings WHERE session_id = $1) GROUP BY booking_id HAVING count(*) > 1",
        [session_id],
    )
    assert dupes == []
    unpaid = await db.db.query(
        "SELECT p.id FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.session_id = $1 AND p.purpose = 'booking'"
        " AND p.status = 'succeeded' AND b.status IN ('cancelled','late_cancelled') AND p.refunded_cents < p.amount_cents",
        [session_id],
    )
    assert unpaid == [], "cancelled and charged without a refund"
    orphan = await db.db.query(
        "SELECT id FROM payments WHERE purpose = 'booking' AND booking_id IS NULL AND status NOT IN ('refunded','canceled','failed')",
        [],
    )
    assert orphan == []
    stranded = await db.db.query(
        "SELECT b.id FROM bookings b WHERE b.session_id = $1 AND b.status IN ('cancelled','late_cancelled') AND b.sent_at IS NOT NULL"
        " AND NOT EXISTS (SELECT 1 FROM claim_checks c WHERE c.booking_id = b.id)"
        " AND NOT EXISTS (SELECT 1 FROM refunds_due r WHERE r.booking_id = b.id)",
        [session_id],
    )
    assert stranded == [], "sent money stranded by cancel"
    told_twice = await db.db.query("SELECT user_id, kind, link FROM notifications GROUP BY user_id, kind, link HAVING count(*) > 1", [])
    assert told_twice == []


async def _book(api: httpx.AsyncClient, headers: dict[str, str], session_id: str, player_id: str, method: str) -> dict:
    made = await api.post("/v1/bookings", headers=_once(headers), json={"sessionId": session_id, "playerIds": [player_id], "method": method})
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def test_last_spot_goes_to_exactly_one_family(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id = await _class(teacher, 1, ["cash"], 500, "adults", round)
        first = await world.player("First Player")
        second = await world.player("Second Player")
        one, two = await asyncio.gather(
            api.post(
                "/v1/bookings",
                headers=_once(await on_the_phone(first)),
                json={"sessionId": session_id, "playerIds": [await _player_id(first["userId"])], "method": "cash"},
            ),
            api.post(
                "/v1/bookings",
                headers=_once(await on_the_phone(second)),
                json={"sessionId": session_id, "playerIds": [await _player_id(second["userId"])], "method": "cash"},
            ),
        )
        assert one.status_code == 201 and two.status_code == 201, (one.text[:200], two.text[:200])
        assert sorted([one.json()["booking"]["status"], two.json()["booking"]["status"]]) == ["confirmed", "waitlisted"]
        await _money_sane(session_id)


async def test_same_booking_sent_twice_books_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id = await _class(teacher, 1, ["cash"], 500, "adults", round)
        racer = await world.player("Racy Rory")
        headers = await on_the_phone(racer)
        body = {"sessionId": session_id, "playerIds": [await _player_id(racer["userId"])], "method": "cash"}
        key = uuid4().hex
        one, two = await asyncio.gather(
            api.post("/v1/bookings", headers=_once(headers, key), json=body),
            api.post("/v1/bookings", headers=_once(headers, key), json=body),
        )
        assert {one.status_code, two.status_code} <= {201, 409}, (one.text[:200], two.text[:200])
        if one.status_code == two.status_code == 201:
            assert one.json() == two.json()
            assert ("idempotency-replayed" in one.headers) != ("idempotency-replayed" in two.headers)
        else:
            loser = one if one.status_code == 409 else two
            assert loser.json()["error"]["details"]["reason"] == "still_running", loser.text[:200]
        [row] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1", [session_id])
        assert row["n"] == 1
        await _money_sane(session_id)


async def _offered(api: httpx.AsyncClient, teacher: dict, round: int, methods: list[str] | None = None) -> tuple[str, dict[str, str], str]:
    methods = methods or ["cash"]
    if "card" in methods:
        await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 1, methods, 500, "adults", round)
    first = await world.player("First Player")
    second = await world.player("Second Player")
    mine = await on_the_phone(first)
    other = await on_the_phone(second)
    made = await _book(api, mine, session_id, await _player_id(first["userId"]), methods[0])
    waiting = await _book(api, other, session_id, await _player_id(second["userId"]), methods[0])
    assert waiting["booking"]["status"] == "waitlisted"
    booking_id = made["booking"]["id"]
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    body: dict[str, str] = {"reasonKey": "sick"}
    if seen.get("cancelQuote"):
        body["version"] = seen["cancelQuote"]["version"]
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(mine), json=body)
    assert gone.status_code == 200, gone.text[:300]
    [offer] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [waiting["booking"]["id"]])
    assert offer["status"] == "offered", offer
    return session_id, other, waiting["booking"]["id"]


async def _wait_version(api: httpx.AsyncClient, headers: dict[str, str], booking_id: str) -> str:
    place = await api.get(f"/v1/bookings/{booking_id}/wait-place", headers=headers)
    assert place.status_code == 200, place.text[:200]
    return place.json()["version"]


async def test_expired_offer_takes_charge_nothing(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id, other, booking_id = await _offered(api, teacher, round)
        version = await _wait_version(api, other, booking_id)
        await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 second' WHERE id = $1", [booking_id])
        one, two = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "cash"}),
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "cash"}),
        )
        assert {one.status_code, two.status_code} == {409}, (one.text[:200], two.text[:200])
        [offer] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert offer["status"] == "expired", offer
        rows = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
        assert rows == []
        await _money_sane(session_id)


async def test_take_while_the_offer_expires_mid_flight(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service import requests as booking_requests

    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id, other, booking_id = await _offered(api, teacher, round)
        await db.db.query("UPDATE bookings SET offer_expires_at = now() + interval '800 milliseconds' WHERE id = $1", [booking_id])
        version = await _wait_version(api, other, booking_id)
        [family] = await db.db.query("SELECT booked_by_user_id AS u FROM bookings WHERE id = $1", [booking_id])
        in_tx = asyncio.Event()
        release = asyncio.Event()
        real = booking_requests.set_choice

        async def hooked(t: db.Db, booking_id: str, choice: object, _in: asyncio.Event = in_tx, _rel: asyncio.Event = release, _real: object = real) -> None:
            _in.set()
            await asyncio.wait_for(_rel.wait(), 30)
            await _real(t, booking_id, choice)  # type: ignore[operator]

        booking_requests.set_choice = hooked  # type: ignore[assignment]
        try:
            take_task = asyncio.create_task(
                api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "cash"})
            )
            await asyncio.wait_for(in_tx.wait(), 10)
            await asyncio.sleep(1.0)
            sweep_task = asyncio.create_task(expire_holds(db.db))
            await asyncio.sleep(0.3)
            release.set()
            take = await take_task
            await sweep_task
        finally:
            booking_requests.set_choice = real
        assert take.status_code == 200, take.text[:200]
        [offer] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert offer["status"] == "confirmed", offer
        rows = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
        assert rows == []
        notices = await db.db.query("SELECT id FROM notifications WHERE user_id = $1 AND kind = 'booking.expired'", [family["u"]])
        assert notices == [], "sweeper expired an offer mid-take"
        await _money_sane(session_id)


async def test_take_while_the_coach_removes(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service import cancelling as cancelling_svc

    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        session_id, other, booking_id = await _offered(api, teacher, round, ["card"])
        version = await _wait_version(api, other, booking_id)
        in_close = asyncio.Event()
        release = asyncio.Event()
        real = cancelling_svc.close_booking

        async def hooked(
            t: db.Db,
            bid: str,
            status: object,
            payment_status: object,
            by: object,
            _in: asyncio.Event = in_close,
            _rel: asyncio.Event = release,
            _real: object = real,
        ) -> None:
            _in.set()
            await asyncio.wait_for(_rel.wait(), 30)
            await _real(t, bid, status, payment_status, by)  # type: ignore[operator]

        cancelling_svc.close_booking = hooked  # type: ignore[assignment]
        try:
            take_task = asyncio.create_task(
                api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "card"})
            )
            remove_task = asyncio.create_task(api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(coach), json={"reasonKey": "sick"}))
            await asyncio.wait_for(in_close.wait(), 10)
            await asyncio.sleep(0.3)
            release.set()
            take, remove = await asyncio.gather(take_task, remove_task)
        finally:
            cancelling_svc.close_booking = real
        assert take.status_code in (200, 409), take.text[:200]
        assert remove.status_code == 200, remove.text[:200]
        [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert booking["status"] in ("cancelled", "late_cancelled"), booking
        payments = await db.db.query("SELECT id, status FROM payments WHERE booking_id = $1", [booking_id])
        if take.status_code == 200:
            assert len(payments) == 1, "take charged exactly once"
            assert payments[0]["status"] == "canceled", payments
        else:
            assert payments == [], "lost take left a charge behind"
        for p in payments:
            if p["status"] not in ("canceled", "refunded", "failed"):
                await api.post("/api/dev/simulate", json={"action": "checkout", "id": p["id"]})
        [left] = await db.db.query("SELECT count(*) AS n FROM payments WHERE booking_id = $1 AND status = 'succeeded'", [booking_id])
        assert left["n"] == 0, "cancelled and charged"
        await _money_sane(session_id)


async def test_take_on_two_phones_confirms_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id, other, booking_id = await _offered(api, teacher, round)
        version = await _wait_version(api, other, booking_id)
        one, two = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "cash"}),
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other), json={"version": version, "method": "cash"}),
        )
        assert sorted([one.status_code, two.status_code]) == [200, 409], (one.text[:200], two.text[:200])
        [offer] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert offer["status"] == "confirmed", offer
        await _money_sane(session_id)


async def test_take_sent_twice_with_one_key_acts_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id, other, booking_id = await _offered(api, teacher, round)
        version = await _wait_version(api, other, booking_id)
        key = uuid4().hex
        one, two = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other, key), json={"version": version, "method": "cash"}),
            api.post(f"/v1/bookings/{booking_id}/take-offer", headers=_once(other, key), json={"version": version, "method": "cash"}),
        )
        assert {one.status_code, two.status_code} <= {200, 409}, (one.text[:200], two.text[:200])
        if one.status_code == two.status_code == 200:
            assert one.json() == two.json()
            assert ("idempotency-replayed" in one.headers) != ("idempotency-replayed" in two.headers)
        else:
            loser = one if one.status_code == 409 else two
            assert loser.json()["error"]["details"]["reason"] == "still_running", loser.text[:200]
        [offer] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert offer["status"] == "confirmed", offer
        rows = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
        assert rows == []
        await _money_sane(session_id)


async def _card_class(api: httpx.AsyncClient, teacher: dict, round: int) -> tuple[str, dict[str, str]]:
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [teacher["providerId"]])
    session_id = await _class(teacher, 2, ["card"], 5500, "adults", round)
    return session_id, await on_the_phone(teacher)


async def test_cancel_while_the_card_payment_ends(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id, _ = await _card_class(api, teacher, round)
        payer = await world.player("Pat Payer")
        mine = await on_the_phone(payer)
        made = await _book(api, mine, session_id, await _player_id(payer["userId"]), "card")
        booking_id = made["booking"]["id"]
        checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=_once(mine), json={})
        assert checkout.status_code == 200, checkout.text[:300]
        payment = checkout.json()["checkoutUrl"].split("id=")[1].split("&")[0]
        cancel, charge = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(mine), json={"reasonKey": "sick"}),
            api.post("/api/dev/simulate", json={"action": "checkout", "id": payment}),
        )
        assert {cancel.status_code, charge.status_code} <= {200, 201, 409}, (cancel.text[:200], charge.text[:200])
        [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        [payment_row] = await db.db.query("SELECT status, amount_cents, refunded_cents FROM payments WHERE id = $1", [payment])
        if booking["status"] in ("cancelled", "late_cancelled"):
            assert payment_row["status"] in ("canceled", "refunded") or payment_row["refunded_cents"] == payment_row["amount_cents"], payment_row
        else:
            assert payment_row["status"] == "succeeded", payment_row
        await _money_sane(session_id)


async def test_cancel_sent_twice_with_one_key_acts_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    for round in range(ROUNDS):
        session_id = await _class(teacher, 2, ["cash"], 500, "adults", round)
        payer = await world.player("Pat Payer")
        mine = await on_the_phone(payer)
        made = await _book(api, mine, session_id, await _player_id(payer["userId"]), "cash")
        booking_id = made["booking"]["id"]
        seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
        body = {"version": seen["cancelQuote"]["version"], "reasonKey": "sick"}
        key = uuid4().hex
        one, two = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(mine, key), json=body),
            api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(mine, key), json=body),
        )
        assert {one.status_code, two.status_code} <= {200, 409}, (one.text[:200], two.text[:200])
        if one.status_code == two.status_code == 200:
            assert one.json() == two.json()
            assert ("idempotency-replayed" in one.headers) != ("idempotency-replayed" in two.headers)
        else:
            loser = one if one.status_code == 409 else two
            assert loser.json()["error"]["details"]["reason"] == "still_running", loser.text[:200]
        [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        assert booking["status"] in ("cancelled", "late_cancelled"), booking
        await _money_sane(session_id)


async def _venmo_class(api: httpx.AsyncClient, teacher: dict, round: int) -> str:
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return await _class(teacher, 2, ["cash", "venmo"], 5500, "adults", round)


async def test_remove_while_the_family_reports_payment(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        session_id = await _venmo_class(api, teacher, round)
        payer = await world.player("Pat Payer")
        mine = await on_the_phone(payer)
        made = await _book(api, mine, session_id, await _player_id(payer["userId"]), "venmo")
        booking_id = made["booking"]["id"]
        remove, report = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(coach), json={"reasonKey": "sick"}),
            api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_once(mine), json={"method": "venmo"}),
        )
        assert {remove.status_code, report.status_code} <= {200, 409}, (remove.text[:200], report.text[:200])
        assert remove.status_code == 200, remove.text[:200]
        [booking] = await db.db.query("SELECT status, sent_at AS sent, sent_cents AS cents FROM bookings WHERE id = $1", [booking_id])
        assert booking["status"] in ("cancelled", "late_cancelled"), booking
        checks = await db.db.query("SELECT back_cents AS back, claim_cents AS claim FROM claim_checks WHERE booking_id = $1", [booking_id])
        dues = await db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1", [booking_id])
        if report.status_code == 200:
            assert booking["sent"] is not None, "a report that came first waits for the coach's answer"
            assert len(checks) == 1 and dues == [], (checks, dues)
            assert checks[0]["back"] == checks[0]["claim"], "coach sends the full sent amount back"
        else:
            assert booking["sent"] is None, booking
            assert report.json()["error"]["details"]["reason"] == "nothing_owed", report.text[:200]
            assert checks == [] and dues == [], (checks, dues)
        await _money_sane(session_id)


async def test_remove_while_the_card_payment_ends(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        session_id, _ = await _card_class(api, teacher, round)
        payer = await world.player("Pat Payer")
        mine = await on_the_phone(payer)
        made = await _book(api, mine, session_id, await _player_id(payer["userId"]), "card")
        booking_id = made["booking"]["id"]
        checkout = await api.post(f"/v1/bookings/{booking_id}/checkout", headers=_once(mine), json={})
        assert checkout.status_code == 200, checkout.text[:300]
        payment = checkout.json()["checkoutUrl"].split("id=")[1].split("&")[0]
        remove, charge = await asyncio.gather(
            api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(coach), json={"reasonKey": "sick"}),
            api.post("/api/dev/simulate", json={"action": "checkout", "id": payment}),
        )
        assert {remove.status_code, charge.status_code} <= {200, 201, 409}, (remove.text[:200], charge.text[:200])
        [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        [payment_row] = await db.db.query("SELECT status, amount_cents, refunded_cents FROM payments WHERE id = $1", [payment])
        if booking["status"] in ("cancelled", "late_cancelled"):
            assert payment_row["status"] in ("canceled", "refunded") or payment_row["refunded_cents"] == payment_row["amount_cents"], payment_row
        else:
            assert payment_row["status"] == "succeeded", payment_row
        await _money_sane(session_id)


async def _move_setup(api: httpx.AsyncClient, teacher: dict, coach: dict[str, str], round: int) -> tuple[str, dict[str, str], str, str, str]:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=4,
        priceCents=500,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(2 + round),
        startTime="10:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = row["id"]
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    mine = await on_the_phone(parent)
    made = await _book(api, mine, session_id, junior["id"], "cash")
    booking_id = made["booking"]["id"]
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": session_id, "startTime": "11:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_once(coach),
        json={"wish": {"sessionId": session_id, "startTime": "11:00"}, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert asked.status_code == 201, asked.text[:400]
    return session_id, mine, booking_id, junior["id"], asked.json()["card"]["changeId"]


async def test_move_accepted_while_the_family_cancels(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        session_id, mine, booking_id, kid, change_id = await _move_setup(api, teacher, coach, round)
        seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
        detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
        answer, cancel = await asyncio.gather(
            api.post(
                f"/v1/move-requests/{change_id}/answers",
                headers=_once(mine),
                json={"version": seen["version"], "answers": [{"playerId": kid, "choice": "yes"}]},
            ),
            api.post(
                f"/v1/bookings/{booking_id}/cancel",
                headers=_once(mine),
                json={"version": detail["cancelQuote"]["version"], "reasonKey": "sick"},
            ),
        )
        assert {answer.status_code, cancel.status_code} <= {200, 409}, (answer.text[:300], cancel.text[:300])
        [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
        if cancel.status_code == 200:
            assert booking["status"] in ("cancelled", "late_cancelled"), booking
        else:
            assert cancel.json()["error"]["details"]["reason"] == "version_changed", cancel.text[:300]
            assert (answer.status_code, booking["status"]) == (200, "confirmed"), (answer.text[:200], booking)
        [change] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [change_id])
        dates = await db.db.query("SELECT state FROM move_dates WHERE change_id = $1", [change_id])
        answers = await db.db.query("SELECT player_id AS pid, answer FROM move_answers WHERE change_id = $1", [change_id])
        [session] = await db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [session_id])
        assert change["state"] != "open", change
        assert all(d["state"] != "open" for d in dates), dates
        kid_yes = any(a["pid"] == kid and a["answer"] == "yes" for a in answers)
        assert (answer.status_code == 200) == kid_yes, (answer.text[:200], answers)
        moved = len(answer.json().get("movedDates", [])) if answer.status_code == 200 else 0
        assert moved <= 1, "move applied twice"
        [old] = await db.db.query("SELECT old_starts_at AS at FROM move_dates WHERE change_id = $1 LIMIT 1", [change_id])
        shifted = session["at"] != old["at"]
        assert shifted == (moved == 1), "session and answer disagree"
        if shifted:
            assert change["state"] == "applied", change
        else:
            assert change["state"] == "ended", change
        await _money_sane(session_id)


async def test_move_now_while_somebody_answers(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        session_id, mine, _, kid, change_id = await _move_setup(api, teacher, coach, round)
        seen = (await api.get(f"/v1/move-requests/{change_id}", headers=mine)).json()
        coach_card = (await api.get(f"/v1/coach/move-requests/{change_id}", headers=coach)).json()
        answer, now = await asyncio.gather(
            api.post(
                f"/v1/move-requests/{change_id}/answers",
                headers=_once(mine),
                json={"version": seen["version"], "answers": [{"playerId": kid, "choice": "yes"}]},
            ),
            api.post(
                f"/v1/coach/move-requests/{change_id}/move-now",
                headers=_once(coach),
                json={"version": coach_card["version"], "seenAnswered": 0},
            ),
        )
        assert {answer.status_code, now.status_code} <= {200, 409}, (answer.text[:300], now.text[:300])
        assert (answer.status_code, now.status_code) != (409, 409), "both sides lost the move"
        applied = sum(len(r.json().get("movedDates", [])) for r in (answer, now) if r.status_code == 200)
        assert applied <= 1, "move applied twice"
        await _money_sane(session_id)


async def test_two_move_asks_at_once_open_one_request(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    for round in range(ROUNDS):
        await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
        session_id = await _class(teacher, 4, ["cash"], 500, "juniors", round)
        parent = await world.player("Dave Kim")
        junior = await world.junior(parent, "Noah Kim", 2015)
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
        await _book(api, await on_the_phone(parent), session_id, junior["id"], "cash")
        glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": session_id, "startTime": "19:00"}})
        assert glimpse.status_code == 200, glimpse.text[:300]
        body = {"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": glimpse.json()["version"], "reasonKey": "court_availability"}
        one, two = await asyncio.gather(
            api.post("/v1/coach/move-requests", headers=_once(coach), json=body),
            api.post("/v1/coach/move-requests", headers=_once(coach), json=body),
        )
        assert sorted([one.status_code, two.status_code]) == [201, 409], (one.text[:300], two.text[:300])
        rows = await db.db.query("SELECT id FROM move_dates WHERE session_id = $1 AND state = 'open'", [session_id])
        assert len(rows) == 1
        await _money_sane(session_id)
