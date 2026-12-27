from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.errors import AppError, fail
from app.core.paging import PageRequest
from app.domains.accounts.service.names import reader_names
from app.domains.calendar.service.list import fallback_zone, valid_time_zone
from app.domains.chat.service.starting import start_with_user
from app.domains.payments.repo.ledger import (
    card_payments_sql,
    card_refunds_sql,
    direct_refund_events_sql,
    outside_purchases_sql,
    outside_receipts_sql,
    photo_payers_sql,
    photo_providers_sql,
)
from app.domains.payments.service.ledger_refunds import direct_refund_rows
from app.domains.payments.service.ledger_rows import (
    Row,
    completed_rows,
    pending_row,
    sole_counterpart,
)
from app.domains.payments.service.message_ref import check_message_ref, issue_message_ref
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.service.order_status_logic import fix_actions
from app.domains.payments.service.paid_fix import paid_fixes
from app.domains.payments.types import CompletedMonth, LedgerRow, StatusGroup
from app.shared.format import month_label
from app.shared.time import zoned_parts, zoned_to_utc
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, ReaderName
    from app.domains.payments.types import LedgerPage, LedgerRowPage, MoneyLedger

MONTHS_PER_PAGE = 6
EVENT_CAP = 2000


class PendingInventory(TypedDict):
    rows: list[Row]
    omitted: int


def messageable_counterpart(row: LedgerRow | Row, viewer: str) -> str | None:
    if row["kind"] in ("purchase", "payment"):
        return None
    person = sole_counterpart(row)
    return person if person and person != viewer else None


async def _twin_map(db: Db, actor: Actor, rows: list[Row], events: list[dict]) -> dict[str, ReaderName]:
    ids = list(dict.fromkeys([r.counterpart for r in rows if r.counterpart] + [x for e in events for x in (e.get("payerId"), e.get("providerUserId")) if x]))
    return await reader_names(db, actor["userId"], ids) if ids else {}


def _stamp_twins(rows: list[Row], twins: dict[str, ReaderName]) -> None:
    for row in rows:
        twin = twins.get(row.counterpart) or {}
        row["username"] = twin.get("username")
        row["showUsername"] = bool(twin.get("showUsername")) and bool(twin.get("username"))


async def _with_paid_fixes(db: Db, rows: list[Row]) -> None:
    outside = [r for r in rows if r["id"].startswith("outside:") and r["side"] == "receive" and r["kind"] in ("booking", "registration")]
    single = [r for r in outside if len(r["covers"]) == 1]
    if not single:
        return
    fixes = await paid_fixes(
        db,
        booking_ids=[r["ref"] for r in single if r["kind"] == "booking"],
        registration_ids=[r["ref"] for r in single if r["kind"] == "registration"],
    )
    for row in single:
        fix = fixes.get(row["ref"])
        if fix:
            row["actions"] = fix_actions(fix)


def public_row(row: Row) -> LedgerRow:
    out = LedgerRow(
        id=row["id"],
        kind=row["kind"],
        ref=row["ref"],
        side=row["side"],
        amountCents=row["amountCents"],
        amountText=row["amountText"],
        person=row["person"],
        personFull=row["personFull"],
        what=row["what"],
        photoUrl=row["photoUrl"],
        title=row["title"],
        whenText=row["whenText"],
        dateText=row["dateText"],
        forText=row["forText"],
        at=row["at"],
        state=row["state"],
        label=row["label"],
        method=row["method"],
        remindedText=row["remindedText"],
        actions=row["actions"],
        destination=row["destination"],
        lessonsLeft=row["lessonsLeft"],
        useBy=row["useBy"],
        chargeAt=row["chargeAt"],
    )
    if row.get("priceCents") is not None:
        out["priceCents"] = row["priceCents"]
    if row.get("username") is not None:
        out["username"] = row["username"]
    if row.get("showUsername") is not None:
        out["showUsername"] = row["showUsername"]
    if row.get("cardFailed") is not None:
        out["cardFailed"] = row["cardFailed"]
    if row.get("feeCents") is not None:
        out["feeCents"] = row["feeCents"]
    if row.get("sessionKind") is not None:
        out["sessionKind"] = row["sessionKind"]
    if row.get("group"):
        out["group"] = True
    if row.get("messageRef"):
        out["messageRef"] = row["messageRef"]
    out["refund"] = row["refund"]
    out["covers"] = row["covers"]
    out["childrenText"] = row["childrenText"]
    return out


async def pending_with_inventory(db: Db, actor: Actor) -> PendingInventory:
    result = await pending_groups(db, actor, None, early=True)
    rows = [pending_row(g) for g in result["groups"] if not _setup_hold_only(g)]
    rows.sort(key=lambda r: (-clock.ms(r["at"]), r["id"]))
    return {"rows": rows, "omitted": result["omitted"]}


def _setup_hold_only(group: StatusGroup) -> bool:
    return bool(group["members"]) and all(m["state"] == "held" and m["heldCents"] == 0 for m in group["members"])


async def _with_photos(db: Db, actor: Actor, rows: list[Row]) -> None:
    providers = list(dict.fromkeys(r.counterpart for r in rows if r["side"] == "pay"))
    payers = list(dict.fromkeys(r.counterpart for r in rows if r["side"] == "receive")) if actor.get("providerId") else []
    provider_rows = await db.query(photo_providers_sql("$2"), [providers, actor["userId"]]) if providers else []
    payer_rows = await db.query(photo_payers_sql("$2"), [payers, actor["userId"]]) if payers else []
    pool = {"pay": {r["id"]: r["photoUrl"] for r in provider_rows}, "receive": {r["id"]: r["photoUrl"] for r in payer_rows}}
    for row in rows:
        row["photoUrl"] = pool[row["side"]].get(row.counterpart)


