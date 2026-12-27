from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.events.service.events import camp_day_view_path
from app.domains.payments.service.camp_day_text import camp_days_text, confirm_day
from app.domains.payments.service.claim_answers import back_next_text, recorded_text
from app.domains.payments.service.order_payment_snapshot import order_payment_snapshot
from app.domains.payments.service.orders import got_it_confirm, got_it_what, group_people, group_title, remind_confirm
from app.domains.payments.service.paid_fix import mark_paid_ways_for, outside_methods
from app.domains.payments.service.reminder_rule import manual_reminder_open
from app.domains.payments.types import ActionKey, StatusAction
from app.shared.action_request import action_request
from app.shared.fees import card_fee_now
from app.shared.format import format_money
from app.shared.names import twin_name
from app.shared.pay_methods import method_label
from app.shared.wording import LEDGER_COPY, PAY_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.payments.types import OutsideMethod, PaidFix, PendingMember, StatusDestination, StatusLabel


def day_start(first_day: str | None) -> datetime:
    day_text = first_day or "1970-01-01"
    year, month, day = (int(x) for x in day_text.split("-"))
    return datetime(year, month, day, tzinfo=UTC)


def _payer(lead: PendingMember) -> str:
    return twin_name(lead["personFull"], lead.get("username"), lead.get("showUsername", False))


def pay_later(m: PendingMember) -> bool:
    if m["state"] == "held":
        return m["heldCents"] <= 0
    return m["method"] == "card" and m["cardTiming"] in ("after_session", "day_before")


def member_cents(m: PendingMember) -> int:
    if m["role"] == "receive":
        return m["sentCents"] if m["state"] == "sent" and m["sentCents"] is not None else m["baseCents"]
    if m["state"] == "held":
        return m["heldCents"]
    if m["state"] == "sent":
        return m["sentCents"] if m["sentCents"] is not None else m["baseCents"]
    if m["method"] != "card":
        return m["baseCents"]
    fee = (
        card_fee_now(m["baseCents"], {"priceCents": m["priceCents"], "feeShareCents": m["feeShareCents"]})
        if m["kind"] == "booking"
        else card_fee_now(m["baseCents"])
    )
    return m["baseCents"] + fee


def _card_trouble(m: PendingMember) -> bool:
    return m["paymentStatus"] == "failed" or (m["method"] == "card" and m["startsAt"] is not None and clock.ms(m["startsAt"]) <= clock.ms(clock.business_now()))


def _can_remind_now(m: PendingMember) -> bool:
    if m["state"] == "held" or m["bookingStatus"] == "cancelled" or m["baseCents"] <= 0:
        return False
    if not m["playerOwes"]:
        return False
    if not manual_reminder_open(m["lastManualAt"]):
        return False
    if m["method"] != "cash" or m["kind"] != "booking":
        return True
    return m["startsAt"] is None or clock.ms(m["startsAt"]) <= clock.ms(clock.business_now())


def _confined_to(group: list[PendingMember], whole: bool, order_live: int, open_part: bool = False) -> bool:
    return whole or not group[0]["orderId"] or order_live == 1 or (open_part and len(group) == 1)


def _method_change_options(lead: PendingMember, whole: bool) -> list[OutsideMethod]:
    if whole or lead["orderId"] or lead["kind"] != "booking" or lead["state"] == "sent" or not lead["method"] or lead["method"] == "card":
        return []
    if lead["bookingStatus"] not in ("confirmed", "attended", "no_show", "late_cancelled"):
        return []
    if lead["method"] in lead["accepted"] or lead["paymentStatus"] not in ("due", "failed") or lead["baseCents"] <= 0:
        return []
    return outside_methods(lead["accepted"])


def _offer(key: ActionKey, command: str, target: Mapping[str, str | bool | list[str]], **extra: Any) -> StatusAction:
    return StatusAction(key=key, command=command, input=dict(target), request=action_request(command, target), **extra)


def _held_actions_of(group: list[PendingMember], whole: bool) -> list[StatusAction]:
    lead = group[0]
    if lead["role"] != "pay" or whole or len(group) != 1 or lead["orderId"]:
        return []
    target = {"bookingId": lead["id"]} if lead["kind"] == "booking" else {"registrationId": lead["id"]}
    checkout = "bookings.checkout" if lead["kind"] == "booking" else "events.checkout"
    out: list[StatusAction] = [_offer("checkout", checkout, target)]
    if lead["bookedByViewer"]:
        out.append(_offer("letGo", "checkout.letGo", target))
    return out


