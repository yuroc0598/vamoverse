from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.text import fill
from app.domains.payments.service.camp_day_text import refund_when_text, several_lessons_text
from app.domains.payments.service.camp_for_text import completed_camp_text
from app.domains.payments.service.order_status_logic import group_when_text
from app.domains.payments.service.orders import (
    bill_title,
    completed_people,
    group_people,
    group_title,
    occurrence_date,
    players_text,
    refund_title,
    use_by_day,
)
from app.domains.payments.service.reminder_rule import reminded_line
from app.domains.payments.types import LedgerRow
from app.shared.events_format import event_date_range
from app.shared.fees import card_fee_now, processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import method_label, method_or_none
from app.shared.time import format_date_time
from app.shared.wording import LEDGER_COPY, TO_PAY_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.payments.types import CompletedRow, EventWhen, PendingMember, RefundEventRow, StatusGroup

NO_TIME: dict[str, Any] = {"hour": None, "minute": None}


class Row(dict[str, Any]):
    counterpart: str
    counterparts: set[str]


def children_text(people: list[tuple[str, bool]]) -> str | None:
    return players_text([name for name, is_kid in people if name and is_kid]) or None


def distinct_person(people: Iterable[str]) -> str | None:
    unique = set(people)
    return next(iter(unique)) or None if len(unique) == 1 else None


def sole_counterpart(row: LedgerRow | Row) -> str | None:
    people = getattr(row, "counterparts", None)
    return distinct_person(people) if people is not None else None


def signed(cents: int) -> str:
    return f"{'−' if cents < 0 else '+'}{format_money(abs(cents))}"


def all_group(members: list[CompletedRow] | list[PendingMember] | list[RefundEventRow]) -> bool:
    return len(members) > 0 and all(m["isGroup"] is True for m in members)


def pending_row(group: StatusGroup) -> Row:
    status = group["status"]
    members: list[PendingMember] = group["members"]
    lead = members[0]
    pay = status["side"] == "pay"
    whole = status["scope"] == "order"
    amount_cents = -status["amountCents"] if pay else status["amountCents"]
    people = group_people([(m.get("playerId") or m["player"] or m["id"], m["player"], m["isKid"]) for m in members])
    title = group_title(lead["title"], lead["kind"], whole, people, all(m["kind"] == "registration" for m in members))
    manuals = [m["lastManualAt"] for m in members if m["lastManualAt"] is not None]
    recent = max(manuals, key=lambda at: clock.ms(at if isinstance(at, datetime) else datetime.fromisoformat(at))) if manuals else None
    charge_at = (lambda c: min(c) if c and len(c) == len(members) else None)([m["chargeAt"] for m in members if m["chargeAt"] is not None])
    what = lead["title"] if lead["kind"] == "purchase" else (lead["eventTitle"] or "" if lead["kind"] == "registration" else lead["title"])
    reported_cents = sum(m["sentCents"] if m["sentCents"] is not None else m["baseCents"] for m in members)
    fee_cents = 0
    if pay and lead["method"] == "card" and all(m["state"] in ("due", "failed", "held") for m in members):
        if whole:
            fee_cents = processing_fee_cents(sum(m["baseCents"] for m in members))
        else:
            fee_cents = sum(card_fee_now(m["baseCents"], m if m["kind"] == "booking" else None) if m["method"] == "card" else 0 for m in members)
    if not pay and status["state"] == "sent":
        label = fill(LEDGER_COPY["reportedPaid"], person=status["person"], amount=format_money(reported_cents))
    else:
        label = status["label"]
    scheduled_label = pay and charge_at is not None
    if scheduled_label and charge_at is not None:
        base = sum(m["baseCents"] for m in members)
        fee = sum(card_fee_now(m["baseCents"], {"priceCents": m["priceCents"], "feeShareCents": m["feeShareCents"]}) for m in members)
        when = format_date_time(charge_at, lead["timezone"])
        label = fill(TO_PAY_COPY["cardScheduled"], total=format_money(base + fee), base=format_money(base), fee=format_money(fee), when=when)
    if fee_cents > 0 and not scheduled_label:
        label += fill(LEDGER_COPY["inclFee"], fee=format_money(fee_cents))
    lessons = several_lessons_text([m for m in members if m["kind"] == "booking"], short=True)
    row = Row(
        {
            "id": f"pending:order:{status['ref']}:{lead['role']}" if whole else f"pending:{lead['kind']}:{lead['id']}:{lead['role']}",
            "kind": status["scope"],
            "ref": status["ref"],
            "side": status["side"],
            "amountCents": amount_cents,
            "amountText": signed(amount_cents),
            "person": status["person"],
            "personFull": status["personFull"],
            "what": what,
            "photoUrl": None,
            "title": title,
            "whenText": lessons or (group_when_text(members) or "" if lead["kind"] == "registration" else lead["whenText"]),
            "dateText": lessons
            or occurrence_date(
                lead,
                lead["at"],
                lead["providerZone"],
                [d for m in members for d in (m["rowDays"] or m["campDays"] or [])] or lead["campDays"],
                lead["campStarts"],
            ),
            "forText": None,
            "at": lead["at"],
            "state": status["state"],
            "cardFailed": pay and any(m["state"] == "failed" and m["method"] == "card" for m in members),
            "label": label,
            "method": None if scheduled_label else status["method"],
            "remindedText": reminded_line(recent, lead["providerZone"]) if not pay and recent else None,
            "actions": group["actions"],
            "destination": group["destination"],
            "lessonsLeft": lead["lessonsLeft"] if lead["kind"] == "purchase" else None,
            "useBy": lead["useBy"] if lead["kind"] == "purchase" else None,
            "chargeAt": charge_at,
            "refund": False,
            "covers": [m["id"] for m in members],
            "childrenText": children_text(people),
        }
    )
    if charge_at is not None:
        row["priceCents"] = sum(m["baseCents"] for m in members)
        row["feeCents"] = sum(card_fee_now(m["baseCents"], {"priceCents": m["priceCents"], "feeShareCents": m["feeShareCents"]}) for m in members)
    if all_group(members):
        row["group"] = True
    row.counterpart = lead["counterpartUserId"]
    row.counterparts = {m["counterpartUserId"] or "" for m in members}
    return row


