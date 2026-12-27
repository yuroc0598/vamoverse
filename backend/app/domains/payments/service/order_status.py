from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal, TypedDict
from zoneinfo import ZoneInfo

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.service.names import reader_names
from app.domains.payments.repo.order_status import (
    ORDER_COUNTS_SQL,
    PENDING_PURCHASES_SQL,
    pending_bookings_sql,
    pending_registrations_sql,
)
from app.domains.payments.service.claim_answers import shown_report
from app.domains.payments.service.order_status_logic import (
    actions_of,
    day_start,
    destination_of,
    member_cents,
    mixed_cancel_state,
    pay_later,
)
from app.domains.payments.service.order_status_logic import order_status_label as order_status_label
from app.domains.payments.service.orders import scheduled_charge_at, use_by_day
from app.domains.payments.types import PendingMember
from app.domains.students.repo import blocks as blocks_repo
from app.shared.events_format import camp_days_label, event_date_range, event_days_label
from app.shared.fees import processing_fee_cents
from app.shared.names import first_name, twin_name
from app.shared.pay_methods import method_or_none
from app.shared.time import format_date_time
from app.shared.wording import LEDGER_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import (
        OrderStatus,
        PendingGroups,
        StatusBookingRow,
        StatusGroup,
        StatusPurchaseRow,
        StatusScope,
        StatusTarget,
        StatusViewer,
    )

_NO_TIME: dict[str, Any] = {"hour": None, "minute": None}


class BookingMemberSide(TypedDict):
    role: Literal["pay", "receive"]
    person: str
    personFull: str
    counterpart: str
    early: bool


def _side(role: Literal["pay", "receive"], name: str, counterpart: str, early: bool = False) -> BookingMemberSide:
    return {"role": role, "person": first_name(name), "personFull": name, "counterpart": counterpart, "early": early}


def _booking_member(
    kind: Literal["booking", "registration"],
    raw: StatusBookingRow,
    state: Literal["held", "sent", "failed", "due"],
    when_text: str,
    at: datetime,
    side: BookingMemberSide,
) -> PendingMember:
    return PendingMember(
        kind=kind,
        id=raw["id"],
        orderId=raw["orderId"],
        role=side["role"],
        state=state,
        method=raw["payMethod"],
        cardTiming=raw["cardTiming"],
        baseCents=raw["base"],
        priceCents=raw["price"],
        feeShareCents=raw["feeShare"],
        sentCents=raw["sentCents"],
        sentMethod=raw["sentMethod"],
        heldCents=raw["heldCents"],
        report=shown_report(kind, raw),
        person=side["person"],
        personFull=side["personFull"],
        counterpartUserId=side["counterpart"],
        playerId=raw["playerId"],
        player=raw["player"],
        title=raw["title"],
        whenText=when_text,
        firstDay=raw["firstDay"],
        at=at,
        paymentStatus=raw["paymentStatus"],
        bookingStatus=raw["status"],
        startsAt=raw["startsAt"],
        endsAt=raw["endsAt"],
        cancelWindowHours=raw["cancelWindowHours"],
        providerZone=raw["providerZone"],
        eventTitle=raw["eventTitle"],
        timezone=raw["timezone"],
        sessionId=raw["sessionId"],
        sameDaySessions=raw.get("sameDaySessions") or 0,
        eventId=raw["eventId"],
        orderPayer=raw["orderPayer"],
        bookedByViewer=raw["bookedByViewer"],
        early=side["early"],
        cardOk=raw["cardOk"],
        sentWays=raw["sentWays"],
        accepted=raw["accepted"],
        playerOwes=raw["playerOwes"],
        lastRemindedAt=raw["lastRemindedAt"],
        isGroup=raw["isGroup"],
        packCredits=None,
        isKid=raw["isKid"],
        lessonsLeft=None,
        useBy=None,
        campDays=raw["campDays"],
        billedDays=raw["billedDays"],
        rowDays=raw["rowDays"],
        campStarts=raw["campStarts"],
        lastManualAt=raw["lastManualAt"],
        chargeAt=scheduled_charge_at(
            {
                "plannedAt": raw["plannedAt"],
                "cardSaved": raw["cardSaved"],
                "payMethod": raw["payMethod"],
                "cardTiming": raw["cardTiming"],
                "paymentStatus": raw["paymentStatus"],
                "bookingStatus": raw["status"],
                "startsAt": raw["startsAt"],
                "endsAt": raw["endsAt"],
                "cancelWindowHours": raw["cancelWindowHours"],
            },
            clock.business_now(),
        )
        if kind == "booking"
        else None,
    )


