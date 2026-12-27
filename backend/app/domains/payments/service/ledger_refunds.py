from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.events.service.events import camp_day_view_path
from app.domains.payments.service.camp_day_text import completed_for_text, for_lesson_text
from app.domains.payments.service.ledger_rows import NO_TIME, Row, all_group, children_text, refund_when_text, signed
from app.domains.payments.service.orders import refund_title
from app.domains.payments.types import DirectRefundShow, DirectRefundView, StatusAction
from app.shared.action_request import action_request
from app.shared.format import format_money
from app.shared.names import first_name, twin_name
from app.shared.pay_methods import method_label, method_or_none
from app.shared.time import format_date_time
from app.shared.wording import LEDGER_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, ReaderName
    from app.domains.payments.types import RefundEventRow


def _direct_refund_row(e: RefundEventRow, view: DirectRefundView, show: DirectRefundShow) -> Row:
    payer = show["side"] == "pay"
    person = first_name((e["providerName"] if payer else e["payerName"]) or "")
    if payer:
        if show["state"] == "sent":
            label = fill(LEDGER_COPY["sentBy"], person=person, amount=format_money(e["price"]))
        elif show["state"] == "due":
            label = fill(LEDGER_COPY["stillToSend"], person=person)
        else:
            label = LEDGER_COPY["refunded"]
    elif show["state"] == "due":
        label = LEDGER_COPY["refundTo"]
    else:
        label = LEDGER_COPY["refunded"]
    amount_cents = e["price"] if payer else -e["price"]
    moved = e["sentAt"] if e["sentAt"] is not None else e["createdAt"]
    for_text = (
        for_lesson_text(e["startsAt"], e["timezone"], moved, view["zone"], e.get("sameDaySessions") or 1)
        if not e["registrationId"] and e["startsAt"]
        else completed_for_text(
            kind="registration" if e["registrationId"] else "lesson",
            camp_days=e["refundDays"],
            starts_at=e["startsAt"],
            timezone=e["timezone"],
            at=moved,
            zone=view["zone"],
            refund=True,
            camp_starts=e["campStarts"],
        )
    )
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
            "amountText": signed(amount_cents),
            "person": person,
            "personFull": (e["providerName"] if payer else e["payerName"]) or "",
            "what": e["what"] or "",
            "photoUrl": None,
            "title": view["title"],
            "whenText": view["whenText"],
            "dateText": format_date_time(e["sentAt"] if e["sentAt"] is not None else e["createdAt"], view["zone"], NO_TIME),
            "forText": for_text,
            "at": e["sentAt"] if e["sentAt"] is not None else e["createdAt"],
            "state": show["state"],
            "label": label,
            "method": view["method"],
            "remindedText": None,
            "actions": show["actions"],
            "destination": {"kind": "lesson" if view["kind"] == "booking" else "event", "path": path} if path else None,
            "lessonsLeft": None,
            "useBy": None,
            "chargeAt": None,
            "sessionKind": e["sessionKind"],
            "refund": True,
            "covers": [view["ref"]],
            "childrenText": children_text([(first_name(e["player"] or ""), bool(e["isKid"]))]),
        }
    )
    if all_group([e]):
        built["group"] = True
    built.counterpart = (e["providerUserId"] if payer else e["payerId"]) or ""
    built.counterparts = {(e["providerUserId"] if payer else e["payerId"]) or ""}
    return built


def _irefunded_action(cmd: str, kind: str, ref: str | None, row_id: str, ask: str) -> StatusAction:
    key = "bookingId" if kind == "booking" else "registrationId"
    return StatusAction(
        key="iRefunded", command=cmd, input={key: ref, "refundId": row_id}, request=action_request(cmd, {key: ref, "refundId": row_id}), confirm=ask
    )


async def direct_refund_rows(db: Db, events: list[RefundEventRow], actor: Actor, zone: str, twins: dict[str, ReaderName]) -> list[Row]:
    out: list[Row] = []
    for e in events:
        kind = "booking" if e["bookingId"] else "registration"
        ref = e["bookingId"] if e["bookingId"] is not None else e["registrationId"]
        player = first_name(e["player"] or "")
        twin = twins.get(e["payerId"] or "") or {}
        payer_name = twin_name(e["payerName"] or "", twin.get("username"), bool(twin.get("showUsername")) and bool(twin.get("username")))
        title = refund_title(e["what"] or e["title"] or "", [(player, bool(e["isKid"]))])
        when_text = refund_when_text(e)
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
                                StatusAction(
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
                how = " in cash" if m == "cash" else (f" by {method_label(m)}" if m else "")
                ask = fill(LEDGER_COPY["recordRefund"], amount=format_money(e["price"]), person=payer_name, how=how)
                if e["providerId"] == actor.get("providerId"):
                    sides.append(
                        _direct_refund_row(
                            e,
                            view,
                            {"side": "receive", "state": "due", "actions": [_irefunded_action(cmd, kind, ref, e["rowId"], ask)]},
                        )
                    )
                if e["payerId"] == actor["userId"]:
                    sides.append(_direct_refund_row(e, view, {"side": "pay", "state": "due", "actions": []}))
        else:
            if e["providerId"] == actor.get("providerId"):
                sides.append(_direct_refund_row(e, view, {"side": "receive", "state": "refunded", "actions": []}))
            if e["payerId"] == actor["userId"] and not e["needsAck"]:
                sides.append(_direct_refund_row(e, view, {"side": "pay", "state": "refunded", "actions": []}))
        out.extend(sides)
    return out
