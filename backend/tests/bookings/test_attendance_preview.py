from __future__ import annotations

from app.core import db
from app.domains.bookings.service import attendance_preview as preview_svc
from app.domains.bookings.service.confirm_texts import no_show_confirm_text
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int) -> tuple[str, str]:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    await db.db.query("UPDATE bookings SET price_cents = 3000 WHERE id = $1", [booking_id])
    return booking_id, junior["id"]


async def _started_lesson(teacher, title: str, capacity: int = 40) -> str:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, audience="all", capacity=capacity, title=title)
    return await _session_id(lesson["offering"]["id"])


async def _start(session_id: str) -> None:
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_id])


async def _pay_card(booking_id: str, provider_id: str, payer_id: str) -> None:
    await db.db.query("UPDATE bookings SET payment_status = 'paid', pay_method = 'card', card_timing = 'at_booking' WHERE id = $1", [booking_id])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents,"
        " mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 3000, 121, 'checkout', 'succeeded', 'dev', $1)",
        [f"pay_{booking_id}", provider_id, payer_id, booking_id],
    )


async def _purchase(provider_id: str, payer_id: str) -> str:
    [pkg] = await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds) VALUES ($1, $2, 'Ten pack', 10, 10000, '{private}') RETURNING id",
        [f"pkg_{payer_id}", provider_id],
    )
    [purchase] = await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 10, 5, 'active') RETURNING id",
        [f"pp_{payer_id}", pkg["id"], provider_id, payer_id],
    )
    return purchase["id"]


async def test_preview_names_every_way_and_keep(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _started_lesson(teacher, "Preview table")
    purchase_id = await _purchase(teacher["providerId"], parent["userId"])
    setups = {
        "card": lambda b: _pay_card(b, teacher["providerId"], parent["userId"]),
        "outside": lambda b: db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo' WHERE id = $1", [b]),
        "prepaid": lambda b: db.db.query("UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2 WHERE id = $1", [b, purchase_id]),
        "due": lambda b: db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL WHERE id = $1", [b]),
        "card_after": lambda b: db.db.query(
            "UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'after_session' WHERE id = $1", [b]
        ),
        "reported": lambda b: db.db.query(
            "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE id = $1",
            [b],
        ),
    }
    ids: dict[tuple[str, int], str] = {}
    n = 0
    for way, setup in setups.items():
        for keep in (100, 50, 0):
            n += 1
            booking_id, _ = await _book_as(parent, session_id, f"Kid{n}", 2015)
            await setup(booking_id)
            await db.db.query("UPDATE bookings SET no_show_fee_pct = $2 WHERE id = $1", [booking_id, keep])
            ids[(way, keep)] = booking_id
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    assert first["version"] == second["version"]
    assert len(first["players"]) == 18
    by_booking = {p["bookingId"]: p for p in first["players"]}
    for (way, keep), booking_id in ids.items():
        if keep == 100:
            assert by_booking[booking_id]["ifAbsent"] is None, (way, keep)
        assert by_booking[booking_id]["came"] is None
    assert first["version"] != ""


async def test_preview_half_and_nothing_lines(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _started_lesson(teacher, "Preview lines")
    purchase_id = await _purchase(teacher["providerId"], parent["userId"])
    card, _ = await _book_as(parent, session_id, "CardHalf", 2015)
    await _pay_card(card, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [card])
    card_full, _ = await _book_as(parent, session_id, "CardFull", 2014)
    await _pay_card(card_full, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [card_full])
    outside, _ = await _book_as(parent, session_id, "OutHalf", 2015)
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE id = $1", [outside])
    outside_full, _ = await _book_as(parent, session_id, "OutFull", 2014)
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 0 WHERE id = $1", [outside_full])
    prepaid, _ = await _book_as(parent, session_id, "PreFull", 2015)
    await db.db.query("UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, no_show_fee_pct = 0 WHERE id = $1", [prepaid, purchase_id])
    prepaid_half, _ = await _book_as(parent, session_id, "PreHalf", 2014)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, no_show_fee_pct = 50 WHERE id = $1", [prepaid_half, purchase_id]
    )
    due, _ = await _book_as(parent, session_id, "DueHalf", 2015)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL, no_show_fee_pct = 50 WHERE id = $1", [due])
    due_full, _ = await _book_as(parent, session_id, "DueFull", 2014)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL, no_show_fee_pct = 0 WHERE id = $1", [due_full])
    later, _ = await _book_as(parent, session_id, "LaterHalf", 2015)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'after_session', no_show_fee_pct = 50 WHERE id = $1", [later]
    )
    later_full, _ = await _book_as(parent, session_id, "LaterFull", 2014)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'after_session', no_show_fee_pct = 0 WHERE id = $1",
        [later_full],
    )
    reported, _ = await _book_as(parent, session_id, "RepHalf", 2015)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000,"
        " no_show_fee_pct = 50 WHERE id = $1",
        [reported],
    )
    reported_full, _ = await _book_as(parent, session_id, "RepFull", 2014)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000,"
        " no_show_fee_pct = 0 WHERE id = $1",
        [reported_full],
    )
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    by_booking = {p["bookingId"]: p for p in facts["players"]}
    assert by_booking[card]["ifAbsent"] is not None
    assert by_booking[card]["ifAbsent"]["text"] == "$15 goes back to Rosa’s card."
    assert by_booking[card]["ifAbsent"]["back"]["totalCents"] == 1500
    assert by_booking[card]["ifAbsent"]["back"]["lines"] == [{"way": "card", "method": None, "priceCents": 1500, "cardFeeCents": 0, "lessons": 0}]
    assert by_booking[card_full]["ifAbsent"] is not None
    assert by_booking[card_full]["ifAbsent"]["text"] == "$31.21 goes back to Rosa’s card."
    assert by_booking[card_full]["ifAbsent"]["back"]["totalCents"] == 3121
    assert by_booking[outside]["ifAbsent"]["text"] == "You send $15 back by Venmo."
    assert by_booking[outside_full]["ifAbsent"]["text"] == "You send $30 back by Venmo."
    assert by_booking[outside]["ifAbsent"]["back"]["lines"] == [{"way": "coach_sends", "method": "venmo", "priceCents": 1500, "cardFeeCents": 0, "lessons": 0}]
    assert by_booking[prepaid]["ifAbsent"]["text"] == "The lesson goes back to Rosa."
    assert by_booking[prepaid]["ifAbsent"]["back"]["lines"] == [{"way": "prepaid", "method": None, "priceCents": 0, "cardFeeCents": 0, "lessons": 1}]
    assert by_booking[prepaid_half]["ifAbsent"] is None
    assert by_booking[due]["ifAbsent"]["text"] == "$15 comes off Rosa’s bill."
    assert by_booking[due]["ifAbsent"]["back"]["lines"][0]["way"] == "off_bill"
    assert by_booking[due_full]["ifAbsent"]["text"] == "$30 comes off Rosa’s bill."
    assert by_booking[later]["ifAbsent"]["text"] == "$15 stays on Rosa’s bill."
    assert by_booking[later]["ifAbsent"]["back"]["lines"][0]["way"] == "not_charged"
    assert by_booking[later_full]["ifAbsent"]["text"] == "Rosa’s card isn’t charged."
    assert by_booking[reported]["ifAbsent"]["text"] == "Rosa reported $30. If it arrived, you send $15 back."
    assert by_booking[reported]["ifAbsent"]["back"]["lines"] == [{"way": "if_arrived", "method": "venmo", "priceCents": 1500, "cardFeeCents": 0, "lessons": 0}]
    assert by_booking[reported_full]["ifAbsent"]["text"] == "Rosa reported $30. If it arrived, you send $30 back."


