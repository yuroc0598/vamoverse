from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, cast

from app.core import clock, text
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.chat.service.group_events import close_camp_chat, post_group_camp_day_cancelled
from app.domains.chat.service.updates import post_update
from app.domains.events.repo import withdrawals as repo
from app.domains.events.service import cancel_question as question_svc
from app.domains.events.service import day_asks as day_asks_svc
from app.domains.events.service import day_outcomes as outcomes_svc
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.closing import close_unbooked_without_days
from app.domains.events.service.money_back import (
    ask_back,
    direct_method_of,
    money_back_on_close,
    owes_back,
    question_at_closing,
    tell_organizer_to_pay_back,
)
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.refunds import (
    advance_refund_first_day,
    claim_back_at,
    day_share_cents,
    refund_up_to,
    refunds_line,
    settle_to_price,
    status_after_closing,
)
from app.domains.events.service.registration_records import (
    cancel_pending_checkouts,
    get_registration,
    lock_registration,
    no_effects,
    notify_booker,
    notify_hosts,
)
from app.domains.events.service.views import list_options
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import claim_coach_text, claim_frees, claim_preview_text, sent_claim_of
from app.domains.todo.service.invite_endings import write_invite_ended
from app.shared.events_format import no_days_text, short_time
from app.shared.format import format_money
from app.shared.pay_methods import direct_method_or_cash
from app.shared.time import format_date_time
from app.shared.wording import CHAT_UPDATE_COPY, EVENT_KIND_LABELS

if TYPE_CHECKING:
    from app.domains.chat.types import PostUpdateInput
    from app.domains.events.types import (
        CancelRegRow,
        ConfirmedReg,
        DayCancelOutcome,
        DirectRefund,
        EventCancelOutcome,
        EventRow,
        RegistrationRow,
    )
    from app.domains.settlement.types import Effects


async def withdraw_registration(t: Db, registration_id: str, by_user_id: str, reason: str | None) -> RegistrationRow:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if event["kind"] != "match":
        raise fail.forbidden("Withdrawing is for match entries; for a camp, the organizer removes the sign-up.", {"reason": "not_allowed"})
    if reg["status"] not in ("confirmed", "waitlisted", "offered", "held"):
        raise fail.conflict("This entry is already closed.", {"reason": "already_closed"})
    await cancel_pending_checkouts(t, registration_id)
    await t.query(repo.WITHDRAW_UPDATE, [registration_id, by_user_id])
    await t.query(
        repo.WITHDRAW_CHANGE,
        [
            new_id("erc"),
            registration_id,
            by_user_id,
            codec.text({"status": reg["status"]}),
            codec.text({"status": "withdrawn", "reason": reason}),
        ],
    )
    await on_entry_closing(t, registration_id)
    paid = reg["paymentStatus"] == "paid"
    reason_prefix = f"{reason}. " if reason else ""
    paid_note = f"Refunds are up to the organizer, {event['creatorName']}." if paid else ""
    await notify_booker(
        t,
        reg,
        "event.withdrawn",
        f"{reg['playerName']} was withdrawn from {event['title']}",
        text.trim(f"{reason_prefix}{paid_note}") or "The organizers withdrew this entry.",
        f"event.withdrawn:{registration_id}",
    )
    await promote_event_waitlist(t, event)
    reg = await get_registration(t, registration_id)
    assert reg is not None
    return reg