def _purchase_member(
    p: StatusPurchaseRow,
    at: datetime,
    when_text: str,
    role: Literal["pay", "receive"],
    person: str,
    person_full: str,
    counterpart: str,
) -> PendingMember:
    return PendingMember(
        kind="purchase",
        id=p["id"],
        orderId=None,
        role=role,
        state="due",
        method=p["payMethod"],
        cardTiming=None,
        baseCents=p["price"],
        priceCents=p["price"],
        feeShareCents=None,
        sentCents=None,
        sentMethod=None,
        heldCents=0,
        person=person,
        personFull=person_full,
        counterpartUserId=counterpart,
        player=p["ownerName"],
        title=p["pack"],
        whenText=when_text,
        firstDay=None,
        at=at,
        paymentStatus="pending",
        bookingStatus="pending",
        startsAt=at,
        endsAt=None,
        cancelWindowHours=None,
        providerZone=p["providerZone"],
        eventTitle=None,
        timezone=p["providerZone"],
        sessionId=None,
        eventId=None,
        orderPayer=False,
        bookedByViewer=False,
        early=False,
        cardOk=False,
        sentWays=[],
        accepted=[],
        playerOwes=True,
        lastRemindedAt=None,
        isGroup=None,
        packCredits=p["credits"],
        isKid=False,
        lessonsLeft=p["credits"] - p["creditsUsed"],
        useBy=use_by_day(p["expiresAt"], p["providerZone"]),
        campDays=None,
        billedDays=None,
        rowDays=None,
        campStarts=None,
        lastManualAt=None,
        chargeAt=None,
    )


def _purchase_members(purchases: list[StatusPurchaseRow]) -> list[PendingMember]:
    members: list[PendingMember] = []
    for p in purchases:
        at = p["createdAt"]
        when_text = format_date_time(at, p["providerZone"], _NO_TIME)
        if p["asPayer"]:
            members.append(_purchase_member(p, at, when_text, "pay", first_name(p["providerName"] or ""), p["providerName"] or "", p["providerUserId"]))
        if p["asProvider"]:
            members.append(_purchase_member(p, at, when_text, "receive", first_name(p["ownerName"] or ""), p["ownerName"] or "", p["payerUserId"]))
    return members


def _camp_when_text(raw: StatusBookingRow) -> str:
    stamps = [s for s in (raw.get("rowDays") or raw.get("campDays") or []) if s is not None]
    if stamps:
        zone = ZoneInfo(raw["timezone"])
        dates = sorted({s.astimezone(zone).date().isoformat() if isinstance(s, datetime) else str(s)[:10] for s in stamps})
        return camp_days_label(stamps, [s for s in (raw.get("campStarts") or []) if s is not None] or stamps, raw["timezone"]) or event_days_label(dates)
    if raw["firstDay"] and raw["lastDay"]:
        return event_date_range(raw["firstDay"], raw["lastDay"])
    return ""


