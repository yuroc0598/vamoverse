from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.service.names import reader_names
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.owed import due_after_failure
from app.domains.events.service.links import registration_path
from app.domains.payments.repo.to_pay import (
    TO_PAY_CAMPS_SQL,
    TO_PAY_HELD_SQL,
    TO_PAY_LESSONS_SQL,
)
from app.domains.payments.service.orders import players_text
from app.domains.payments.service.to_pay_scheduled import charge_at_for, scheduled_pay_row
from app.domains.payments.service.to_pay_text import apply_earlier_due, direct_ways, due_text, name_or, pay_how_text, pay_section_title, refund_dues
from app.shared.due_day import due_day
from app.shared.events_format import event_bill_title, event_days_label, option_days_text
from app.shared.fees import card_fee_now, processing_fee_cents
from app.shared.format import format_money
from app.shared.names import each_person, first_name
from app.shared.time import format_date_time, format_time
from app.shared.wording import HOLD_COPY, TO_PAY_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import ReaderName
    from app.domains.payments.types import CampPaySqlRow, GroupedPayRow, HeldPaySqlRow, LessonPaySqlRow, ToPay, ToPayItem, ToPayRead, ToPayRow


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
            "note": HOLD_COPY["nothingCharged"] if h["cardSetup"] else None,
            "waiting": False,
            "held": True,
            "cardSetup": h["cardSetup"],
            "cardFailed": False,
            "feeKind": None,
            "card": None,
            "orCard": None,
            "claim": None,
            "claimCents": 0,
            "orderId": h["orderId"],
            "due": None,
            "dueText": fill(
                TO_PAY_COPY["spotHeldUntil"] if h["cardSetup"] else TO_PAY_COPY["heldUntil"], time=format_time(h["until"], h["timezone"]).replace("\u202f", " ")
            ),
            "bookingId": h["bookingId"],
            "registrationId": h["registrationId"],
            "playerName": h["playerName"],
            "title": h["title"],
            "whenText": format_date_time(h["startsAt"], h["timezone"])
            if h["startsAt"]
            else (event_days_label(h["dates"]) if h["dates"] else option_days_text(h["dates"] or [], h["label"] or "")),
            "amountCents": h["amountCents"],
            "amountText": format_money(h["amountCents"]),
            "howText": TO_PAY_COPY["byCard"],
            "method": "card",
            "link": booking_path(h["bookingId"]) if h["bookingId"] else registration_path(h["registrationId"] or ""),
            "acceptedMethods": h["acceptedMethods"],
            "dueAt": h["until"],
            "scheduled": False,
            "chargeAt": None,
            "timeZone": h["timezone"],
        }
        for h in held
        if h["amountCents"] > 0 or h["cardSetup"]
    ]
    return rows