async def cancel_event_day(t: Db, event: EventRow, day_id: str, reason: str | None) -> DayCancelOutcome:
    day = await maybe_one(t, repo.DAY_LOCK, [day_id, event["id"]])
    if day is None:
        raise fail.not_found("Day")
    if day["status"] != "scheduled":
        raise fail.conflict("That day is already cancelled.", {"reason": "day_cancelled"})
    if clock.ms(day["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("That day has already started.", {"reason": "started"})
    await t.query(repo.DAY_CANCEL_UPDATE, [day_id, reason])
    regs = await t.query(repo.DAY_REGS, [event["id"], day_id])
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], [day_id], day_cancelled=True, by_user_id=event["creatorUserId"])
    day_label = format_date_time(day["startsAt"], event["timezone"], {"hour": None, "minute": None})
    [same_date] = await t.query(repo.DAY_COUNT_ON_DATE_SQL, [event["id"], event["timezone"], day["startsAt"]])
    if same_date["n"] > 1:
        day_label += f" at {short_time(day['startsAt'], event['timezone'])}"
    when = f"{day_label}{f' ({reason})' if reason else ''}"
    active_rows = await t.query(repo.ACTIVE_DAYS, [event["id"], day_id])
    active_days = {row["id"] for row in active_rows}
    totals = {"refunded_cents": 0, "owed_reduced_cents": 0}
    direct_refunds: list[DirectRefund] = []
    rows: list[CancelRegRow] = []
    await post_group_camp_day_cancelled(
        t,
        {"id": event["id"], "kind": event["kind"], "title": event["title"], "timezone": event["timezone"], "creatorName": event["creatorName"]},
        {"id": day_id, "startsAt": day["startsAt"]},
        [r["bookedByUserId"] for r in regs],
    )
    cancelled = CancelledDay(day_id, day_label, when, active_days)
    for reg in regs:
        await _settle_day_reg(t, event, reg, cancelled, effects, totals, direct_refunds, rows)
        if reg["status"] == "confirmed" and len(active_days) > 1 and not [d for d in reg["dayIds"] if d != day_id and d in active_days]:
            await question_at_closing(t, reg, 0, True)
            await t.query(repo.CLOSE_WITHOUT_DAYS, [reg["id"], event["creatorUserId"]])
            await on_entry_closing(t, reg["id"])
    await close_camp_chat(t, event["id"])
    waitlisted = await close_unbooked_without_days(t, event)
    invites_closed, invites_stayed = await _settle_day_invites(t, event, day_id, day_label, when, [row["id"] for row in active_rows if row["id"] != day_id])
    await notify_hosts(
        t,
        event,
        "event.day_cancelled",
        f"{event['title']}: {day_label} is cancelled",
        reason if reason is not None else "Cancelled by the organizer.",
        link=f"/events/{event['id']}?day={day_id}",
        dedupe=f"event.day_cancelled:{day_id}",
        co_hosts_only=True,
    )
    return {
        "notified": len(regs),
        "refundedCents": totals["refunded_cents"],
        "owedReducedCents": totals["owed_reduced_cents"],
        "directRefunds": direct_refunds,
        "refundsLine": refunds_line(totals["refunded_cents"], direct_refunds),
        "effects": effects,
        "rows": rows,
        "invitesClosed": invites_closed,
        "invitesStay": invites_stayed,
        "waitlisted": waitlisted,
    }


@dataclass
class CancelledDay:
    day_id: str
    day_label: str
    when: str
    active_days: set[str]


async def _close_invite_event_cancelled(t: Db, event: EventRow, reg_id: str, booker: ConfirmedReg) -> None:
    title = event["title"]
    await t.query(repo.INVITE_CLOSE, [reg_id])
    await write_invite_ended(t, "event_cancelled", registration_id=reg_id)
    await notify_booker(t, booker, "event.invite_cancelled", f"{title}: invite closed", no_days_text(title), f"event.invite_closed:{reg_id}")


async def _settle_day_invites(t: Db, event: EventRow, day_id: str, day_label: str, when: str, days_left: list[str]) -> tuple[int, int]:
    invited = await t.query(repo.DAY_INVITED_REGS, [event["id"]])
    if not invited:
        return 0, 0
    closed = 0
    stayed = 0
    options = {option["id"]: option for option in await list_options(t, event)}
    for invite in invited:
        option = options.get(invite["optionId"])
        if option is None or day_id not in option["dayIds"]:
            continue
        who: ConfirmedReg = {
            "id": invite["id"],
            "bookedByUserId": invite["bookedByUserId"],
            "playerName": invite["playerName"],
            "photoConsent": invite["photoConsent"],
        }
        if not days_left:
            await _close_invite_event_cancelled(t, event, invite["id"], who)
            closed += 1
            if "camp_cancelled" in CHAT_UPDATE_COPY:
                await post_update(
                    t,
                    cast(
                        "PostUpdateInput",
                        {
                            "kind": "camp_cancelled",
                            "eventKey": f"camp_cancelled:{invite['id']}:{event['id']}",
                            "actor": "coach",
                            "target": {"direct": {"providerId": event["creatorProviderId"], "familyUserId": invite["bookedByUserId"]}},
                            "params": {"camp": event["title"]},
                            "subject": {"type": "registration", "id": invite["id"]},
                        },
                    ),
                )
            continue
        await t.query(repo.INVITE_REPRICE, [invite["id"], option["currentPriceCents"]])
        await notify_booker(
            t,
            who,
            "event.day_cancelled",
            f"{event['title']}: {day_label} is cancelled",
            f"{invite['playerName']} · {when}. The invite now covers {option['daysText']} at {format_money(option['currentPriceCents'])}.",
            f"event.day_cancelled:{day_id}:{invite['id']}",
        )
        stayed += 1
    return closed, stayed


