from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core import text as textmod
from app.core.db import Db
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.payments.repo import receipts as repo
from app.shared.wording import MARK_PAID_COPY, PAID_FIX_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import MarkPaidUndo, Target, UndoCheckRow

DIRECT = ("venmo", "zelle", "cash")


def _iso(at: datetime | str) -> str:
    if isinstance(at, str):
        text = at[:-1] + "+00:00" if at.endswith("Z") else at
        return clock.iso(datetime.fromisoformat(text))
    return clock.iso(at)


def claim_key(target: Target, claim_at: str | datetime) -> str:
    target_id = target["bookingId"] if "bookingId" in target else target.get("registrationId")
    return f"{textmod.shown(target_id)}:{_iso(claim_at)}"


async def record_receipt(
    t: Db,
    *,
    provider_id: str,
    target: Target,
    amount_cents: int,
    method: str | None,
    at: str | datetime | None = None,
    claim_key: str | None = None,
) -> str | None:
    if amount_cents <= 0:
        return None
    rows = await t.query(
        repo.RECORD_RECEIPT,
        [
            new_id("orc"),
            provider_id,
            target.get("bookingId"),
            target.get("registrationId"),
            amount_cents,
            method if method in DIRECT else None,
            at,
            claim_key,
        ],
    )
    return rows[0]["id"] if rows else None


UNDO_MINUTES = 10


async def cancel_open_payments(t: Db, col: Literal["booking_id", "registration_id"], record_id: str) -> list[dict[str, Any]]:
    return await t.query(repo.cancel_open_sql(col), [record_id])


async def undo_check(t: Db, col: Literal["booking_id", "registration_id"], row: UndoCheckRow) -> MarkPaidUndo:
    undo = row.get("undo")
    paid_at = row.get("paidExternalAt")
    if not undo or not paid_at or (row.get("paymentStatus") != "paid_external" and not (row.get("paymentStatus") == "due" and undo.get("part"))):
        raise fail.conflict(MARK_PAID_COPY["nothing"], {"reason": "undo_blocked"})
    if isinstance(paid_at, str):
        marker = paid_at[:-1] + "+00:00" if paid_at.endswith("Z") else paid_at
        paid_at = datetime.fromisoformat(marker)
    if clock.ms(clock.now()) - clock.ms(paid_at) > UNDO_MINUTES * 60_000:
        raise fail.conflict(MARK_PAID_COPY["expired"], {"reason": "undo_expired"})
    table = "bookings" if col == "booking_id" else "event_registrations"
    since = await t.query(repo.undo_since_sql(col, table), [row["id"], row["paidExternalAt"], [p["id"] for p in undo["payments"]]])
    if since or row.get("status") != undo["status"]:
        raise fail.conflict(MARK_PAID_COPY["blocked"], {"reason": "undo_blocked"})
    receipt_id = undo.get("receiptId")
    if receipt_id:
        await reverse_receipt(t, receipt_id)
    for p in undo["payments"]:
        await t.query(repo.UNDO_RESTORE, [p["id"], p["status"]])
    return undo


async def reverse_receipt(t: Db, receipt_id: str) -> None:
    await t.query(repo.REVERSE_CLEAR_KEY, [receipt_id])
    await t.query(repo.REVERSE_INSERT, [receipt_id, new_id("orc")])


async def _live_receipts(t: Db, col: Literal["booking_id", "registration_id"], record_id: str) -> list[dict[str, Any]]:
    return await t.query(repo.live_list_sql(col), [record_id])


async def fix_check(t: Db, col: Literal["booking_id", "registration_id"], record_id: str, payment_status: str) -> None:
    if payment_status != "paid_external":
        raise fail.conflict(PAID_FIX_COPY["notOutside"], {"reason": "not_paid_outside"})
    back = await t.query(repo.fix_back_sql(col), [record_id])
    if any(r.get("sent") for r in back):
        raise fail.conflict(PAID_FIX_COPY["sentBack"], {"reason": "money_sent_back"})
    if back:
        raise fail.conflict(PAID_FIX_COPY["goingBack"], {"reason": "money_going_back"})


async def change_receipt_method(t: Db, col: Literal["booking_id", "registration_id"], record_id: str, method: str) -> None:
    for r in await _live_receipts(t, col, record_id):
        if r.get("method") == method:
            continue
        await reverse_receipt(t, r["id"])
        await t.query(
            repo.CHANGE_INSERT,
            [
                new_id("orc"),
                r["providerId"],
                record_id if col == "booking_id" else None,
                record_id if col == "registration_id" else None,
                r["amountCents"],
                method,
                r["receivedAt"],
            ],
        )


async def reverse_all_receipts(t: Db, col: Literal["booking_id", "registration_id"], record_id: str) -> int:
    live = await _live_receipts(t, col, record_id)
    for r in live:
        await reverse_receipt(t, r["id"])
    return sum(r["amountCents"] for r in live)