def _lesson_pay_rows(lessons: list[LessonPaySqlRow], twins: dict[str, ReaderName]) -> tuple[list[ToPayRow], int]:
    rows: list[ToPayRow] = []
    scheduled = 0
    now = clock.business_now()
    for row in lessons:
        charge_at = charge_at_for(row, now)
        if charge_at is not None and row["claimCents"] is None:
            made, total = scheduled_pay_row(row, charge_at, twins)
            scheduled += total
            rows.append(made)
            continue
        if not (row["amountCents"] > 0 or row["claimCents"] is not None):
            continue
        ways = direct_ways(row["acceptedMethods"])
        failed_unclaimed = row["status"] == "failed" and row["claimCents"] is None
        due_at = row["dueAt"]
        if row["status"] != "failed" and row["failedAt"] is None:
            due_at = due_day(due_at, row["owedSince"], row["timezone"], row["startsAt"] if row["method"] == "cash" else None)
        twin = twins.get(row["coachUserId"]) or {}
        rows.append(
            {
                "names": first_name(row["playerName"]),
                "self": row["self"],
                "playerId": row["playerId"],
                "managed": row["managed"],
                "coachName": first_name(row["coach"]),
                "coachUsername": twin.get("username"),
                "showUsername": bool(twin.get("showUsername")) and bool(twin.get("username")),
                "note": fill(TO_PAY_COPY["notArrived"], coach=first_name(row["coach"])) if row["notArrived"] else None,
                "waiting": row["amountCents"] <= 0,
                "held": False,
                "cardSetup": False,
                "cardFailed": row["status"] == "failed" and row["claimCents"] is None,
                "feeKind": "no_show" if row["state"] == "no_show" else ("late_cancel" if row["state"] == "late_cancelled" else None),
                "orderId": row["orderId"],
                "dueText": None,
                "due": {
                    "method": row["method"],
                    "failed": row["status"] == "failed",
                    "failedAt": row["failedAt"],
                    "dueAt": due_at,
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
                "howText": pay_how_text(row["coach"], row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else pay_how_text(row["coach"], row["method"], row["status"] == "failed"),
                "method": (row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else ("card" if row["status"] == "failed" else row["method"]),
                "link": booking_path(row["id"]),
                "acceptedMethods": row["acceptedMethods"],
                "dueAt": due_at,
                "scheduled": False,
                "chargeAt": None,
                "timeZone": row["timezone"],
            }
        )
    return rows, scheduled


def _camp_pay_rows(camps: list[CampPaySqlRow], twins: dict[str, ReaderName]) -> list[ToPayRow]:
    rows: list[ToPayRow] = []
    for row in camps:
        if not (row["amountCents"] > 0 or row["claimCents"] is not None):
            continue
        ways = direct_ways(row["acceptedMethods"])
        failed_unclaimed = row["status"] == "failed" and row["claimCents"] is None
        twin = twins.get(row["coachUserId"]) or {}
        rows.append(
            {
                "names": first_name(row["playerName"]),
                "self": row["self"],
                "playerId": row["playerId"],
                "managed": row["managed"],
                "coachName": first_name(row["coach"]),
                "coachUsername": twin.get("username"),
                "showUsername": bool(twin.get("showUsername")) and bool(twin.get("username")),
                "note": fill(TO_PAY_COPY["notArrived"], coach=first_name(row["coach"])) if row["notArrived"] else None,
                "waiting": row["amountCents"] <= 0,
                "held": False,
                "cardSetup": False,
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
                "title": event_bill_title(row["title"], row["label"], row["kind"]),
                "whenText": event_days_label(row["dates"]) if row["dates"] else option_days_text(row["dates"], row["label"]),
                "amountCents": row["amountCents"],
                "amountText": format_money(row["amountCents"]),
                "howText": pay_how_text(row["coach"], row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else pay_how_text(row["coach"], row["method"], row["status"] == "failed"),
                "method": (row["sentMethod"] if row["sentMethod"] is not None else row["method"])
                if row["claimCents"] is not None
                else ("card" if row["status"] == "failed" else row["method"]),
                "link": registration_path(row["id"]),
                "acceptedMethods": row["acceptedMethods"],
                "dueAt": row["dueAt"],
                "scheduled": False,
                "chargeAt": None,
                "timeZone": row["timezone"],
            }
        )
    return rows


class _GroupEntry(TypedDict):
    item: GroupedPayRow
    people: list[tuple[str | None, str]]


def _group_pay_rows(rows: list[ToPayRow], reg_members: dict[str, list[str]]) -> list[GroupedPayRow]:
    grouped: list[GroupedPayRow] = []
    by_order: dict[str, _GroupEntry] = {}
    for r in rows:
        key = f"{r['orderId']}:{r['waiting']}" if r["orderId"] and not r["scheduled"] and not r["cardSetup"] else None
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
                "people": [(r["playerId"], r["playerName"])],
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
        together["people"].append((r["playerId"], r["playerName"]))
        if not r["self"] and r["playerId"] not in item["playerIds"]:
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
        apply_earlier_due(item, r)
        item["amountCents"] += r["amountCents"]
        item["claimCents"] += r["claimCents"]
        if item["claim"] is None:
            item["claim"] = r["claim"]
        item["playerName"] = item["names"] = players_text(each_person(together["people"]))
        item["waiting"] = item["waiting"] and r["waiting"]
        item["acceptedMethods"] = [m for m in item["acceptedMethods"] if m in r["acceptedMethods"]]
        item["held"] = item["held"] and r["held"]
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
        fill(TO_PAY_COPY["orCard"], amount=format_money(cents), ways=name_or(or_card["ways"]), card=format_money(or_card_total))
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
    line = waiting_line if waiting_line is not None else (due_text(due, cents) if due else raw["dueText"])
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
        "coachUsername": raw.get("coachUsername"),
        "showUsername": raw.get("showUsername", False),
        "note": raw["note"],
        "waiting": raw["waiting"],
        "cardFailed": raw["cardFailed"],
        "feeKind": raw["feeKind"],
        "reported": claim is not None,
        "held": raw["held"],
        "cardSetup": raw["cardSetup"],
        "acceptedMethods": raw["acceptedMethods"],
        "dueAt": raw["dueAt"],
        "scheduled": raw["scheduled"],
        "chargeAt": raw["chargeAt"],
        "timeZone": raw["timeZone"],
    }
    return item


def _pay_items(grouped: list[GroupedPayRow], solo: dict[str, str], reg_members: dict[str, list[str]], scheduled_cents: int = 0) -> ToPayRead:
    items: list[ToPayItem] = []
    for raw in grouped:
        items.append(_finalize_pay_item(raw, solo))
    if not items and not scheduled_cents:
        return {"toPay": None, "solo": solo, "regMembers": reg_members}
    payable = [i for i in items if i["amountCents"] > 0 and not i["scheduled"]]
    total_cents = sum(i["amountCents"] for i in payable)
    return {
        "toPay": {
            "title": pay_section_title(len(payable), total_cents, scheduled_cents),
            "totalCents": total_cents,
            "count": len(payable),
            "scheduledCents": scheduled_cents,
            "items": items,
        },
        "solo": solo,
        "regMembers": reg_members,
    }


async def to_pay_read(db: Db, user_id: str) -> ToPayRead:
    solo: dict[str, str] = {}
    reg_members: dict[str, list[str]] = {}
    lessons = await db.query(TO_PAY_LESSONS_SQL, [user_id])
    camps = await db.query(TO_PAY_CAMPS_SQL, [user_id])
    held = await db.query(TO_PAY_HELD_SQL, [user_id, clock.business_now()])
    coach_ids = list(dict.fromkeys([r["coachUserId"] for r in [*lessons, *camps]]))
    twins = await reader_names(db, user_id, coach_ids) if coach_ids else {}
    lesson_rows, scheduled = _lesson_pay_rows(lessons, twins)
    rows = [*_held_pay_rows(held), *lesson_rows, *_camp_pay_rows(camps, twins)]
    await refund_dues(db, rows)
    grouped = _group_pay_rows(rows, reg_members)
    return _pay_items(grouped, solo, reg_members, scheduled)