async def test_preview_writes_nothing(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _started_lesson(teacher, "Preview quiet")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [booking_id])

    async def counts() -> tuple[int, int, int, int]:
        refunds = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE refund_requested_cents > 0")
        dues = await db.db.query("SELECT count(*)::int AS n FROM refunds_due")
        notices = await db.db.query("SELECT count(*)::int AS n FROM notifications")
        checks = await db.db.query("SELECT count(*)::int AS n FROM claim_checks")
        return (refunds[0]["n"], dues[0]["n"], notices[0]["n"], checks[0]["n"])

    await _start(session_id)
    before = await counts()
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    assert facts["players"][0]["ifAbsent"] is not None
    assert await counts() == before


async def test_absent_card_bill_names_price_and_fee(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _started_lesson(teacher, "Absent card bill")
    due, _ = await _book_as(parent, session_id, "DueCard", 2015)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'card', card_timing = 'at_booking', fee_share_cents = 150,"
        " no_show_fee_pct = 50 WHERE id = $1",
        [due],
    )
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    by_booking = {p["bookingId"]: p for p in facts["players"]}
    assert by_booking[due]["ifAbsent"]["text"] == "$31.50 comes off Rosa’s bill."
    assert by_booking[due]["ifAbsent"]["back"]["lines"][0]["way"] == "off_bill"


async def test_no_show_question_counts_the_card_fee(database: db.Db) -> None:
    row = {
        "playerName": "Tom",
        "payerName": "Rosa Diaz",
        "payMethod": "card",
        "paymentStatus": "paid",
        "priceCents": 3000,
        "sentCents": None,
        "sentMethod": None,
        "sentAt": None,
        "notReceivedAt": None,
    }
    asked = no_show_confirm_text(row, {}, 0)
    assert "all $31.21 goes back to their card" in asked
    assert asked.startswith("Mark Tom as a no-show?")


async def test_version_moves_when_money_moves(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _started_lesson(teacher, "Preview version")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL, no_show_fee_pct = 0 WHERE id = $1", [booking_id])
    await _start(session_id)
    before = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await db.db.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE id = $1", [booking_id])
    after = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    assert before["version"] != after["version"]
    assert before["players"][0]["ifAbsent"]["text"] == "$30 comes off Rosa’s bill."
    assert after["players"][0]["ifAbsent"]["text"] == "Rosa reported $30. If it arrived, you send $30 back."
