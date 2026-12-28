import asyncio

import pytest

from app.core import db
from app.domains.bookings.service.cancel_quote import build_cancel_quote, quote_version
from app.domains.bookings.service.records import require_booking
from app.domains.payments.service.quote_core import money_quote_version
from app.domains.schedule.service.sessions import require_session
from tests import world


def test_cancel_quote_version_matches_the_money_quote() -> None:
    assert quote_version(11360, 11360, "terms", 123) == money_quote_version(11360, 11360, "terms", 123)
    assert quote_version(0, 0, "", None) == money_quote_version(0, 0, "", None)


async def _venmo_booking(database: db.Db) -> tuple[dict, str, str]:
    teacher = await world.coach()
    await database.query(
        "UPDATE providers SET cancel_window_hours = 24, late_cancel_fee_pct = 50, no_show_fee_pct = 100, venmo_handle = 'coach-quote' WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(teacher, priceCents=9000, methods=["venmo"], audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await world.booked(await world.player(), session["id"], method="venmo")
    return teacher, made["booking"]["id"], session["id"]


async def _quote(database: db.Db, booking_id: str, session_id: str):
    return await build_cancel_quote(database, await require_session(database, session_id), [await require_booking(database, booking_id)])


async def _starts_in(database: db.Db, session_id: str, wait: str) -> None:
    await database.query(
        "UPDATE sessions SET starts_at = now() + $2::interval, ends_at = now() + $2::interval + interval '1 hour' WHERE id = $1", [session_id, wait]
    )


async def test_a_prepaid_lesson_comes_back_only_while_cancelling_is_free(database: db.Db) -> None:
    _, booking_id, session_id = await _venmo_booking(database)
    await database.query("UPDATE bookings SET payment_status = 'credit' WHERE id = $1", [booking_id])
    await _starts_in(database, session_id, "30 hours")
    free = (await _quote(database, booking_id, session_id))["players"][0]["money"]
    assert (free["freeBecause"], free["prepaidUsed"], free["lateFeeCents"]) == ("rule", False, 0)
    assert [(line["way"], line["lessons"]) for line in free["back"]["lines"]] == [("prepaid", 1)]
    await _starts_in(database, session_id, "3 hours")
    late = (await _quote(database, booking_id, session_id))["players"][0]["money"]
    assert (late["freeBecause"], late["prepaidUsed"], late["lateFeeCents"]) == (None, True, 0)
    assert [line["way"] for line in late["back"]["lines"]] == ["nothing"]


async def test_the_quote_keeps_the_rule_and_price_of_the_booking(database: db.Db) -> None:
    teacher, booking_id, session_id = await _venmo_booking(database)
    await database.query("UPDATE bookings SET payment_status = 'paid_external' WHERE id = $1", [booking_id])
    await _starts_in(database, session_id, "3 hours")
    before = await _quote(database, booking_id, session_id)
    await database.query("UPDATE providers SET cancel_window_hours = 1, late_cancel_fee_pct = 100 WHERE id = $1", [teacher["providerId"]])
    await database.query("UPDATE sessions SET price_cents = 12000 WHERE id = $1", [session_id])
    after = await _quote(database, booking_id, session_id)
    money = after["players"][0]["money"]
    assert (money["windowHours"], money["feePercent"], money["lateFeeCents"], money["back"]["totalCents"]) == (24, 50, 4500, 4500)
    assert after["version"] == before["version"]


@pytest.mark.parametrize("payment", ["credit", "due", "paid_external"])
async def test_the_version_changes_when_free_cancelling_ends(database: db.Db, payment: str) -> None:
    _, booking_id, session_id = await _venmo_booking(database)
    await database.query("UPDATE bookings SET payment_status = $2 WHERE id = $1", [booking_id, payment])
    await database.query("UPDATE sessions SET starts_at = now() + interval '24 hours 2 seconds' WHERE id = $1", [session_id])
    free = await _quote(database, booking_id, session_id)
    assert free["version"] == (await _quote(database, booking_id, session_id))["version"]
    assert free["players"][0]["money"]["freeBecause"] == "rule"
    await asyncio.sleep(2.1)
    late = await _quote(database, booking_id, session_id)
    assert late["players"][0]["money"]["freeBecause"] is None
    assert late["players"][0]["money"]["freeUntil"] == free["players"][0]["money"]["freeUntil"]
    assert late["version"] != free["version"]


async def _series_two_kids(database: db.Db) -> tuple[dict, dict, dict, str]:
    teacher = await world.coach()
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pat Series")
    noah = await world.junior(parent, "Noah Series", 2015)
    leo = await world.junior(parent, "Leo Series", 2018)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    group = await world.lesson(teacher, audience="all", capacity=6, repeatWeekdays=[1, 3], endDate=world.in_days(21))
    sessions = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(sessions) >= 3
    for s in sessions:
        await world.booked(parent, s["id"], playerIds=[noah["id"]])
        await world.booked(parent, s["id"], playerIds=[leo["id"]])
    [first] = await database.query("SELECT id, session_id AS session FROM bookings WHERE player_id = $1 ORDER BY created_at LIMIT 1", [noah["id"]])
    return teacher, noah, leo, first["id"], first["session"]


async def test_cancel_all_lists_each_player_oldest_first(database: db.Db) -> None:
    from app.domains.bookings.service.invite_texts import series_cancel_texts
    from app.domains.bookings.service.records import require_booking
    from app.domains.schedule.service.sessions import require_session

    _, noah, leo, booking_id, session_id = await _series_two_kids(database)
    booking = await require_booking(database, booking_id)
    session = await require_session(database, session_id)
    assert session is not None
    texts = await series_cancel_texts(database, booking, session)
    all_texts = texts["cancelAll"]
    assert all_texts is not None
    entries = all_texts["perPlayer"]
    assert [e["playerIds"] for e in entries[:2]] == [[noah["id"]], [leo["id"]]]
    assert entries[0]["label"] == f"Cancel all {len(entries[0]['confirm'].split(':')) - 1} of Noah\u2019s lessons" or "Noah\u2019s" in entries[0]["label"]
    assert entries[0]["label"].startswith("Cancel all ") and entries[0]["label"].endswith("of Noah\u2019s lessons")
    assert entries[2]["playerIds"] == [noah["id"], leo["id"]]
    assert entries[2]["label"] == "Cancel all of Noah and Leo\u2019s lessons"
    assert entries[0]["confirm"].count(": ") >= 3


async def test_cancel_quote_players_run_oldest_first(database: db.Db) -> None:
    from app.domains.bookings.service.records import require_booking
    from app.domains.schedule.service.sessions import require_session

    _, noah, leo, _, session_id = await _series_two_kids(database)
    session = await require_session(database, session_id)
    assert session is not None
    [young] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo["id"]])
    [old] = await database.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, noah["id"]])
    quote = await build_cancel_quote(database, session, [await require_booking(database, young["id"]), await require_booking(database, old["id"])])
    assert [p["playerId"] for p in quote["players"]] == [noah["id"], leo["id"]]


async def test_charged_total_adds_the_card_fee_as_charged(database: db.Db) -> None:
    _, booking_id, session_id = await _venmo_booking(database)
    [ctx] = await database.query("SELECT provider_id AS p, booked_by_user_id AS u FROM bookings WHERE id = $1", [booking_id])
    await database.query(
        "UPDATE bookings SET payment_status = 'paid', pay_method = 'card', card_timing = 'at_booking', fee_share_cents = 300 WHERE id = $1",
        [booking_id],
    )
    await database.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents,"
        " mode, status, processor, payment_intent_id, idempotency_key)"
        " VALUES ('pay_chargedtest', $1, $2, 'booking', $3, 9000, 300, 'checkout', 'succeeded', 'dev', 'pi_chargedtest', 'pay_chargedtest')",
        [ctx["p"], ctx["u"], booking_id],
    )
    await _starts_in(database, session_id, "30 hours")
    money = (await _quote(database, booking_id, session_id))["players"][0]["money"]
    assert money["paidCents"] == 9000
    assert money["chargedCents"] == 9300