async def _pending_members(db: Db, actor: StatusViewer, scope: StatusScope | None = None, early: bool = False) -> list[PendingMember]:
    booking_ids = (scope.get("bookingIds") or []) if scope is not None else None
    registration_ids = (scope.get("registrationIds") or []) if scope is not None else None
    bookings = await db.query(pending_bookings_sql(early), [actor["userId"], actor.get("providerId"), booking_ids])
    registrations = await db.query(pending_registrations_sql(early), [actor["userId"], actor.get("providerId"), registration_ids, clock.business_now()])
    members: list[PendingMember] = []

    def add(kind: Literal["booking", "registration"], raw: StatusBookingRow) -> None:
        held = raw["status"] == "held"
        state: Literal["held", "sent", "failed", "due"]
        if held:
            state = "held"
        elif raw["sentAt"]:
            state = "sent"
        elif raw["paymentStatus"] == "failed":
            state = "failed"
        else:
            state = "due"
        at = raw["startsAt"] or day_start(raw["firstDay"])
        when_text = format_date_time(raw["startsAt"], raw["timezone"], _NO_TIME) if raw["startsAt"] else _camp_when_text(raw)
        if raw["asPayer"]:
            members.append(_booking_member(kind, raw, state, when_text, at, _side("pay", raw["providerName"] or "", raw["providerUserId"])))
        if raw["asProvider"] and not held:
            members.append(_booking_member(kind, raw, state, when_text, at, _side("receive", raw["payerName"] or "", raw["payerUserId"])))
        elif raw["asEarly"] and not held:
            members.append(_booking_member(kind, raw, state, when_text, at, _side("receive", raw["payerName"] or "", raw["payerUserId"], True)))

    for r in bookings:
        add("booking", r)
    for r in registrations:
        add("registration", r)
    purchases = await db.query(PENDING_PURCHASES_SQL, [actor["userId"], actor.get("providerId")])
    members.extend(_purchase_members(purchases))
    twins = await reader_names(db, actor["userId"], [m["counterpartUserId"] for m in members])
    for m in members:
        twin = twins.get(m["counterpartUserId"]) or {}
        m["username"] = twin.get("username")
        m["showUsername"] = bool(twin.get("showUsername")) and bool(twin.get("username"))
    return members


async def _order_counts(db: Db, order_ids: list[str]) -> dict[str, dict[str, int]]:
    if not order_ids:
        return {}
    rows = await db.query(ORDER_COUNTS_SQL, [order_ids])
    return {r["orderId"]: {"live": r["live"], "size": r["size"]} for r in rows}


async def _group_status(
    db: Db,
    group: list[PendingMember],
    order_id: str | None,
    order_live: int = 0,
    money: bool = False,
    shared: bool = False,
    open_part: bool = False,
    paths: dict[str, str | None] | None = None,
) -> StatusGroup:
    lead = group[0]
    pay = lead["role"] == "pay"
    state = "due" if lead["state"] == "held" else lead["state"]
    whole = order_id is not None and (money or len(group) > 1)
    order_key = order_id if whole else None
    amount_cents = sum(member_cents(m) for m in group)
    if whole and pay and lead["method"] == "card" and lead["state"] not in ("held", "sent"):
        base = sum(m["baseCents"] for m in group)
        amount_cents = base + processing_fee_cents(base)
    shown = method_or_none((lead["sentMethod"] if lead["sentMethod"] is not None else lead["method"]) if state == "sent" else lead["method"])
    if lead["kind"] == "purchase" and pay:
        pack_n = lead["packCredits"] if lead["packCredits"] is not None else 0
        label = fill(LEDGER_COPY["packWaiting"], coach=lead["person"], lessons=f"{pack_n} lesson{'s' if pack_n != 1 else ''}")
    else:
        label = order_status_label(
            {
                "side": "pay" if pay else "receive",
                "state": state,
                "amountCents": amount_cents,
                "person": twin_name(lead["personFull"], lead.get("username"), lead.get("showUsername", False)),
                "method": (lead["sentMethod"] if lead["sentMethod"] is not None else lead["method"]) if state == "sent" else lead["method"],
                "feeBill": all(m["bookingStatus"] == "late_cancelled" for m in group),
            }
        )
    status: OrderStatus = {
        "ref": order_key if order_key is not None else lead["id"],
        "scope": "order" if whole else lead["kind"],
        "side": "pay" if pay else "receive",
        "state": state,
        "held": lead["state"] == "held",
        "method": shown,
        "amountCents": amount_cents,
        "person": lead["person"],
        "personFull": lead["personFull"],
        "username": lead.get("username"),
        "showUsername": lead.get("showUsername", False),
        "label": label,
        "chargeAt": min((m["chargeAt"] for m in group if m["chargeAt"] is not None), default=None) if all(m["chargeAt"] is not None for m in group) else None,
    }
    actions = actions_of(group, whole, order_live, money, shared, amount_cents, open_part)
    return {
        "status": status,
        "members": group,
        "orderId": order_key if whole else None,
        "actions": actions,
        "destination": None if money and not whole and shared else await destination_of(db, group, whole, order_live, open_part, paths),
    }