def group_when_text(group: list[PendingMember]) -> str | None:
    seen = list(dict.fromkeys(m["whenText"] for m in group if m["whenText"]))
    if len(seen) < 2:
        return seen[0] if seen else None
    days = sorted({clock.ms(day): day for m in group for day in (m["rowDays"] or m["campDays"] or [])}.items())
    return camp_days_text([day for _, day in days], group[0]["timezone"], group[0]["campStarts"]) if days else ", ".join(seen)


def _asked_days(member: PendingMember) -> list[Instant]:
    return (member["billedDays"] if member["state"] == "sent" else member["rowDays"]) or []


def _single_got_it_confirm(lead: PendingMember, people: list[tuple[str, bool]]) -> str:
    method = lead["sentMethod"] if lead["sentMethod"] is not None else lead["method"]
    what = got_it_what(lead["kind"], lead["title"], lead["eventTitle"], people)
    if lead["kind"] == "registration":
        days = _asked_days(lead)
        day = camp_days_text(days, lead["timezone"], lead["campStarts"]) if days else None
    else:
        day = confirm_day(lead["startsAt"], lead["providerZone"]) if lead["startsAt"] else None
    return got_it_confirm(_payer(lead), member_cents(lead), method, what, day) + (cancel_back_text([lead]) or "")


def _member_cancelled(m: PendingMember) -> bool:
    if m["kind"] == "registration":
        billed = m["billedDays"] or []
        kept = m["campDays"] or []
        return m["bookingStatus"] in ("cancelled", "late_cancelled") or len(kept) < len(billed) or (m["sentCents"] or 0) > m["baseCents"]
    return m["bookingStatus"] in ("cancelled", "late_cancelled")


def _kept_owed(m: PendingMember) -> int:
    return 0 if m["bookingStatus"] == "cancelled" else m["baseCents"]


def _goes_back(m: PendingMember) -> int:
    back = m["report"]["backCents"] if "report" in m else None
    return back if back is not None else max(0, (m["sentCents"] or 0) - _kept_owed(m))


def shown_questions(group: list[PendingMember]) -> dict[str, list[str]]:
    return {"shown": [m["report"]["question"] for m in group if "report" in m and m["report"]["question"]]}


def cancel_back_text(group: list[PendingMember]) -> str | None:
    members = [m for m in group if m["kind"] in ("booking", "registration") and m["role"] == "receive"]
    recorded = recorded_text(sum(m["sentCents"] or 0 for m in members), [m["report"] for m in members if "report" in m])
    back = sum(_goes_back(m) for m in members)
    if back <= 0 or not any(_member_cancelled(m) for m in members):
        return recorded or None
    return recorded + back_next_text(back, all(_kept_owed(m) <= 0 for m in members))


def needs_claim_answer(group: list[PendingMember]) -> bool:
    return any(m["kind"] in ("booking", "registration") and m["role"] == "receive" and _member_cancelled(m) for m in group)


def mixed_cancel_state(group: list[PendingMember]) -> bool:
    flags = {_member_cancelled(m) for m in group if m["kind"] in ("booking", "registration")}
    return len(flags) > 1


def _receive_confirm(
    group: list[PendingMember], whole: bool, money: bool, amount_cents: int, lead: PendingMember, people: list[tuple[str, bool]], pinned: bool
) -> str | None:
    claimed_cents = sum(member_cents(m) for m in group)
    if pinned and amount_cents != claimed_cents and not (lead["state"] == "sent" and needs_claim_answer(group)):
        return f"Mark the whole order paid ({format_money(amount_cents)})?"
    if not whole:
        return _single_got_it_confirm(lead, people)
    methods = {m["sentMethod"] if m["sentMethod"] is not None else m["method"] for m in group}
    method = None if pinned and lead["state"] != "sent" else (next(iter(methods)) if len(methods) == 1 else None)
    what = got_it_what(lead["kind"], lead["title"], lead["eventTitle"], people)
    if lead["kind"] == "registration":
        seen: dict[int, Any] = {}
        for m in group:
            for d in _asked_days(m):
                seen[clock.ms(d if isinstance(d, datetime) else datetime.fromisoformat(d))] = d
        days = [seen[k] for k in sorted(seen)]
        camp = [c for m in group for c in m["campStarts"] or []]
        day = camp_days_text(days, lead["timezone"], camp) if days else None
    else:
        day = None
    return got_it_confirm(_payer(lead), amount_cents, method, what, day) + (cancel_back_text(group) or "")


