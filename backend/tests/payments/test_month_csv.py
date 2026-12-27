from __future__ import annotations

import csv
from decimal import Decimal

from app.core import db
from app.domains.payments.service import month as month_svc
from app.shared import time as time_
from tests import world

CA = "America/Los_Angeles"


def _cents(dollars: str) -> int:
    return int(Decimal(dollars) * 100)


async def test_month_file_sums_match_the_page(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET timezone = $2, safety_status = 'verified' WHERE id = $1", [teacher["providerId"], CA])
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    mia = await world.junior(parent, "Mia", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], mia["id"]]])
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Month clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_200', $1, $2, 'booking', 'request_200')",
        [parent["userId"], teacher["providerId"]],
    )
    a = await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    b = await world.booked(parent, srow["id"], playerIds=[mia["id"]])
    c = await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    d = await world.booked(parent, srow["id"], playerIds=[mia["id"]])
    await db.db.query("UPDATE bookings SET status = 'late_cancelled' WHERE id = $1", [b["booking"]["id"]])
    await db.db.query("UPDATE bookings SET order_id = 'ord_200' WHERE id = ANY($1)", [[c["booking"]["id"], d["booking"]["id"]]])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents, platform_fee_cents, mode,"
        " status, processor, idempotency_key, paid_at) VALUES ('pay_200', $1, $2, 'booking', $3, 3000, 100, 150,"
        " 'checkout', 'succeeded', 'dev', 'idem_200', now())",
        [teacher["providerId"], parent["userId"], a["booking"]["id"]],
    )
    await db.db.query(
        "INSERT INTO payment_refunds (id, payment_id, amount_cents, processing_fee_cents, platform_fee_refunded_cents, refunded_at, source)"
        " VALUES ('rfd_200', 'pay_200', 1000, 30, 50, now(), 'app')"
    )
    await db.db.query(
        "INSERT INTO outside_receipts (id, provider_id, booking_id, amount_cents, method, received_at) VALUES"
        " ('orc_late', $1, $2, 1500, 'cash', now()), ('orc_cash', $1, $3, 2000, 'cash', now()), ('orc_noway', $1, $4, 2500, NULL, now())",
        [teacher["providerId"], b["booking"]["id"], c["booking"]["id"], d["booking"]["id"]],
    )
    month = time_.today_in(CA)[:7]
    page = await month_svc.money_month(db.db, teacher["providerId"], month)
    assert (page["collectedCents"], page["refundedCents"], page["platformFeesCents"], page["netCents"]) == (9000, 1000, 100, 7900)
    assert (page["paidOutsideCents"], page["paidOutsideCount"], page["processingFeesCents"]) == (6000, 3, 70)
    assert any("Late-cancel fee" in r["description"] for r in page["rows"])
    assert any(r["detail"] == "Marked paid" for r in page["rows"])
    made = await month_svc.money_month_csv(db.db, teacher["providerId"], month)
    assert made["filename"] == f"vamoverse-{month}.csv"
    rows = list(csv.reader(made["csv"].splitlines()))
    assert rows[0] == ["Date", "Type", "Description", "Payer", "Purpose", "Price", "Processing fee", "Platform fee", "Net", "Payment ID"]
    assert len(rows) - 1 == len(page["rows"])
    assert sum(_cents(r[5]) for r in rows[1:]) == page["collectedCents"] - page["refundedCents"]
    assert sum(_cents(r[8]) for r in rows[1:]) == page["netCents"]