def _event_when_text(e: EventWhen) -> str:
    if e["startsAt"] and e["timezone"]:
        return format_date_time(e["startsAt"], e["timezone"], {"hour": None, "minute": None})
    if e["firstDay"] and e["lastDay"]:
        return event_date_range(e["firstDay"], e["lastDay"])
    return ""


def _completed_sides(lead: CompletedRow, actor: Actor) -> list[str]:
    return [
        *(["pay"] if lead["payerId"] == actor["userId"] else []),
        *(["receive"] if actor.get("providerId") and lead["providerId"] == actor["providerId"] else []),
    ]


def _completed_amount(kind: str, payer: bool, lead: CompletedRow, price: int, fee: int, fee_line: str | None, m: str | None) -> tuple[str, str, int]:
    if kind == "pay":
        cents = -(price + fee) if payer else price
        return "paid", fee_line if payer and fee_line else (LEDGER_COPY["paidByCard"] if payer else LEDGER_COPY["received"]), cents
    if kind == "outside":
        cents = -price if payer else price
        if payer:
            if not lead["method"]:
                return "paid", LEDGER_COPY["paid"], cents
            return "paid", LEDGER_COPY["paidAtCourt"] if m == "cash" else fill(LEDGER_COPY["paidBy"], method=method_label(lead["method"])), cents
        return "paid", LEDGER_COPY["received"], cents
    cents = (price + (fee if kind == "refund" else 0)) if payer else -price
    if kind == "refund":
        if payer and fee_line:
            return "refunded", fee_line, cents
        return "refunded", LEDGER_COPY["refunded"], cents
    return "refunded", LEDGER_COPY["refunded"] if payer else LEDGER_COPY["refundSent"], cents


def _covers_the_bill(items: list[CompletedRow]) -> bool:
    return len({e["placedId"] for e in items}) >= items[0]["orderSize"]