async def _settle_day_reg(
    t: Db,
    event: EventRow,
    reg: RegistrationRow,
    day: CancelledDay,
    effects: Effects,
    totals: dict[str, int],
    direct_refunds: list[DirectRefund],
    rows: list[CancelRegRow],
) -> None:
    day_id, day_label, when, active_days = day.day_id, day.day_label, day.when, day.active_days
    await advance_refund_first_day(t, event["id"], reg["id"], day_id)
    active = len([d for d in reg["dayIds"] if d in active_days])
    share = await day_share_cents(t, reg, active)
    owed_before = (
        (reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"] - reg["paidCents"])
        if reg["paymentStatus"] in ("due", "failed")
        else 0
    )
    claim = sent_claim_of(reg)
    day_fee = await spot_fees_svc.stored_day_fee(t, reg["id"], day_id)
    settled = await settle_to_price(t, reg, max(0, reg["priceCents"] - share), effects, fee_cents=day_fee, day_id=day_id)
    claim_back = claim_frees(claim, settled["balanceDueCents"])
    await outcomes_svc.record(
        t, reg["id"], "coach", [{"dayId": day_id, "late": False, "fee": 0, "card": settled["refundedCents"], "outside": settled["outsideBackCents"]}]
    )
    totals["refunded_cents"] += settled["refundedCents"]
    totals["owed_reduced_cents"] += max(0, owed_before - settled["balanceDueCents"])
    reduction = max(0, owed_before - settled["balanceDueCents"]) if reg["status"] == "confirmed" else share
    rows.append(question_svc.day_reg_row(reg, reduction, settled["refundedCents"], settled["outsideBackCents"], claim_back, day_fee or 0, claim))
    organizer = event["creatorName"]
    if settled["refundedCents"]:
        money = f" {format_money(settled['refundedCents'])} is on its way back to you."
    elif reg["status"] in ("held", "offered"):
        money = f" The price is now {format_money(max(0, reg['priceCents'] - share))}."
    elif owed_before > settled["balanceDueCents"] and not claim_back:
        money = f" You now pay {format_money(owed_before - settled['balanceDueCents'])} less."
    else:
        money = ""
    preview = f" {claim_preview_text(organizer, claim, claim_back)}" if claim and claim_back else ""
    money += f"{ask_back(event, settled['outsideBackCents'], reg.get('payMethod'))}{preview}"
    await tell_organizer_to_pay_back(t, event, reg, settled["outsideBackCents"], f"{day_label} is cancelled.", f"event.money_back:{day_id}:{reg['id']}")
    if settled["outsideBackCents"]:
        direct_refunds.append(
            {
                "registrationId": reg["id"],
                "playerName": reg["playerName"],
                "amountCents": settled["outsideBackCents"],
                "method": direct_method_of(reg, None),
            }
        )
    await owes_back(t, reg, settled["outsideBackCents"], claim, claim_back, f"{day_label} cancelled", day_id=day_id)
    if claim:
        await t.query(repo.DAY_SENT_BACK_BUMP, [reg["id"], claim_back])
    if claim and claim_back:
        direct_refunds.append(
            {"registrationId": reg["id"], "playerName": reg["playerName"], "amountCents": claim_back, "method": direct_method_or_cash(claim["method"])}
        )
        await enqueue(
            t,
            {
                "userId": event["creatorUserId"],
                "kind": "payment.refund_directly",
                "title": f"Send {reg['playerName']} money back",
                "body": f"{event['title']}: {day_label} is cancelled.{claim_coach_text(reg['playerName'], claim, claim_back)}",
                "link": f"/events/{event['id']}?tab=signups",
                "dedupeKey": f"payment.refund_directly:{day_id}:{reg['id']}",
            },
        )
    await notify_booker(
        t,
        reg,
        "event.day_cancelled",
        f"{event['title']}: {day_label} is cancelled",
        f"{reg['playerName']} · {when}.{money}",
        f"event.day_cancelled:{day_id}:{reg['id']}",
    )


async def cancel_whole_event(t: Db, event: EventRow, reason: str | None) -> EventCancelOutcome:
    if event["status"] != "published":
        raise fail.conflict("Only a published event can be cancelled. Delete a draft instead.", {"reason": "not_allowed"})
    await t.query(repo.WHOLE_EVENT_UPDATE, [event["id"], reason])
    await t.query(repo.WHOLE_DAYS_UPDATE, [event["id"], reason, clock.business_now()])
    regs = await t.query(repo.WHOLE_REGS, [event["id"]])
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], None, day_cancelled=True, by_user_id=event["creatorUserId"])
    refunded_cents, waitlisted = 0, 0
    direct_refunds: list[DirectRefund] = []
    rows: list[CancelRegRow] = []
    for reg in regs:
        if reg["status"] == "waitlisted":
            waitlisted += 1
        if reg["status"] == "invited":
            await _close_invite_event_cancelled(t, event, reg["id"], reg)
            continue
        if reg["status"] == "offered":
            from app.domains.todo.service.offer_endings import write_offer_ended

            await write_offer_ended(t, "cancelled", registration_id=reg["id"])
        claim = sent_claim_of(reg)
        back = await refund_up_to(t, reg["id"], reg["paidCents"], effects, True, await spot_fees_svc.whole_fee_left(t, reg["id"]))
        refunded_cents += back["backCents"]
        effects["checkouts"] = [*(effects.get("checkouts") or []), *await cancel_pending_checkouts(t, reg["id"])]
        claim_back = claim_back_at(claim, 100)
        owed = (
            (reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"] - reg["paidCents"])
            if reg["paymentStatus"] in ("due", "failed")
            else 0
        )
        if reg["status"] != "waitlisted":
            rows.append(question_svc.whole_reg_row(reg, back["backCents"], claim, claim_back["backCents"], owed))
        direct = reg["inHandCents"] + claim_back["backCents"]
        if direct:
            direct_refunds.append({"registrationId": reg["id"], "playerName": reg["playerName"], "amountCents": direct, "method": direct_method_of(reg, claim)})
        await owes_back(
            t,
            reg,
            reg["inHandCents"],
            claim,
            claim_back["backCents"],
            f"{EVENT_KIND_LABELS.get(event['kind'], 'Event')} cancelled",
        )
        await question_at_closing(t, reg, 100, True)
        await t.query(repo.whole_reg_update(), [reg["id"], status_after_closing(reg, back["cents"])])
        if claim and claim_back["backCents"]:
            await t.query(repo.DAY_SENT_BACK_BUMP, [reg["id"], claim_back["backCents"]])
        outside = await money_back_on_close(t, event, reg, reg["inHandCents"], claim_back, "it was cancelled.", f"{reg['id']}:event")
        card_msg = f" {format_money(back['backCents'])} is on its way back to you." if back["backCents"] else ""
        prefix = f"{reason}. " if reason else ""
        await notify_booker(
            t,
            reg,
            "event.cancelled",
            f"Cancelled: {event['title']}",
            f"{prefix}{event['creatorName']} cancelled it.{card_msg}{outside}",
            f"event.cancelled:{reg['id']}",
        )
    await notify_hosts(
        t,
        event,
        "event.cancelled",
        f"Cancelled: {event['title']}",
        reason if reason is not None else "Cancelled by the organizer.",
        link=f"/events/{event['id']}",
        dedupe=f"event.cancelled:{event['id']}",
        co_hosts_only=True,
    )
    return {
        "notified": len(regs),
        "refundedCents": refunded_cents,
        "directRefunds": direct_refunds,
        "refundsLine": refunds_line(refunded_cents, direct_refunds),
        "effects": effects,
        "rows": rows,
        "invitesClosed": 0,
        "invitesStay": 0,
        "waitlisted": waitlisted,
    }
