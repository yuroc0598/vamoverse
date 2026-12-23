from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db
from app.core.text import fill
from app.domains.coaches.repo import todo as repo
from app.domains.coaches.service.profile import provider_time_zone
from app.domains.payments.service.account import money_summary
from app.domains.payments.service.claim_checks import open_claim_checks
from app.domains.payments.service.claims_list import open_claims
from app.domains.payments.service.refunds_due import list_to_refund
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import TODO_COPY

if TYPE_CHECKING:
    from app.domains.coaches.types import ClaimRow, CoachTodo, CoachTodoRow, WaitingRow
    from app.domains.payments.types import ClaimCheckRow, OwedRow, ToRefund

SENT_BY = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def _lower_first(text_value: str) -> str:
    if not text_value:
        return text_value
    units = text_value.encode("utf-16-le")
    return units[:2].decode("utf-16-le", "surrogatepass").lower() + units[2:].decode("utf-16-le", "surrogatepass")


async def coach_todo(db: Db, provider_id: str) -> CoachTodo | None:
    checks, claims, refunds, money, time_zone = await asyncio.gather(
        open_claim_checks(db, provider_id),
        open_claims(db, provider_id),
        list_to_refund(db, provider_id),
        money_summary(db, provider_id),
        provider_time_zone(db, provider_id),
    )
    waiting = await repo.waiting(db, provider_id, clock.business_now())
    rows = [
        *_claim_check_rows(checks),
        *_claim_rows(claims["rows"] if claims else []),
        *_waiting_rows(waiting),
        *_owed_rows(money["owed"], time_zone),
        *_refund_rows(refunds),
    ]
    return {"title": fill(TODO_COPY["title"], n=len(rows)), "rows": rows} if rows else None


def _claim_check_rows(checks: list[ClaimCheckRow]) -> list[CoachTodoRow]:
    return [
        {
            "kind": "claim_check",
            "text": c["text"],
            "actionLabel": TODO_COPY["answer"],
            "href": "/money",
            "bookingId": c.get("bookingId"),
            "registrationId": c.get("registrationId"),
            "sessionId": None,
            "eventId": None,
        }
        for c in checks
    ]


def _claim_rows(rows: list[ClaimRow]) -> list[CoachTodoRow]:
    return [
        {
            "kind": "claim",
            "text": fill(
                TODO_COPY["claimFor"],
                said=f"{c['payerName']} {_lower_first(c['text'])}",
                whose="" if c["payerName"] == c["playerName"] else f"{first_name(c['playerName'])}’s ",
                title=c["title"].partition(" · ")[0],
            ),
            "actionLabel": TODO_COPY["check"],
            "href": "/money",
            "bookingId": c.get("bookingId"),
            "registrationId": c.get("registrationId"),
            "sessionId": c.get("sessionId"),
            "eventId": c.get("eventId"),
        }
        for c in rows
    ]


def _waiting_rows(waiting: list[WaitingRow]) -> list[CoachTodoRow]:
    return [
        {
            "kind": "waiting",
            "text": fill(TODO_COPY["waiting"], name=w["playerName"], title=w["title"]),
            "actionLabel": TODO_COPY["admit"],
            "href": f"/sessions/{text.shown(w['sessionId'])}" if w["sessionId"] else f"/events/{text.shown(w['eventId'])}",
            "bookingId": w.get("bookingId"),
            "registrationId": w.get("registrationId"),
            "sessionId": w.get("sessionId"),
            "eventId": w.get("eventId"),
        }
        for w in waiting
    ]


def _owed_rows(owed: list[OwedRow], time_zone: str) -> list[CoachTodoRow]:
    return [
        {
            "kind": "not_paid",
            "text": fill(
                TODO_COPY["notPaid"],
                name=o["playerName"],
                date=format_date_time(o["startsAt"], time_zone, {"hour": None, "minute": None}),
                amount=format_money(o["amountCents"]),
            ),
            "actionLabel": None,
            "href": "/money",
            "bookingId": o.get("bookingId"),
            "registrationId": None,
            "sessionId": o.get("sessionId"),
            "eventId": None,
        }
        for o in owed
        if not o.get("sentClaim")
    ]


def _refund_rows(refunds: list[ToRefund]) -> list[CoachTodoRow]:
    return [
        {
            "kind": "send_back",
            "text": fill(TODO_COPY["sendBack"], name=first_name(r["payerName"]), amount=format_money(r["amountCents"]), method=SENT_BY[r["method"]]),
            "actionLabel": None,
            "href": "/money",
            "bookingId": r.get("bookingId"),
            "registrationId": r.get("registrationId"),
            "sessionId": None,
            "eventId": None,
        }
        for r in refunds
    ]