def _completed_ref(items: list[CompletedRow], kind: str) -> tuple[str, str, str]:
    lead = items[0]
    order_id = lead["orderId"] if kind in ("refund", "directRefund") or _covers_the_bill(items) else None
    ref_kind = (
        "order"
        if order_id
        else ("purchase" if lead["purchaseId"] else ("booking" if lead["bookingId"] else ("registration" if lead["registrationId"] else "payment")))
    )
    ref = next(x for x in (order_id, lead["purchaseId"], lead["bookingId"], lead["registrationId"], lead["key"]) if x is not None)
    people = completed_people(items)
    if kind in ("refund", "directRefund"):
        return ref_kind, ref, refund_title(lead["what"] or lead["title"] or "", people)
    base = lead["title"] or "" if lead["purchaseId"] else bill_title(lead["title"] or "", people, bool(lead["registrationId"]) and not lead["bookingId"])
    return ref_kind, ref, base


def completed_rows(events: list[CompletedRow], kind: str, actor: Actor, zone: str) -> list[Row]:
    groups: dict[str, list[CompletedRow]] = {}
    for e in events:
        key = f"{e['key']}:{clock.iso(e['at'])}" if kind in ("refund", "directRefund") else e["key"]
        groups.setdefault(key, []).append(e)
    out: list[Row] = []
    for key, items in groups.items():
        lead = items[0]
        price = sum(e["price"] for e in items)
        fee = sum(e["fee"] for e in items)
        ref_kind, ref, title = _completed_ref(items, kind)
        given_back = [day for e in items for day in e["refundDays"] or []]
        lessons = several_lessons_text([e for e in items if e["bookingId"]], short=True)
        when_text = lessons or (refund_when_text(lead, given_back) if kind in ("refund", "directRefund") else _event_when_text(lead))
        m = method_or_none(lead["method"])
        for_text = f"For {lessons}" if lessons else completed_camp_text(items, kind, zone, lead.get("sameDaySessions") or 1)
        unrecorded = kind == "outside" and lead["purchaseId"] is not None and price == 0
        sides = _completed_sides(lead, actor)
        for side in sides:
            payer = side == "pay"
            fee_line = fill(LEDGER_COPY["cardFeeLine"], fee=format_money(fee)) if fee > 0 else None
            state, label, cents = _completed_amount(kind, payer, lead, price, fee, fee_line, m)
            built = Row(
                {
                    "id": f"{kind}:{'order' if lead['orderId'] else ref_kind}:{key}:{side}",
                    "kind": ref_kind,
                    "ref": ref,
                    "side": side,
                    "amountCents": cents,
                    "amountText": LEDGER_COPY["notRecorded"] if unrecorded else signed(cents),
                    "person": first_name((lead["providerName"] if payer else lead["payerName"]) or ""),
                    "personFull": (lead["providerName"] if payer else lead["payerName"]) or "",
                    "what": lead["what"] or "",
                    "photoUrl": None,
                    "title": title,
                    "whenText": when_text,
                    "dateText": format_date_time(lead["at"], zone, NO_TIME),
                    "forText": LEDGER_COPY["notInTotals"] if unrecorded else for_text,
                    "at": lead["at"],
                    "state": state,
                    "label": label,
                    "method": m,
                    "remindedText": None,
                    "actions": [],
                    "destination": None,
                    "lessonsLeft": lead["lessonsLeft"] if lead["purchaseId"] else None,
                    "useBy": use_by_day(lead["expiresAt"], lead["providerZone"]) if lead["purchaseId"] else None,
                    "chargeAt": None,
                    "refund": kind in ("refund", "directRefund"),
                    "covers": list(dict.fromkeys(x for e in items if (x := e["bookingId"] or e["registrationId"]))),
                    "childrenText": children_text(completed_people(items)),
                }
            )
            if all_group(items):
                built["group"] = True
            built.counterpart = (lead["providerUserId"] if payer else lead["payerId"]) or ""
            built.counterparts = {(e["providerUserId"] if payer else e["payerId"]) or "" for e in items}
            out.append(built)
    return out
