from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.events.service.events import camp_day_view_path
from app.domains.payments.service.orders import players_text
from app.domains.payments.types import DirectRefundShow, DirectRefundView, LedgerRow, StatusAction, StatusActionFull
from app.shared.action_request import action_request
from app.shared.events_format import event_date_range
from app.shared.fees import card_fee_now, processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import method_label, method_or_none
from app.shared.time import format_date_time
from app.shared.wording import LEDGER_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.payments.types import CompletedRow, EventWhen, LedgerEvent, PaidFix, PendingMember, RefundEventRow, StatusGroup

_NO_TIME: dict[str, Any] = {"hour": None, "minute": None}

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


class Row(dict[str, Any]):
    counterpart: str
    counterparts: set[str]


def distinct_person(people: Iterable[str]) -> str | None:
    unique = set(people)
    if len(unique) != 1:
        return None
    (only,) = unique
    return only or None


def sole_counterpart(row: LedgerRow | Row) -> str | None:
    people = getattr(row, "counterparts", None)
    return distinct_person(people) if people is not None else None


def _calendar_day(day: str) -> str:
    year, month, dom = (int(x) for x in day.split("-"))
    parsed = date(year, month, dom)
    return f"{_WEEKDAYS[parsed.weekday()]}, {_MONTHS[month - 1]} {dom}"


def occurrence_date(e: LedgerEvent, fallback: datetime, zone: str) -> str:
    if e["startsAt"] and e["timezone"]:
        return format_date_time(e["startsAt"], e["timezone"], _NO_TIME)
    if e["firstDay"]:
        return _calendar_day(e["firstDay"])
    return format_date_time(fallback, zone, _NO_TIME)


def _signed(cents: int) -> str:
    return f"{'−' if cents < 0 else '+'}{format_money(abs(cents))}"


def all_group(members: list[CompletedRow] | list[PendingMember] | list[RefundEventRow]) -> bool:
    return len(members) > 0 and all(m["isGroup"] is True for m in members)


def fix_actions(fix: PaidFix) -> list[StatusAction]:
    booking = "bookingId" in fix["target"]
    target = dict(fix["target"])
    ns = "bookings" if booking else "events"
    others = [m for m in fix["methods"] if m != fix["current"]]
    out: list[StatusAction] = []
    if others:
        out.append(
            StatusActionFull(
                key="changePaid",
                command=f"{ns}.changePaid",
                input=target,
                request=action_request(f"{ns}.changePaid", target),
                methods=list(others),
            )
        )
    out.append(
        StatusActionFull(
            key="markNotPaid", command=f"{ns}.markNotPaid", input=target, request=action_request(f"{ns}.markNotPaid", target), confirm=fix["notPaidConfirm"]
        )
    )
    return out


def public_row(row: Row) -> LedgerRow:
    out = LedgerRow(
        id=row["id"],
        kind=row["kind"],
        ref=row["ref"],
        side=row["side"],
        amountCents=row["amountCents"],
        amountText=row["amountText"],
        person=row["person"],
        what=row["what"],
        photoUrl=row["photoUrl"],
        title=row["title"],
        whenText=row["whenText"],
        dateText=row["dateText"],
        at=row["at"],
        state=row["state"],
        label=row["label"],
        method=row["method"],
        remindedText=row["remindedText"],
        actions=row["actions"],
        destination=row["destination"],
    )
    if row.get("group"):
        out["group"] = True
    if row.get("messageRef"):
        out["messageRef"] = row["messageRef"]
    return out


