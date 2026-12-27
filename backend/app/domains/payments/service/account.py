from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core import text as textmod
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.paging import PageRequest
from app.core.text import fill
from app.domains.bookings.service.owed import (
    can_remind,
    list_owed,
    list_upcoming_unpaid,
    reminded_text,
    who_text,
)
from app.domains.coaches.service.profile import provider_time_zone, require_provider
from app.domains.events.service.signups.records import list_owed_registrations
from app.domains.payments.repo.account import (
    LOCK_PROVIDER_SQL,
    MY_PAYMENTS_SQL,
    PLAYER_LINKS_SQL,
    PROVIDER_ROW_SQL,
    RECENT_PAYMENTS_SQL,
    RELINK_PROVIDER_ACCOUNT_SQL,
    SET_PROVIDER_ACCOUNT_SQL,
    UNLINK_PROVIDER_ACCOUNT_SQL,
)
from app.domains.payments.service.claim_checks import open_claim_checks
from app.domains.payments.service.claims_list import open_claims
from app.domains.payments.service.core import customer_for, default_payment_method
from app.domains.payments.service.direct import confirm_cents, sent_claim_of, unclaimed
from app.domains.payments.service.family_receipts import family_receipts
from app.domains.payments.service.month import money_rows, money_totals
from app.domains.payments.service.paid_fix import mark_paid_ways_for, reported_way
from app.domains.payments.service.plans import PLANS, effective_plan, fee_label
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.refunds_due import list_to_refund
from app.domains.payments.types import (
    CardManageAnswer,
    ClaimChecksGroup,
    ClaimRow,
    ClaimsGroup,
    ComingUpGroup,
    MarkPaidOffer,
    MoneySummary,
    OwedBase,
    OwedEventRow,
    OwedRow,
    PaymentList,
    PaymentLists,
    PaymentRecord,
    PayoutStatus,
    PlanAnswer,
    PlanInfo,
    PlayerTag,
    RecentPayment,
    SummaryMoneyRow,
    ToRefundRow,
    UpcomingBase,
    UpcomingRow,
)
from app.domains.settlement.service.settlement import apply_account_status
from app.shared.format import (
    coming_up_title,
    lesson_what,
    mark_paid_confirm,
    not_paid_title,
    not_paid_todo,
)
from app.shared.time import format_date_time
from app.shared.wording import (
    CLAIMS_COPY,
    INVITE_COPY,
    MARK_PAID_COPY,
    PAY_METHOD_LABELS,
)

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import OwedBooking
    from app.domains.payments.types import ProviderRow


async def _provider_row(db: Db, provider_id: str) -> ProviderRow:
    row = await maybe_one(db, PROVIDER_ROW_SQL, [provider_id])
    if not row:
        raise fail.not_found("Coach")
    return row


async def start_payout_onboarding(provider_id: str) -> str:
    processor = await get_processor()
    async with tx() as t:
        await t.query(LOCK_PROVIDER_SQL, [provider_id])
        row = await _provider_row(t, provider_id)
        account_id = row["accountId"]
        if not account_id:
            account_id = await processor.create_connected_account({"id": provider_id, "email": row["email"]})
            await t.query(SET_PROVIDER_ACCOUNT_SQL, [provider_id, account_id])
        elif row.get("payoutsDisconnected"):
            await t.query(RELINK_PROVIDER_ACCOUNT_SQL, [provider_id])
    return await processor.onboarding_link(account_id, provider_id)


async def refresh_payout_status(db: Db, provider_id: str) -> PayoutStatus:
    row = await _provider_row(db, provider_id)
    if not row["accountId"] or row.get("payoutsDisconnected"):
        return PayoutStatus(chargesEnabled=False, payoutsEnabled=False, bankLast4=None, bankName=None)
    processor = await get_processor()
    status = await processor.account_status(row["accountId"])
    await apply_account_status(db, row["accountId"], status["chargesEnabled"], status["payoutsEnabled"])
    bank = await processor.bank_account(row["accountId"])
    return PayoutStatus(
        chargesEnabled=status["chargesEnabled"],
        payoutsEnabled=status["payoutsEnabled"],
        bankLast4=bank["last4"] if bank else None,
        bankName=bank["bankName"] if bank else None,
    )