def actions_of(
    group: list[PendingMember], whole: bool, order_live: int, money: bool, shared: bool, amount_cents: int, open_part: bool = False
) -> list[StatusAction]:
    lead = group[0]
    if lead["state"] != "sent" and all(m["chargeAt"] is not None for m in group):
        return []
    if lead["kind"] == "purchase":
        if lead["role"] != "receive":
            return []
        target = {"purchaseId": lead["id"]}
        return [
            _offer("gotIt", "packages.markPaid", target, confirm=got_it_confirm(_payer(lead), member_cents(lead), lead["method"], lead["title"], None)),
            _offer("notReceived", "packages.markNotReceived", target, confirm=fill(PAY_COPY["notReceivedConfirm"], player=lead["player"])),
        ]
    if money and not whole and shared and not open_part:
        return []
    if lead["state"] == "held":
        return _held_actions_of(group, whole)
    if not _confined_to(group, whole, order_live, open_part):
        return []
    order_key = lead["orderId"] if whole else None
    target = {"orderId": order_key} if order_key is not None else ({"bookingId": lead["id"]} if lead["kind"] == "booking" else {"registrationId": lead["id"]})
    ns = "orders" if order_key is not None else ("bookings" if lead["kind"] == "booking" else "events")
    out: list[StatusAction] = []
    if lead["role"] == "pay":
        if lead["state"] == "sent":
            return []
        if whole and not all(m["orderPayer"] for m in group):
            return []
        pay_command = f"{ns}.payByCard" if whole else f"{ns}.payBalance"
        scheduled = all(m["chargeAt"] is not None for m in group)
        if not scheduled:
            out.append(_offer("tryAgain" if all(m["state"] == "failed" and m["method"] == "card" for m in group) else "pay", pay_command, target))
        ways = [v for v in group[0]["sentWays"] if all(v in m["sentWays"] for m in group)]
        if ways and not scheduled:
            out.append(_offer("iPaid", f"{ns}.markSent", target, methods=ways))
        change_to = _method_change_options(lead, whole)
        if change_to:
            out.append(_offer("changeMethod", "bookings.changeMethod", target, methods=list(change_to)))
        return out
    ways = _common_paid_ways(group)
    people = group_people([(m.get("playerId") or m["player"] or m["id"], m["player"], m["isKid"]) for m in group])
    title = group_title(lead["title"], lead["kind"], whole, people, all(m["kind"] == "registration" for m in group))
    if ways and (not whole or lead["state"] == "sent" or (money and all(m["baseCents"] > 0 for m in group))):
        default_method = next((w for w in ways if w == (lead["sentMethod"] if lead["sentMethod"] is not None else lead["method"])), None)
        pinned = money and whole
        confirm = _receive_confirm(group, whole, money, amount_cents, lead, people, pinned)
        seen = sum(m["baseCents"] for m in group) if whole else lead["baseCents"]
        if pinned:
            assert order_key is not None
            action_input = {**target, "ledgerSnapshot": order_payment_snapshot(order_key, seen, [m["id"] for m in group]), "seenCents": seen}
        else:
            action_input = {**target, "seenCents": seen}
        mark_paid = f"{ns}.markPaid"
        if lead["state"] == "sent":
            shown = shown_questions(group)
            if needs_claim_answer(group):
                out.append(_offer("gotIt", "money.claimAnswer", {**target, "got": True, **shown}, confirm=confirm))
                out.append(_offer("notReceived", "money.claimAnswer", {**target, "got": False, **shown}))
            else:
                out.append(_offer("gotIt", mark_paid, {**action_input, **shown}, confirm=confirm))
        else:
            if pinned:
                out.append(_offer("gotIt", mark_paid, action_input, confirm=confirm))
            else:
                out.append(_offer("gotIt", mark_paid, action_input, methods=ways, defaultMethod=default_method, confirm=confirm))
    if (whole and money and all(m["baseCents"] > 0 and _can_remind_now(m) for m in group)) or (
        not whole and (not lead["orderId"] or open_part) and _can_remind_now(lead)
    ):
        days = group_when_text(group) if all(m["kind"] == "registration" for m in group) else None
        out.append(_offer("remind", "money.remind", target, confirm=remind_confirm(_payer(lead), amount_cents, title, days)))
    return out