async def pending_groups(db: Db, actor: StatusViewer, scope: StatusScope | None = None, *, early: bool | None = None) -> PendingGroups:
    money = early is True
    paths: dict[str, str | None] = {}
    members = await _pending_members(db, actor, scope, money)
    order_ids = list(dict.fromkeys(m["orderId"] for m in members if m["orderId"]))
    counts = await _order_counts(db, order_ids)
    by_order: dict[str, list[PendingMember]] = {}
    single = [m for m in members if not m["orderId"]]
    for m in members:
        if m["orderId"]:
            by_order.setdefault(f"{m['orderId']}:{m['role']}", []).append(m)
    groups: list[StatusGroup] = []
    for m in single:
        groups.append(await _group_status(db, [m], None, 0, paths=paths))
    omitted = 0
    for key, group in by_order.items():
        order_id = key.split(":")[0]
        info = counts.get(order_id, {"live": 0, "size": 0})
        shared = info["size"] > 1
        covers = len(group) == info["live"]
        later = sum(1 for m in group if pay_later(m))
        if covers and later == len(group):
            for m in group:
                groups.append(await _group_status(db, [m], None, info["live"], money, shared, paths=paths))
        elif (
            covers
            and later == 0
            and all(m["state"] == group[0]["state"] and m["method"] == group[0]["method"] for m in group)
            and not (group[0]["state"] == "sent" and mixed_cancel_state(group))
        ):
            groups.append(await _group_status(db, group, order_id if len(group) > 1 or (money and shared) else None, info["live"], money, shared, paths=paths))
        else:
            for m in group:
                groups.append(await _group_status(db, [m], None, info["live"], money, shared, True, paths))
    remind_groups = [g for g in groups if any(a["key"] == "remind" for a in g["actions"])]
    payer_ids = list({m["counterpartUserId"] for g in remind_groups for m in g["members"] if m["role"] == "receive"})
    blocked = {r["payer"] for r in await db.query(blocks_repo.BLOCKED_PAYERS, [actor["userId"], actor.get("providerId"), payer_ids])} if payer_ids else set()
    for g in remind_groups:
        if any(m["counterpartUserId"] in blocked for m in g["members"] if m["role"] == "receive"):
            g["actions"] = [a for a in g["actions"] if a["key"] != "remind"]
    return {"groups": groups, "omitted": omitted}


def group_status_of(groups: list[StatusGroup], target: StatusTarget, side: Literal["pay", "receive"]) -> OrderStatus | None:
    found = next(
        (g for g in groups if g["status"]["side"] == side and any(m["kind"] == target["kind"] and m["id"] == target["id"] for m in g["members"])), None
    )
    return found["status"] if found else None


async def order_status_for(db: Db, actor: StatusViewer, target: StatusTarget, side: Literal["pay", "receive"]) -> OrderStatus | None:
    scope: StatusScope = {"bookingIds": [target["id"]]} if target["kind"] == "booking" else {"registrationIds": [target["id"]]}
    return group_status_of((await pending_groups(db, actor, scope))["groups"], target, side)


async def payer_statuses(db: Db, user_id: str, scope: StatusScope) -> Callable[..., Any]:
    groups = (await pending_groups(db, {"userId": user_id, "providerId": None}, scope))["groups"]

    def lookup(target: StatusTarget) -> OrderStatus | None:
        return group_status_of(groups, target, "pay")

    return lookup