def pending_row(group: StatusGroup) -> Row:
    status = group["status"]
    members: list[PendingMember] = group["members"]
    lead = members[0]
    pay = status["side"] == "pay"
    whole = status["scope"] == "order"
    amount_cents = -status["amountCents"] if pay else status["amountCents"]
    names = players_text(list(dict.fromkeys([first_name(m["player"] or "") for m in members]))) if pay or whole else first_name(lead["player"] or "")
    if lead["kind"] == "purchase":
        title = lead["title"]
    elif whole:
        title_text = lead["title"]
        title = f"{title_text.split(' · ')[0]} · {names}"
    else:
        title = f"{lead['title']} · {first_name(lead['player'] or '')}"
    what = lead["title"] if lead["kind"] == "purchase" else (lead["eventTitle"] or "" if lead["kind"] == "registration" else lead["title"])
    reported_cents = sum(m["sentCents"] if m["sentCents"] is not None else m["baseCents"] for m in members)
    fee_cents = 0
    if pay and lead["method"] == "card" and all(m["state"] in ("due", "failed") for m in members):
        if whole:
            fee_cents = processing_fee_cents(sum(m["baseCents"] for m in members))
        else:
            fee_cents = sum(card_fee_now(m["baseCents"], m if m["kind"] == "booking" else None) if m["method"] == "card" else 0 for m in members)
    if not pay and status["state"] == "sent":
        label = fill(LEDGER_COPY["reportedPaid"], person=status["person"], amount=format_money(reported_cents))
    else:
        label = status["label"]
    if fee_cents > 0:
        label += fill(LEDGER_COPY["inclFee"], fee=format_money(fee_cents))
    row = Row(
        {
            "id": f"pending:order:{status['ref']}:{lead['role']}" if whole else f"pending:{lead['kind']}:{lead['id']}:{lead['role']}",
            "kind": status["scope"],
            "ref": status["ref"],
            "side": status["side"],
            "amountCents": amount_cents,
            "amountText": _signed(amount_cents),
            "person": status["person"],
            "what": what,
            "photoUrl": None,
            "title": title,
            "whenText": lead["whenText"],
            "dateText": occurrence_date(lead, lead["at"], lead["providerZone"]),
            "at": lead["at"],
            "state": status["state"],
            "label": label,
            "method": status["method"],
            "remindedText": None,
            "actions": group["actions"],
            "destination": group["destination"],
        }
    )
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


def _direct_refund_row(e: RefundEventRow, view: DirectRefundView, show: DirectRefundShow) -> Row:
    payer = show["side"] == "pay"
    person = first_name((e["providerName"] if payer else e["payerName"]) or "")
    if payer:
        label = fill(LEDGER_COPY["refundedBy"], person=person, amount=format_money(e["price"]))
    elif show["state"] == "due":
        label = fill(LEDGER_COPY["refundTo"], person=person)
    else:
        label = LEDGER_COPY["refunded"]
    amount_cents = e["price"] if payer else -e["price"]
    if payer:
        path = f"/b/{view['ref']}" if view["kind"] == "booking" else f"/r/{view['ref']}"
    elif e["sessionId"]:
        path = f"/sessions/{e['sessionId']}"
    elif e["eventId"]:
        path = view["campPath"] or f"/events/{e['eventId']}"
    else:
        path = None
    built = Row(
        {
            "id": f"directRefund:{e['rowId']}:{show['side']}",
            "kind": view["kind"],
            "ref": view["ref"],
            "side": show["side"],
            "amountCents": amount_cents,
            "amountText": _signed(amount_cents),
            "person": person,
            "what": e["what"] or "",
            "photoUrl": None,
            "title": view["title"],
            "whenText": view["whenText"],
            "dateText": format_date_time(e["sentAt"] if e["sentAt"] is not None else e["createdAt"], view["zone"], _NO_TIME),
            "at": e["sentAt"] if e["sentAt"] is not None else e["createdAt"],
            "state": show["state"],
            "label": label,
            "method": view["method"],
            "remindedText": None,
            "actions": show["actions"],
            "destination": {"kind": "lesson" if view["kind"] == "booking" else "event", "path": path} if path else None,
        }
    )
    if all_group([e]):
        built["group"] = True
    built.counterpart = (e["providerUserId"] if payer else e["payerId"]) or ""
    built.counterparts = {(e["providerUserId"] if payer else e["payerId"]) or ""}
    return built