@dataclass
class _Ledger:
    zone: str
    before: str | None
    pending: list[Row]
    incomplete: bool
    months: dict[str, list[Row]]
    next_before: str | None

    def rows(self) -> list[Row]:
        return [*self.pending, *(row for rows in self.months.values() for row in rows)]


def _newest_first(rows: list[Row]) -> list[Row]:
    return sorted(rows, key=lambda row: (-clock.ms(row["at"]), row["id"]))


async def _read_ledger(db: Db, actor: Actor, timezone: str | None, before: str | None, cap: int) -> _Ledger:
    zone = valid_time_zone(timezone) or await fallback_zone(db, actor) or "UTC"
    upper = zoned_to_utc(f"{before}-01", "00:00", zone) if before else clock.from_ms(clock.ms(clock.now()) + 2 * 86_400_000)
    mine = [actor["userId"], actor.get("providerId"), upper]

    async def read_pending() -> PendingInventory:
        return {"rows": [], "omitted": 0} if before else await pending_with_inventory(db, actor)

    pay, refund, outside, packs, direct, waiting = await asyncio.gather(
        db.query(card_payments_sql(cap), mine),
        db.query(card_refunds_sql(cap), mine),
        db.query(outside_receipts_sql(cap), mine),
        db.query(outside_purchases_sql(cap), mine),
        db.query(direct_refund_events_sql(cap), [*mine, not before]),
        read_pending(),
    )
    twins = await _twin_map(db, actor, waiting["rows"], [*pay, *refund, *outside, *direct])
    pending = _newest_first([*waiting["rows"], *(await direct_refund_rows(db, [e for e in direct if e["pending"]], actor, zone, twins))])
    direct_done = [e for e in direct if not e["pending"]]
    cut = [min(clock.ms(e["at"]) for e in items) for items in (pay, refund, outside, packs, direct_done) if len(items) > cap]
    boundary = max(cut) if cut else None
    rows = [
        *completed_rows(pay[:cap], "pay", actor, zone),
        *completed_rows([*outside[:cap], *packs[:cap]], "outside", actor, zone),
        *completed_rows(refund[:cap], "refund", actor, zone),
        *completed_rows([e for e in direct_done[:cap] if not e["ackRequired"]], "directRefund", actor, zone),
        *(await direct_refund_rows(db, [e for e in direct_done[:cap] if e["ackRequired"]], actor, zone, twins)),
    ]
    await _with_paid_fixes(db, rows)
    _stamp_twins([*pending, *rows], twins)
    await _with_photos(db, actor, [*pending, *rows])
    by_month: dict[str, list[Row]] = {}
    for row in rows:
        by_month.setdefault(str(zoned_parts(row["at"], zone)["date"])[:7], []).append(row)
    months = sorted(by_month, reverse=True)
    whole = months if boundary is None else [m for m in months if clock.ms(zoned_to_utc(f"{m}-01", "00:00", zone)) > boundary]
    if months and not whole:
        raise AppError("unavailable", ERROR_REASONS["ledger_month_too_large"], {"reason": "ledger_month_too_large"})
    shown = whole[:MONTHS_PER_PAGE]
    more = boundary is not None or len(months) > len(shown)
    return _Ledger(
        zone, before, pending, waiting["omitted"] > 0, {month: _newest_first(by_month[month]) for month in shown}, shown[-1] if more and shown else None
    )


async def money_ledger(
    db: Db, actor: Actor, *, timezone: str | None = None, before: str | None = None, message_refs: bool | None = None, event_cap: int = EVENT_CAP
) -> MoneyLedger:
    found = await _read_ledger(db, actor, timezone, before, event_cap)
    for row in found.rows() if message_refs else []:
        if messageable_counterpart(row, actor["userId"]):
            row["messageRef"] = issue_message_ref({"viewer": actor["userId"], "rowId": row["id"], "before": before, "timezone": found.zone})
    return {
        "timezone": found.zone,
        "pendingCount": len(found.pending),
        "pendingIncomplete": found.incomplete,
        "pending": [public_row(row) for row in found.pending],
        "completed": [
            CompletedMonth(month=month, monthText=month_label(month), rows=[public_row(row) for row in rows]) for month, rows in found.months.items()
        ],
        "nextBefore": found.next_before,
    }


async def list_ledger(
    db: Db, actor: Actor, page: PageRequest, *, timezone: str | None = None, before: str | None = None, message_refs: bool | None = None
) -> LedgerPage:
    found = await money_ledger(db, actor, timezone=timezone, before=before, message_refs=message_refs)
    completed, cursor = page.cut(found["completed"], lambda month: month["month"])
    return {**found, "completed": completed, "nextCursor": cursor}


async def authorized_ledger_row(db: Db, actor: Actor, page: LedgerRowPage) -> Row | None:
    found = await _read_ledger(db, actor, page["timezone"], page["before"], EVENT_CAP)
    return next((row for row in found.rows() if row["id"] == page["rowId"]), None)


async def open_row_conversation(db: Db, actor: Actor, message_ref: str) -> str:
    checked = check_message_ref(message_ref, actor["userId"])
    if checked["kind"] == "expired":
        raise fail.conflict("This payment may have changed. Refresh Money and try again.", {"reason": "message_ref_expired"})
    if checked["kind"] != "ok":
        raise fail.not_found("Payment")
    claim = checked["claim"]
    row = await authorized_ledger_row(db, actor, {"timezone": claim["timezone"], "before": claim["before"], "rowId": claim["rowId"]})
    target = messageable_counterpart(row, actor["userId"]) if row else None
    if not target:
        raise fail.not_found("Payment")
    return await start_with_user(db, actor, target)
