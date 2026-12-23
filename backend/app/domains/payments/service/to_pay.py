from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.owed import cash_when, due_after_failure
from app.domains.events.service.links import registration_path
from app.domains.payments.repo.to_pay import (
    TO_PAY_CAMPS_SQL,
    TO_PAY_HELD_SQL,
    TO_PAY_LESSONS_SQL,
)
from app.domains.payments.service.orders import players_text
from app.shared.events_format import event_date_range, option_days_text
from app.shared.fees import card_fee_now, processing_fee_cents
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time
from app.shared.wording import PAY_METHOD_LABELS, TO_PAY_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.payments.types import (
        CampPaySqlRow,
        DueInfo,
        GroupedPayRow,
        HeldPaySqlRow,
        LessonPaySqlRow,
        ToPay,
        ToPayItem,
        ToPayRead,
        ToPayRow,
    )


def _pay_how_text(coach: str, method: str | None, failed: bool = False) -> str:
    if failed or method == "card":
        return TO_PAY_COPY["byCard"]
    if method == "cash":
        return fill(TO_PAY_COPY["cash"], coach=first_name(coach))
    if method and method in PAY_METHOD_LABELS:
        return fill(TO_PAY_COPY["by"], coach=first_name(coach), method=PAY_METHOD_LABELS[method])
    return fill(TO_PAY_COPY["plain"], coach=first_name(coach))


def _direct_ways(methods: list[str]) -> list[str]:
    return [m for m in ("venmo", "zelle", "cash") if m in methods]


def _name_or(ways: list[str]) -> str:
    words = ["cash" if m == "cash" else PAY_METHOD_LABELS[m] for m in ways]
    return "".join(words) if len(words) <= 1 else f"{', '.join(words[:-1])} or {words[-1]}"


def _day(at: Instant, time_zone: str) -> str:
    return format_date_time(at, time_zone, {"hour": None, "minute": None})


def _due_text(d: DueInfo, amount_cents: int) -> str:
    cash = d["method"] == "cash" and not d["failed"]
    due = due_after_failure(d["startsAt"] if cash else d["dueAt"], d["failedAt"])
    if clock.ms(due) <= clock.ms(clock.business_now()):
        return fill(TO_PAY_COPY["wasDue"], when=_day(due, d["timeZone"]))
    if cash:
        if d["event"]:
            return fill(TO_PAY_COPY["bringCashCamp"], amount=format_money(amount_cents), when=_day(d["startsAt"], d["timeZone"]))
        return fill(TO_PAY_COPY["bringCash"], amount=format_money(amount_cents), when=cash_when(d["startsAt"], d["timeZone"]))
    return fill(TO_PAY_COPY["payBy"], when=_day(due, d["timeZone"]))


async def family_to_pay(db: Db, user_id: str) -> ToPay | None:
    return (await to_pay_read(db, user_id))["toPay"]


def _held_pay_rows(held: list[HeldPaySqlRow]) -> list[ToPayRow]:
    rows: list[ToPayRow] = [
        {
            "names": first_name(h["playerName"]),
            "self": h["self"],
            "playerId": h["playerId"],
            "managed": h["managed"],
            "coachName": "",
            "note": None,
            "waiting": False,
            "cardFailed": False,
            "feeKind": None,
            "card": None,
            "orCard": None,
            "claim": None,
            "claimCents": 0,
            "orderId": h["orderId"],
            "due": None,
            "dueText": fill(TO_PAY_COPY["heldUntil"], time=format_time(h["until"], h["timezone"]).replace("\u202f", " ")),
            "bookingId": h["bookingId"],
            "registrationId": h["registrationId"],
            "playerName": h["playerName"],
            "title": h["title"],
            "whenText": format_date_time(h["startsAt"], h["timezone"])
            if h["startsAt"]
            else (event_date_range(h["dates"][0], h["dates"][-1]) if h["dates"] else option_days_text(h["dates"] or [], h["label"] or "")),
            "amountCents": h["amountCents"],
            "amountText": format_money(h["amountCents"]),
            "howText": TO_PAY_COPY["byCard"],
            "method": "card",
            "link": booking_path(h["bookingId"]) if h["bookingId"] else registration_path(h["registrationId"] or ""),
        }
        for h in held
        if h["amountCents"] > 0
    ]
    return rows