async def direct_refund_rows(db: Db, events: list[RefundEventRow], actor: Actor, zone: str) -> list[Row]:
    out: list[Row] = []
    for e in events:
        kind = "booking" if e["bookingId"] else "registration"
        ref = e["bookingId"] if e["bookingId"] is not None else e["registrationId"]
        player = first_name(e["player"] or "")
        title = " · ".join([x for x in [e["title"], player] if x])
        when_text = _event_when_text(e)
        m = method_or_none(e["method"])
        camp_path = await camp_day_view_path(db, e["eventId"], clock.business_now()) if e["eventId"] else None
        view: DirectRefundView = {
            "kind": kind,
            "ref": ref,
            "title": title,
            "whenText": when_text,
            "method": m,
            "campPath": camp_path,
            "zone": zone,
        }

        sides: list[Row] = []
        if e["pending"]:
            if e["sentAt"]:
                sides.append(
                    _direct_refund_row(
                        e,
                        view,
                        {
                            "side": "pay",
                            "state": "sent",
                            "actions": [
                                StatusActionFull(
                                    key="gotIt",
                                    command="money.refundGotIt",
                                    input={"refundId": e["rowId"]},
                                    request=action_request("money.refundGotIt", {"refundId": e["rowId"]}),
                                )
                            ],
                        },
                    )
                )
            else:
                cmd = "bookings.refundSent" if kind == "booking" else "events.refundSent"
                sides.append(
                    _direct_refund_row(
                        e,
                        view,
                        {
                            "side": "receive",
                            "state": "due",
                            "actions": [
                                StatusActionFull(
                                    key="iRefunded",
                                    command=cmd,
                                    input={"bookingId" if kind == "booking" else "registrationId": ref, "refundId": e["rowId"]},
                                    request=action_request(cmd, {"bookingId" if kind == "booking" else "registrationId": ref, "refundId": e["rowId"]}),
                                )
                            ],
                        },
                    )
                )
        else:
            if e["providerId"] == actor.get("providerId"):
                sides.append(_direct_refund_row(e, view, {"side": "receive", "state": "refunded", "actions": []}))
            if e["payerId"] == actor["userId"] and not e["needsAck"]:
                sides.append(_direct_refund_row(e, view, {"side": "pay", "state": "refunded", "actions": []}))
        out.extend(sides)
    return out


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
        names = list(dict.fromkeys([first_name(e["player"] or "") for e in items if e["player"]]))
        order_id = next((e["orderId"] for e in items if e["orderId"]), None)
        ref_kind = (
            "order"
            if order_id
            else ("purchase" if lead["purchaseId"] else ("booking" if lead["bookingId"] else ("registration" if lead["registrationId"] else "payment")))
        )
        ref = next(x for x in (order_id, lead["purchaseId"], lead["bookingId"], lead["registrationId"], lead["key"]) if x is not None)
        when_text = _event_when_text(lead)
        title = " · ".join([x for x in [lead["title"] or "", players_text(names) if names and not lead["purchaseId"] else ""] if x])
        m = method_or_none(lead["method"])
        sides = [
            *(["pay"] if lead["payerId"] == actor["userId"] else []),
            *(["receive"] if actor.get("providerId") and lead["providerId"] == actor["providerId"] else []),
        ]
        for side in sides:
            payer = side == "pay"
            if kind == "pay":
                cents = -(price + fee) if payer else price
                state = "paid"
                label = LEDGER_COPY["paidByCard"] if payer else LEDGER_COPY["received"]
            elif kind == "outside":
                cents = -price if payer else price
                state = "paid"
                if payer:
                    label = LEDGER_COPY["paidAtCourt"] if m == "cash" else fill(LEDGER_COPY["paidBy"], method=method_label(lead["method"] or "cash"))
                else:
                    label = LEDGER_COPY["received"]
            else:
                state = "refunded"
                cents = (price + (fee if kind == "refund" else 0)) if payer else -price
                if kind == "refund":
                    label = (
                        fill(LEDGER_COPY["refundedBy"], person=first_name(lead["providerName"] or ""), amount=format_money(cents))
                        if payer
                        else LEDGER_COPY["refunded"]
                    )
                else:
                    label = LEDGER_COPY["refundReceived"] if payer else LEDGER_COPY["refundSent"]
            built = Row(
                {
                    "id": f"{kind}:{ref_kind}:{key}:{side}",
                    "kind": ref_kind,
                    "ref": ref,
                    "side": side,
                    "amountCents": cents,
                    "amountText": _signed(cents),
                    "person": first_name((lead["providerName"] if payer else lead["payerName"]) or ""),
                    "what": lead["what"] or "",
                    "photoUrl": None,
                    "title": title,
                    "whenText": when_text,
                    "dateText": format_date_time(lead["at"], zone, _NO_TIME) if kind in ("pay", "refund") else occurrence_date(lead, lead["at"], zone),
                    "at": lead["at"],
                    "state": state,
                    "label": label,
                    "method": m,
                    "remindedText": None,
                    "actions": [],
                    "destination": None,
                }
            )
            if all_group(items):
                built["group"] = True
            built.counterpart = (lead["providerUserId"] if payer else lead["payerId"]) or ""
            built.counterparts = {(e["providerUserId"] if payer else e["payerId"]) or "" for e in items}
            out.append(built)
    return out