async def disconnect_payouts(provider_id: str) -> PayoutStatus:
    async with tx() as t:
        await t.query(LOCK_PROVIDER_SQL, [provider_id])
        row = await _provider_row(t, provider_id)
        if row["accountId"] and not row.get("payoutsDisconnected"):
            await t.query(UNLINK_PROVIDER_ACCOUNT_SQL, [provider_id])
    return PayoutStatus(chargesEnabled=False, payoutsEnabled=False, bankLast4=None, bankName=None)


async def _provider_customer(db: Db, provider_id: str) -> str:
    return await customer_for(db, (await _provider_row(db, provider_id))["userId"])


async def start_pro_subscription(db: Db, provider_id: str) -> str:
    return await (await get_processor()).subscription_checkout({"providerId": provider_id, "customerId": await _provider_customer(db, provider_id)})


async def billing_portal(db: Db, provider_id: str) -> str:
    return await (await get_processor()).billing_portal(await _provider_customer(db, provider_id), provider_id)


async def manage_card_url(db: Db, user_id: str) -> CardManageAnswer:
    customer = await customer_for(db, user_id)
    saved = await default_payment_method(db, user_id) is not None
    return {"url": await (await get_processor()).billing_portal(customer, "", "/settings"), "saved": saved}


def _card_trouble(o: OwedBooking) -> bool:
    return o["paymentStatus"] in ("failed", "charging") or (o["payMethod"] == "card" and clock.ms(o["startsAt"]) <= clock.ms(clock.business_now()))


async def _player_links(db: Db, provider_id: str, ids: dict[str, list[str | None]]) -> dict[str, PlayerTag]:
    def clean(items: list[str | None]) -> list[str]:
        return list(dict.fromkeys(x for x in items if x))

    rows = await db.query(PLAYER_LINKS_SQL, [provider_id, clean(ids["bookingIds"]), clean(ids["registrationIds"]), clean(ids["paymentIds"])])
    return {r["key"]: {"playerId": r["playerId"], "student": r["student"]} for r in rows}


def _summary_owed_rows(owed_rows: list[OwedBooking], time_zone: str) -> list[OwedBase]:
    owed: list[OwedBase] = []
    for o in owed_rows:
        sent_claim = sent_claim_of(o) if o["playerOwes"] else None
        if o["playerOwes"] and sent_claim and unclaimed(o["amountCents"], sent_claim) == 0:
            continue
        amount = unclaimed(o["amountCents"], sent_claim)
        ways = mark_paid_ways_for(o["acceptedMethods"], _card_trouble(o), reported_way(o))
        owed.append(
            OwedBase(
                bookingId=o["bookingId"],
                sessionId=o["sessionId"],
                playerName=o["playerName"],
                whoText=who_text(o["playerName"], o["payerName"]),
                sessionTitle=o["sessionTitle"],
                startsAt=o["startsAt"],
                amountCents=amount,
                payMethod=o["payMethod"],
                paymentStatus=o["paymentStatus"],
                lastRemindedAt=o["lastRemindedAt"],
                remindersSent=o["remindersSent"],
                remindedText=reminded_text(o["lastManualAt"], time_zone),
                canRemind=can_remind(dict(o)),
                canPayByCard=o["canPayByCard"],
                sentClaim=sent_claim,
                markPaidConfirm=mark_paid_confirm(
                    o["playerName"], confirm_cents(o["amountCents"], sent_claim), lesson_what(o["sessionTitle"], o["startsAt"], time_zone)
                ),
                markPaidMethods=ways,
                markPaidMethod=next((m for m in ways if m == (o["sentMethod"] if o["sentMethod"] is not None else o["payMethod"])), None),
                actions=MarkPaidOffer(markPaid=True),
                markPaidLabel=MARK_PAID_COPY["gotIt"] if sent_claim else MARK_PAID_COPY["button"],
            )
        )
    return owed


