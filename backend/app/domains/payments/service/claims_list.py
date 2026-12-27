from typing import Any

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.service.owed import who_text
from app.domains.payments.repo.claims_list import CLAIM_CAMPS_SQL, CLAIM_LESSONS_SQL
from app.domains.payments.service.orders import players_text
from app.domains.payments.service.paid_fix import mark_paid_ways_for
from app.shared.events_format import event_bill_title, event_date_range, lesson_days_text
from app.shared.format import (
    format_money,
    lesson_what,
    mark_paid_confirm,
)
from app.shared.names import each_person
from app.shared.time import format_date_time
from app.shared.wording import CLAIMS_COPY, PAY_METHOD_LABELS


async def open_claims(db: Db, provider_id: str) -> dict[str, Any] | None:
    read = await read_claims(db, provider_id)
    if not read:
        return None
    return {
        "title": read["title"],
        "rows": [{k: v for k, v in row.items() if k not in ("sentMethod", "payerLabel", "payerIsPlayer", "sentAt")} for row in read["rows"]],
    }


async def read_claims(db: Db, provider_id: str) -> dict[str, Any] | None:
    lessons = await db.query(CLAIM_LESSONS_SQL, [provider_id])
    camps = await db.query(CLAIM_CAMPS_SQL, [provider_id])
    rows: list[dict[str, Any]] = [
        {
            "orderId": row["orderId"],
            "sentAt": row["sentAt"],
            "sentMethod": row["method"],
            "payerLabel": row["payerLabel"],
            "payerIsPlayer": row["payerIsPlayer"],
            "people": [(row["playerId"], row["playerName"])],
            "lessons": [(row["startsAt"], False)],
            "zone": row["timezone"],
            "bookingIds": [row["id"]],
            "registrationIds": [],
            "bookingId": row["id"],
            "registrationId": None,
            "sessionId": row["sessionId"],
            "eventId": None,
            "playerName": row["playerName"],
            "photoUrl": row["photoUrl"],
            "payerName": row["payerName"] if row["payerName"] is not None else row["playerName"],
            "whoText": who_text(row["playerName"], row["payerName"]),
            "title": row["title"],
            "whenText": format_date_time(row["startsAt"], row["timezone"], {"hour": None, "minute": None}),
            "text": _said(row["cents"], row["method"]),
            "amountCents": row["cents"],
            "owedCents": row["owedCents"],
            "markPaidConfirm": mark_paid_confirm(row["playerName"], row["cents"], lesson_what(row["title"], row["startsAt"], row["timezone"])),
            "markPaidMethods": mark_paid_ways_for(row["methods"], False, row["method"]),
            "markPaidMethod": next((m for m in mark_paid_ways_for(row["methods"], False, row["method"]) if m == row["method"]), None),
        }
        for row in lessons
    ] + [
        {
            "orderId": row["orderId"],
            "sentAt": row["sentAt"],
            "sentMethod": row["method"],
            "payerLabel": row["payerLabel"],
            "payerIsPlayer": row["payerIsPlayer"],
            "people": [(row["playerId"], row["playerName"])],
            "lessons": [],
            "zone": None,
            "bookingIds": [],
            "registrationIds": [row["id"]],
            "bookingId": None,
            "registrationId": row["id"],
            "sessionId": None,
            "eventId": row["eventId"],
            "playerName": row["playerName"],
            "photoUrl": row["photoUrl"],
            "payerName": row["payerName"] if row["payerName"] is not None else row["playerName"],
            "whoText": who_text(row["playerName"], row["payerName"]),
            "title": event_bill_title(row["title"], row["label"], row["kind"]),
            "whenText": event_date_range(row["startDate"], row["endDate"]) if row["startDate"] and row["endDate"] else "",
            "text": _said(row["cents"], row["method"]),
            "amountCents": row["cents"],
            "owedCents": row["owedCents"],
            "markPaidConfirm": mark_paid_confirm(row["playerName"], row["cents"], row["title"]),
            "markPaidMethods": mark_paid_ways_for(row["methods"], False, row["method"]),
            "markPaidMethod": next((m for m in mark_paid_ways_for(row["methods"], False, row["method"]) if m == row["method"]), None),
        }
        for row in camps
    ]
    merged = _merge_orders(rows)
    return {"title": fill(CLAIMS_COPY["title"], n=str(len(merged))), "rows": merged} if merged else None


def _said(cents: int, method: str) -> str:
    return fill(CLAIMS_COPY["says"], amount=format_money(cents), method=PAY_METHOD_LABELS.get(method, method))


def _merge_orders(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen: dict[str, dict[str, Any]] = {}
    for row in rows:
        sent_at = row.pop("sentAt")
        key = f"{row['orderId']}:{clock.ms(sent_at)}" if row["orderId"] else None
        into = seen.get(key) if key else None
        if into is None:
            fresh = dict(row)
            fresh["orderId"] = None
            if key:
                seen[key] = fresh
            out.append(fresh)
            continue
        into["orderId"] = row["orderId"]
        into["people"].extend(row["people"])
        into["lessons"].extend(row["lessons"])
        into["bookingIds"].extend(row["bookingIds"])
        into["registrationIds"].extend(row["registrationIds"])
        into["amountCents"] += row["amountCents"]
        into["owedCents"] += row["owedCents"]
        into["payerIsPlayer"] = into["payerIsPlayer"] and row["payerIsPlayer"]
    for row in out:
        people, lessons, zone = each_person(row.pop("people")), row.pop("lessons"), row.pop("zone")
        if not row["orderId"]:
            continue
        row["playerName"] = players_text(people)
        row["whoText"] = who_text(row["playerName"], None if row["payerName"] == people[0] else row["payerName"])
        if len({at for at, _ in lessons}) > 1:
            row["whenText"] = lesson_days_text(lessons, zone, short=True)
        row["text"] = _said(row["amountCents"], row["sentMethod"])
        row["markPaidConfirm"] = mark_paid_confirm(row["playerName"], row["amountCents"], row["title"])
        row["bookingId"] = None
        row["registrationId"] = None
    return out