def _lesson_pay_rows(lessons: list[LessonPaySqlRow]) -> list[ToPayRow]:
    rows: list[ToPayRow] = []
    for row in lessons:
        if not (row["amountCents"] > 0 or row["claimCents"] is not None):
            continue
        ways = _direct_ways(row["acceptedMethods"])
        failed_unclaimed = row["status"] == "failed" and row["claimCents"] is None
        rows.append(
            {
                "names": first_name(row["playerName"]),
                "self": row["self"],
                "playerId": row["playerId"],
                "managed": row["managed"],
                "coachName": first_name(row["coach"]),
                "note": fill(TO_PAY_COPY["notArrived"], coach=first_name(row["coach"])) if row["notArrived"] else None,
                "waiting": row["amountCents"] <= 0,
                "cardFailed": row["status"] == "failed" and row["claimCents"] is None,
                "feeKind": "no_show" if row["state"] == "no_show" else ("late_cancel" if row["state"] == "late_cancelled" else None),
                "orderId": row["orderId"],
                "dueText": None,
                "due": {
                    "method": row["method"],
                    "failed": row["status"] == "failed",
                    "failedAt": row["failedAt"],
                    "dueAt": row["dueAt"],
                    "startsAt": row["startsAt"],
                    "timeZone": row["timezone"],
                    "event": False,
                },
                "card": {"priceCents": row["priceCents"], "feeShareCents": row["feeShareCents"] if row["bookingPurpose"] else None}
                if failed_unclaimed and not ways
                else None,
                "orCard": {"ways": ways, "card": {"priceCents": row["priceCents"], "feeShareCents": row["feeShareCents"] if row["bookingPurpose"] else None}}
                if failed_unclaimed and ways
                else None,
                "claim": first_name(row["coach"]) if row["claimCents"] is not None else None,
                "claimCents": row["claimCents"] if row["claimCents"] is not None else 0,
                "bookingId": row["id"],
                "registrationId": None,
                "playerName": row["playerName"],
                "title": row["title"],
                "whenText": format_date_time(row["startsAt"], row["timezone"]),
                "amountCents": row["amountCents"],
                "amountText": format_money(row["amountCents"]),
                "howText": _pay_how_text(row["coach"], row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else _pay_how_text(row["coach"], row["method"], row["status"] == "failed"),
                "method": (row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else ("card" if row["status"] == "failed" else row["method"]),
                "link": booking_path(row["id"]),
            }
        )
    return rows


def _camp_pay_rows(camps: list[CampPaySqlRow]) -> list[ToPayRow]:
    rows: list[ToPayRow] = []
    for row in camps:
        if not (row["amountCents"] > 0 or row["claimCents"] is not None):
            continue
        ways = _direct_ways(row["acceptedMethods"])
        failed_unclaimed = row["status"] == "failed" and row["claimCents"] is None
        rows.append(
            {
                "names": first_name(row["playerName"]),
                "self": row["self"],
                "playerId": row["playerId"],
                "managed": row["managed"],
                "coachName": first_name(row["coach"]),
                "note": fill(TO_PAY_COPY["notArrived"], coach=first_name(row["coach"])) if row["notArrived"] else None,
                "waiting": row["amountCents"] <= 0,
                "cardFailed": row["status"] == "failed" and row["claimCents"] is None,
                "feeKind": None,
                "orderId": row["orderId"],
                "dueText": None,
                "due": {
                    "method": row["method"],
                    "failed": row["status"] == "failed",
                    "failedAt": None,
                    "dueAt": row["dueAt"],
                    "startsAt": row["firstAt"],
                    "timeZone": row["timezone"],
                    "event": True,
                }
                if row["firstAt"]
                else None,
                "card": {"priceCents": -1, "feeShareCents": None} if failed_unclaimed and not ways else None,
                "orCard": {"ways": ways, "card": None} if failed_unclaimed and ways else None,
                "claim": first_name(row["coach"]) if row["claimCents"] is not None else None,
                "claimCents": row["claimCents"] if row["claimCents"] is not None else 0,
                "bookingId": None,
                "registrationId": row["id"],
                "playerName": row["playerName"],
                "title": f"{row['title']} · {row['label']}",
                "whenText": event_date_range(row["dates"][0], row["dates"][-1]) if row["dates"] else option_days_text(row["dates"], row["label"]),
                "amountCents": row["amountCents"],
                "amountText": format_money(row["amountCents"]),
                "howText": _pay_how_text(row["coach"], row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else _pay_how_text(row["coach"], row["method"], row["status"] == "failed"),
                "method": (row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else ("card" if row["status"] == "failed" else row["method"]),
                "link": registration_path(row["id"]),
            }
        )
    return rows


class _GroupEntry(TypedDict):
    item: GroupedPayRow
    names: list[str]


def _group_pay_rows(rows: list[ToPayRow], reg_members: dict[str, list[str]]) -> list[GroupedPayRow]:
    grouped: list[GroupedPayRow] = []
    by_order: dict[str, _GroupEntry] = {}
    for r in rows:
        key = f"{r['orderId']}:{r['waiting']}" if r["orderId"] else None
        together = by_order.get(key) if key else None
        if together is None:
            entry: _GroupEntry = {
                "item": {
                    **r,
                    "lines": 1,
                    "failedCents": r["amountCents"] if r["card"] else 0,
                    "kids": [] if r["self"] else [r["playerName"]],
                    "playerIds": [r["playerId"]],
                    "allManaged": r["managed"],
                    "kidName": first_name(r["playerName"]),
                },
                "names": [r["playerName"]],
            }
            if key:
                by_order[key] = entry
            if r["registrationId"]:
                reg_members[r["registrationId"]] = [r["registrationId"]]
            grouped.append(entry["item"])
            continue
        item = together["item"]
        if r["registrationId"] and item["registrationId"]:
            reg_members[item["registrationId"]].append(r["registrationId"])
        together["names"].append(r["playerName"])
        if not r["self"]:
            item["kids"].append(r["playerName"])
        item["playerIds"].append(r["playerId"])
        item["allManaged"] = item["allManaged"] and r["managed"]
        item["lines"] += 1
        if r["card"]:
            item["failedCents"] += r["amountCents"]
            if item["card"] is None:
                item["card"] = r["card"]
            item["howText"] = r["howText"]
            item["method"] = r["method"]
            item["due"] = r["due"]
        if r["orCard"]:
            if item["orCard"] is None:
                item["orCard"] = r["orCard"]
            item["due"] = r["due"]
        item["amountCents"] += r["amountCents"]
        item["claimCents"] += r["claimCents"]
        if item["claim"] is None:
            item["claim"] = r["claim"]
        item["playerName"] = players_text(together["names"])
        item["names"] = players_text(together["names"])
        item["waiting"] = item["waiting"] and r["waiting"]
        item["cardFailed"] = item["cardFailed"] or r["cardFailed"]
        if item["note"] is None:
            item["note"] = r["note"]
    return grouped


def _finalize_pay_item(raw: GroupedPayRow, solo: dict[str, str]) -> ToPayItem:
    due = raw["due"]
    card = raw["card"]
    or_card = raw["orCard"]
    claim = raw["claim"]
    claim_cents = raw["claimCents"]
    lines = raw["lines"]
    failed_cents = raw["failedCents"]
    kids = raw["kids"]
    player_ids = raw["playerIds"]
    all_managed = raw["allManaged"]
    kid_name = raw["kidName"]
    if card:
        card_arg = card if card["priceCents"] >= 0 else None
        cents = raw["amountCents"] + (processing_fee_cents(failed_cents) if lines > 1 else card_fee_now(raw["amountCents"], card_arg))
    else:
        cents = raw["amountCents"]
    or_card_total = (cents + (processing_fee_cents(cents) if lines > 1 else card_fee_now(cents, or_card["card"]))) if or_card else 0
    or_card_how = (
        fill(TO_PAY_COPY["orCard"], amount=format_money(cents), ways=_name_or(or_card["ways"]), card=format_money(or_card_total))
        if or_card and not card
        else None
    )
    if all_managed and len(player_ids) == lines and all(pid is not None for pid in player_ids) and len(set(player_ids)) == 1:
        solo[raw["bookingId"] if raw["bookingId"] is not None else (raw["registrationId"] if raw["registrationId"] is not None else "")] = kid_name
    base_how = or_card_how or raw["howText"]
    base_method = or_card["ways"][0] if (or_card_how and or_card) else raw["method"]
    if raw["waiting"]:
        base_how = None
        base_method = None
    waiting_line = fill(TO_PAY_COPY["waitingConfirm"], coach=claim, amount=format_money(claim_cents)) if claim else None
    line = waiting_line if waiting_line is not None else (_due_text(due, cents) if due else raw["dueText"])
    at_court = bool(
        due
        and due["method"] == "cash"
        and not due["failed"]
        and not claim
        and clock.ms(due_after_failure(due["startsAt"], due["failedAt"])) > clock.ms(clock.business_now())
    )
    item: ToPayItem = {
        "orderId": raw["orderId"],
        "dueText": line,
        "bookingId": raw["bookingId"],
        "registrationId": raw["registrationId"],
        "playerName": raw["playerName"],
        "title": raw["title"],
        "whenText": raw["whenText"],
        "amountCents": cents,
        "amountText": format_money(claim_cents if raw["waiting"] else cents),
        "howText": None if (line or "").startswith("Bring ") else base_how,
        "link": raw["link"],
        "method": base_method,
        "names": raw["names"],
        "whose": players_text(kids) if kids else "",
        "atCourt": at_court,
        "coachName": raw["coachName"],
        "note": raw["note"],
        "waiting": raw["waiting"],
        "cardFailed": raw["cardFailed"],
        "feeKind": raw["feeKind"],
    }
    return item


def _pay_items(grouped: list[GroupedPayRow], solo: dict[str, str], reg_members: dict[str, list[str]]) -> ToPayRead:
    items: list[ToPayItem] = []
    for raw in grouped:
        items.append(_finalize_pay_item(raw, solo))
    if not items:
        return {"toPay": None, "solo": solo, "regMembers": reg_members}
    payable = [i for i in items if i["amountCents"] > 0]
    total_cents = sum(i["amountCents"] for i in payable)
    title = (
        fill(TO_PAY_COPY["title"], items=f"{len(payable)} {'item' if len(payable) == 1 else 'items'}", amount=format_money(total_cents))
        if payable
        else TO_PAY_COPY["nothingNow"]
    )
    return {"toPay": {"title": title, "totalCents": total_cents, "count": len(payable), "items": items}, "solo": solo, "regMembers": reg_members}


async def to_pay_read(db: Db, user_id: str) -> ToPayRead:
    solo: dict[str, str] = {}
    reg_members: dict[str, list[str]] = {}
    lessons = await db.query(TO_PAY_LESSONS_SQL, [user_id])
    camps = await db.query(TO_PAY_CAMPS_SQL, [user_id])
    held = await db.query(TO_PAY_HELD_SQL, [user_id, clock.business_now()])
    rows = [*_held_pay_rows(held), *_lesson_pay_rows(lessons), *_camp_pay_rows(camps)]
    grouped = _group_pay_rows(rows, reg_members)
    return _pay_items(grouped, solo, reg_members)