def _summary_upcoming_rows(upcoming_rows: list[OwedBooking], time_zone: str) -> list[UpcomingBase]:
    upcoming: list[UpcomingBase] = []
    for o in upcoming_rows:
        amount = unclaimed(o["amountCents"], sent_claim_of(o) if o["playerOwes"] else None)
        if o["paymentStatus"] == "charging":
            method_text: str | None = INVITE_COPY["charging"]
        elif o["payMethod"] == "card" and o["cardTiming"] == "day_before":
            method_text = fill(
                INVITE_COPY["chargedOn"],
                date=format_date_time(clock.from_ms(clock.ms(o["startsAt"]) - o["cancelWindowHours"] * 3_600_000), time_zone, {"hour": None, "minute": None}),
            )
        elif o["payMethod"]:
            method_text = PAY_METHOD_LABELS.get(o["payMethod"])
        else:
            method_text = None
        ways = mark_paid_ways_for(o["acceptedMethods"], _card_trouble(o), reported_way(o))
        upcoming.append(
            UpcomingBase(
                bookingId=o["bookingId"],
                sessionId=o["sessionId"],
                whoText=who_text(o["playerName"], o["payerName"]),
                sessionTitle=o["sessionTitle"],
                startsAt=o["startsAt"],
                amountCents=amount,
                payMethod=o["payMethod"],
                methodText=method_text,
                markPaidConfirm=mark_paid_confirm(
                    o["playerName"],
                    confirm_cents(o["amountCents"], sent_claim_of(o) if o["playerOwes"] else None),
                    lesson_what(o["sessionTitle"], o["startsAt"], time_zone),
                ),
                actions={"markPaid": not (o["paymentStatus"] == "charging" or (o["payMethod"] == "card" and o["cardTiming"] == "day_before"))},
                markPaidMethods=ways,
                markPaidMethod=next((m for m in ways if m == o["payMethod"]), None),
                markPaidLabel=MARK_PAID_COPY["gotIt"] if o["playerOwes"] and sent_claim_of(o) else MARK_PAID_COPY["button"],
            )
        )
    return upcoming


async def _summary_claims(db: Db, provider_id: str) -> ClaimsGroup | None:
    claims = await open_claims(db, provider_id)
    if not claims:
        return None
    claim_who = await _player_links(
        db,
        provider_id,
        {
            "bookingIds": [r["bookingId"] if r["bookingId"] is not None else (r["bookingIds"][0] if r["bookingIds"] else None) for r in claims["rows"]],
            "registrationIds": [
                r["registrationId"] if r["registrationId"] is not None else (r["registrationIds"][0] if r["registrationIds"] else None) for r in claims["rows"]
            ],
            "paymentIds": [],
        },
    )
    return ClaimsGroup(
        title=claims["title"],
        rows=[
            ClaimRow(
                **{
                    **r,
                    **(
                        (
                            claim_who.get(f"b:{r['bookingId'] or (r['bookingIds'][0] if r['bookingIds'] else None)}")
                            or claim_who.get(f"r:{r['registrationId'] or (r['registrationIds'][0] if r['registrationIds'] else None)}")
                        )
                        or {"playerId": None, "student": False}
                    ),
                }
            )
            for r in claims["rows"]
        ],
    )


async def money_summary(db: Db, provider_id: str, days: int = 30) -> MoneySummary:
    time_zone = await provider_time_zone(db, provider_id)
    to = clock.now()
    rows = await money_rows(db, provider_id, time_zone, clock.from_ms(clock.ms(to) - days * 86_400_000), to)
    totals = money_totals(rows)
    owed = _summary_owed_rows(await list_owed(db, provider_id), time_zone)
    upcoming = _summary_upcoming_rows(await list_upcoming_unpaid(db, provider_id), time_zone)
    upcoming = [o for o in upcoming if o["amountCents"] > 0 or o["methodText"] == INVITE_COPY["charging"]]
    upcoming_cents = sum(o["amountCents"] for o in upcoming)
    recent = await db.query(RECENT_PAYMENTS_SQL, [provider_id, days])
    owed_events = [o for o in await list_owed_registrations(db, provider_id) if not (o["sentClaim"] and o["amountCents"] == 0)]
    to_refund = await list_to_refund(db, provider_id)
    unpaid = [o for o in [*owed, *owed_events] if o["amountCents"] > 0]
    owed_cents = sum(o["amountCents"] for o in unpaid)
    not_paid_players = len({textmod.trim(o["playerName"]).lower() for o in unpaid})
    who = await _player_links(
        db,
        provider_id,
        {
            "bookingIds": [o["bookingId"] for o in owed]
            + [o["bookingId"] for o in upcoming]
            + [r["bookingId"] for r in to_refund]
            + [r["bookingId"] for r in recent],
            "registrationIds": [o["registrationId"] for o in owed_events] + [r["registrationId"] for r in to_refund] + [r["registrationId"] for r in recent],
            "paymentIds": [r["paymentId"] for r in rows],
        },
    )

    def tag(booking_id: str | None, registration_id: str | None, payment_id: str | None) -> PlayerTag:
        hit = (
            (booking_id and who.get(f"b:{booking_id}")) or (registration_id and who.get(f"r:{registration_id}")) or (payment_id and who.get(f"p:{payment_id}"))
        )
        if hit:
            return PlayerTag(playerId=hit["playerId"], student=hit["student"])
        return PlayerTag(playerId=None, student=False)

    claims = await _summary_claims(db, provider_id)
    upcoming_rows = [UpcomingRow(**{**o, **tag(o["bookingId"], None, None)}) for o in upcoming]
    return MoneySummary(
        collectedCents=totals["collectedCents"],
        refundedCents=totals["refundedCents"],
        feesCents=totals["platformFeesCents"],
        processingFeesCents=totals["processingFeesCents"],
        paidOutsideCents=totals["paidOutsideCents"],
        rows=[SummaryMoneyRow(**{**r, **tag(None, None, r["paymentId"])}) for r in rows],
        owedCents=owed_cents,
        owed=[OwedRow(**{**o, **tag(o["bookingId"], None, None)}) for o in owed],
        recent=[RecentPayment(**{**r, **tag(r["bookingId"], r["registrationId"], None)}) for r in recent],
        owedEvents=[OwedEventRow(**{**o, **tag(None, o["registrationId"], None)}) for o in owed_events],
        toRefund=[ToRefundRow(**{**r, **tag(r["bookingId"], r["registrationId"], None)}) for r in to_refund],
        notPaidPlayers=not_paid_players,
        notPaidTodo=not_paid_todo(not_paid_players, owed_cents) if owed_cents > 0 else None,
        notPaidTitle=not_paid_title(owed_cents),
        claims=claims,
        claimChecks=await _claim_checks_group(db, provider_id),
        feeLabel=fee_label((await require_provider(db, provider_id))["plan"]),
        comingUp=ComingUpGroup(title=coming_up_title(len(upcoming), upcoming_cents), amountCents=upcoming_cents, rows=upcoming_rows) if upcoming else None,
    )


