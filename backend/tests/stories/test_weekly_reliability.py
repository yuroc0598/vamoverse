import httpx

from app.core import db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects, run_payment_jobs
from app.shared.fees import processing_fee_cents
from tests import world
from tests.api.people import on_the_phone


async def _held_week(api: httpx.AsyncClient, kind: str) -> dict:
    coach = await world.coach("Alex Reliable")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_rel1', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [coach["providerId"]],
    )
    payer = await world.player("Maya Reliable")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [payer["userId"]])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [payer["userId"]])
    start = world.in_days(4)
    lesson = await world.lesson(
        coach,
        kind=kind,
        capacity=1 if kind == "private" else 4,
        startDate=start,
        endDate=world.in_days(11),
        repeatWeekdays=[world.api_weekday(start)],
        methods=["card"],
        cardTiming="at_booking",
        priceCents=4000,
    )
    sessions = [r["id"] for r in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [lesson["offering"]["id"]])]
    assert len(sessions) == 2
    made = await api.post(
        "/v1/bookings",
        headers=await on_the_phone(payer),
        json={"sessionId": sessions[0], "playerIds": [player["id"]], "useCredit": False, "method": "card", "repeat": {"untilDate": world.in_days(11)}},
    )
    assert made.status_code == 201, made.text[:200]
    assert [b["status"] for b in made.json()["bookings"]] == ["held", "held"]
    ids = [b["id"] for b in made.json()["bookings"]]
    for index, session in enumerate(sessions):
        await db.db.query(
            "UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2 + 1) WHERE id = $1",
            [session, 2 + index],
        )
    return {"ids": ids, "sessions": sessions, "checkout": made.json()["checkoutUrl"], "payer": payer}


async def _save(api: httpx.AsyncClient, checkout_url: str) -> None:
    payment = checkout_url.split("id=")[1]
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:200]


async def _statuses(ids: list) -> dict:
    rows = await db.db.query("SELECT id, status, payment_status FROM bookings WHERE id = ANY($1::text[])", [ids])
    return {r["id"]: (r["status"], r["payment_status"]) for r in rows}


async def _charges(ids: list) -> list:
    return await db.db.query(
        "SELECT booking_id, amount_cents, processing_fee_cents, status FROM payments "
        "WHERE booking_id = ANY($1::text[]) AND mode = 'off_session' AND purpose = 'booking'",
        [ids],
    )


async def test_group_weeks_confirm_and_charge(api: httpx.AsyncClient) -> None:
    made = await _held_week(api, "group")
    await _save(api, made["checkout"])
    assert await _statuses(made["ids"]) == dict.fromkeys(made["ids"], ("confirmed", "paid"))
    assert len(await _charges(made["ids"])) == 2
    assert sorted(await _charges(made["ids"]), key=lambda r: r["booking_id"]) == [
        {"booking_id": i, "amount_cents": 4000, "processing_fee_cents": processing_fee_cents(4000), "status": "succeeded"} for i in sorted(made["ids"])
    ]


async def test_failed_charge_keeps_other_lesson(api: httpx.AsyncClient) -> None:
    made = await _held_week(api, "private")
    first, second = made["ids"]
    tag = f"fwc_{first.replace('_', '')[-8:]}"
    await db.db.query(f"CREATE FUNCTION {tag}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'charge queue unavailable'; END $$ LANGUAGE plpgsql")
    await db.db.query(
        f"CREATE TRIGGER {tag} BEFORE INSERT ON payments FOR EACH ROW WHEN (NEW.booking_id = '{first}' AND NEW.mode = 'off_session') EXECUTE FUNCTION {tag}()"
    )
    try:
        await _save(api, made["checkout"])
        [setup] = await db.db.query("SELECT status FROM payments WHERE id = $1", [made["checkout"].split("id=")[1]])
        assert setup == {"status": "succeeded"}
        assert await _statuses(made["ids"]) == {first: ("confirmed", "due"), second: ("confirmed", "paid")}
        assert await _charges(made["ids"]) == [
            {"booking_id": second, "amount_cents": 4000, "processing_fee_cents": processing_fee_cents(4000), "status": "succeeded"}
        ]
    finally:
        await db.db.query(f"DROP TRIGGER {tag} ON payments")
        await db.db.query(f"DROP FUNCTION {tag}()")
    await _save(api, made["checkout"])
    await run_effects(db.db, await charge_day_before(db.db, made["ids"]))
    assert await _statuses(made["ids"]) == dict.fromkeys(made["ids"], ("confirmed", "paid"))
    assert len(await _charges(made["ids"])) == 2


async def test_outcome_failure_settles_on_retry(api: httpx.AsyncClient) -> None:
    made = await _held_week(api, "private")
    first, second = made["ids"]
    tag = f"fwo_{first.replace('_', '')[-8:]}"
    await db.db.query(f"CREATE FUNCTION {tag}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'outcome unavailable'; END $$ LANGUAGE plpgsql")
    await db.db.query(
        f"CREATE TRIGGER {tag} BEFORE UPDATE ON bookings FOR EACH ROW WHEN (OLD.id = '{first}' AND NEW.payment_status = 'paid') EXECUTE FUNCTION {tag}()"
    )
    try:
        await _save(api, made["checkout"])
        [setup] = await db.db.query("SELECT status FROM payments WHERE id = $1", [made["checkout"].split("id=")[1]])
        assert setup == {"status": "succeeded"}
        assert await _statuses(made["ids"]) == {first: ("confirmed", "charging"), second: ("confirmed", "paid")}
    finally:
        await db.db.query(f"DROP TRIGGER {tag} ON bookings")
        await db.db.query(f"DROP FUNCTION {tag}()")
    await run_payment_jobs(db.db)
    assert await _statuses(made["ids"]) == dict.fromkeys(made["ids"], ("confirmed", "paid"))
    assert len(await _charges(made["ids"])) == 2