def _common_paid_ways(group: list[PendingMember]) -> list[str]:
    each = [mark_paid_ways_for(m["accepted"], _card_trouble(m), m["sentMethod"] if m["state"] == "sent" else None) for m in group]
    return [w for w in each[0] if all(w in ways for ways in each)]


async def destination_of(
    db: Db, group: list[PendingMember], whole: bool, order_live: int, open_part: bool = False, paths: dict[str, str | None] | None = None
) -> StatusDestination | None:
    lead = group[0]
    if lead["state"] == "held" or lead["kind"] == "purchase":
        return None

    async def event_path(event_id: str, fallback: str) -> str:
        if paths is not None and event_id in paths:
            hit = paths[event_id]
            return hit if hit is not None else fallback
        found = await camp_day_view_path(db, event_id, clock.business_now())
        if paths is not None:
            paths[event_id] = found
        return found or fallback

    if whole:
        if lead["role"] == "pay":
            return {"kind": "lesson", "path": f"/b/{lead['id']}"} if lead["kind"] == "booking" else {"kind": "event", "path": f"/r/{lead['id']}"}
        if lead["kind"] == "booking":
            session_id = lead["sessionId"]
            return {"kind": "lesson", "path": f"/sessions/{session_id}"} if session_id and all(m["sessionId"] == session_id for m in group) else None
        event_id = lead["eventId"]
        return (
            {"kind": "event", "path": await event_path(event_id, f"/events/{event_id}")} if event_id and all(m["eventId"] == event_id for m in group) else None
        )
    if not _confined_to(group, whole, order_live, open_part):
        return None
    if lead["role"] == "pay":
        return {"kind": "lesson", "path": f"/b/{lead['id']}"} if lead["kind"] == "booking" else {"kind": "event", "path": f"/r/{lead['id']}"}
    if lead["kind"] == "booking":
        session_id = lead["sessionId"]
        return {"kind": "lesson", "path": f"/sessions/{session_id}"} if session_id else None
    event_id = lead["eventId"]
    return {"kind": "event", "path": await event_path(event_id, f"/events/{event_id}")} if event_id else None


def order_status_label(i: StatusLabel) -> str:
    if i["side"] == "pay":
        if i["state"] == "sent":
            return fill(LEDGER_COPY["iSent"], amount=format_money(i["amountCents"]), person=i["person"])
        if i["state"] == "failed" and i["method"] == "card":
            return LEDGER_COPY["cardFailed"]
        if i.get("feeBill") and i["state"] == "due":
            return LEDGER_COPY["lateFee"]
        return LEDGER_COPY["toPay"]
    if i["state"] == "sent":
        return fill(LEDGER_COPY["sentWaiting"], method=method_label(i["method"] or "venmo"))
    if i.get("feeBill") and i["state"] == "due":
        return LEDGER_COPY["lateFee"]
    return LEDGER_COPY["waitingForPayment"]


def fix_actions(fix: PaidFix) -> list[StatusAction]:
    booking = "bookingId" in fix["target"]
    target = dict(fix["target"])
    ns = "bookings" if booking else "events"
    others = [m for m in fix["methods"] if m != fix["current"]]
    out: list[StatusAction] = []
    if others:
        out.append(
            StatusAction(
                key="changePaid",
                command=f"{ns}.changePaid",
                input=target,
                request=action_request(f"{ns}.changePaid", target),
                methods=list(others),
            )
        )
    out.append(
        StatusAction(
            key="markNotPaid", command=f"{ns}.markNotPaid", input=target, request=action_request(f"{ns}.markNotPaid", target), confirm=fix["notPaidConfirm"]
        )
    )
    return out