async def list_my_payments(db: Db, actor: Actor) -> list[PaymentRecord]:
    return [
        PaymentRecord(
            id=row["id"],
            providerId=row["providerId"],
            payerUserId=row["payerUserId"],
            purpose=row["purpose"],
            bookingId=row["bookingId"],
            packagePurchaseId=row["packagePurchaseId"],
            registrationId=row["registrationId"],
            amountCents=row["amountCents"],
            processingFeeCents=row["processingFeeCents"],
            totalCents=row["totalCents"],
            platformFeeCents=row["platformFeeCents"],
            refundRequestedCents=row["refundRequestedCents"],
            refundedCents=row["refundedCents"],
            feeRefundRequestedCents=row["feeRefundRequestedCents"],
            processingFeeRefundedCents=row["processingFeeRefundedCents"],
            mode=row["mode"],
            paymentMethodId=row["paymentMethodId"],
            attempts=row["attempts"],
            status=row["status"],
            checkoutUrl=row["checkoutUrl"],
            paymentIntentId=row["paymentIntentId"],
            failureMessage=row["failureMessage"],
            createdAt=row["createdAt"],
            providerName=row["providerName"],
        )
        for row in await db.query(MY_PAYMENTS_SQL, [actor["userId"]])
    ]


async def payment_lists(db: Db, actor: Actor) -> PaymentLists:
    return {
        "receipts": await family_receipts(db, actor["userId"]),
        "payments": await list_my_payments(db, actor),
        "cardSaved": await default_payment_method(db, actor["userId"]) is not None,
    }


async def list_payments(db: Db, actor: Actor, page: PageRequest) -> PaymentList:
    found = await payment_lists(db, actor)
    payments, cursor = page.cut(found["payments"], lambda row: row["id"])
    return {**found, "payments": payments, "nextCursor": cursor}


async def plan_answer(db: Db, provider_id: str) -> PlanAnswer:
    provider = await require_provider(db, provider_id)
    return {
        "current": effective_plan(provider),
        "status": provider["planStatus"],
        "plans": {
            name: PlanInfo(label=plan["label"], monthlyCents=plan["monthlyCents"], feeBps=plan["feeBps"], summary=plan["summary"])
            for name, plan in PLANS.items()
        },
    }


async def _claim_checks_group(db: Db, provider_id: str) -> ClaimChecksGroup | None:
    rows = await open_claim_checks(db, provider_id, to_answer=True)
    return ClaimChecksGroup(title=CLAIMS_COPY["checksTitle"], rows=rows) if rows else None
