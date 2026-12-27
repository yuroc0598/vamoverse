from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.db import tx
from app.core.unset import UNSET
from app.domains.payments.schemas import ClaimAnswer, MoneyReminder, PayHowChanges, QrUpload
from app.domains.payments.service import account, order_reminder
from app.domains.payments.service.claim_answers import plain_id
from app.domains.payments.service.claim_checks import answer_claim
from app.domains.payments.service.month import money_month, money_month_csv
from app.domains.payments.service.payhow import get_paid, remove_qr, update_pay_how, upload_qr
from app.domains.payments.types import (
    ClaimAnswered,
    GetPaid,
    LinkOut,
    MoneyMonth,
    MoneySummary,
    MonthCsv,
    PayHow,
    PayoutStatus,
    PlanAnswer,
    QrKind,
    ReminderSent,
)
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)
CheckId = Annotated[str, Path(alias="checkId", description="The payment check to answer.")]
QrName = Annotated[QrKind, Path(alias="kind")]
Month = Annotated[str, Path(description="The month (YYYY-MM) in your time zone.")]


@router.get("/money/summary", summary="Your money: collected, refunded, fees in the last N days, and who still owes you.")
async def get_money_summary(
    db: Database, coach: CoachId, days: Annotated[int, Query(ge=1, le=366, description="How many days back to count.")] = 30
) -> MoneySummary:
    return await account.money_summary(db, coach, days)


@router.get("/money/months/{month}", summary="Your earnings for one calendar month: collected, refunded, fees, net, and every money row.")
async def get_money_month(db: Database, coach: CoachId, month: Month) -> MoneyMonth:
    return await money_month(db, coach, month)


@router.get("/money/months/{month}/csv", summary="A month of money rows as CSV text and a file name (the same rows and totals as the month).")
async def export_money_month(db: Database, coach: CoachId, month: Month) -> MonthCsv:
    return await money_month_csv(db, coach, month)


@router.post(
    "/money/reminders",
    dependencies=[ONCE, tracks("payment.reminded")],
    summary="Send one payment reminder for one booking, sign-up or whole order.",
)
async def remind_to_pay(coach: CoachId, actor: CurrentUser, wish: MoneyReminder) -> ReminderSent:
    return await order_reminder.remind_to_pay(actor, order_id=wish.order_id, booking_id=wish.booking_id, registration_id=wish.registration_id)


@router.post(
    "/money/checks/{checkId}/answer",
    dependencies=[ONCE, tracks("payment.claim_answered", keep=["got"])],
    summary="Confirm that a payment a family said they sent arrived.",
)
async def answer_payment_check(coach: CoachId, actor: CurrentUser, check_id: CheckId, answer: ClaimAnswer) -> ClaimAnswered:
    async def work() -> ClaimAnswered:
        async with tx() as t:
            return await answer_claim(t, coach, check_id, None, None, None, answer.got, answer.shown)

    return await finishing_todo("money.claimAnswer", actor, {"checkId": plain_id(check_id), "got": answer.got}, work)


@router.post(
    "/money/claim-answers",
    dependencies=[ONCE, tracks("payment.claim_answered", keep=["got"])],
    summary="Answer every open check on one bill, booking, or sign-up at once.",
)
async def answer_payment_claims(coach: CoachId, actor: CurrentUser, answer: ClaimAnswer) -> ClaimAnswered:
    async def work() -> ClaimAnswered:
        async with tx() as t:
            return await answer_claim(t, coach, None, answer.order_id, answer.booking_id, answer.registration_id, answer.got, answer.shown)

    return await finishing_todo(
        "money.claimAnswer",
        actor,
        {"orderId": answer.order_id, "bookingId": answer.booking_id, "registrationId": answer.registration_id, "got": answer.got},
        work,
    )


@router.get("/pay-methods", summary="How players can pay you: Venmo, Zelle, card payouts and cash.")
async def get_pay_methods(db: Database, coach: CoachId) -> GetPaid:
    return await get_paid(db, coach)


@router.patch("/pay-methods", summary="Set how players pay you outside the app. What you leave out stays as it is; null clears.")
async def update_pay_methods(coach: CoachId, changes: PayHowChanges) -> PayHow:
    given = changes.given()
    return await update_pay_how(
        coach,
        venmo_handle=given.get("venmoHandle", UNSET),
        zelle_contact=given.get("zelleContact", UNSET),
        takes_cash=given.get("takesCash"),
    )


@router.put("/pay-methods/{kind}/qr", summary="Upload your Venmo or Zelle QR code (a screenshot or photo, base64).")
async def set_pay_qr(db: Database, coach: CoachId, kind: QrName, image: QrUpload) -> PayHow:
    return await upload_qr(db, coach, {"kind": kind, "data": image.data})


@router.delete("/pay-methods/{kind}/qr", summary="Remove your Venmo or Zelle QR code.")
async def remove_pay_qr(coach: CoachId, kind: QrName) -> PayHow:
    return await remove_qr(coach, kind)


@router.post("/payouts/connect", dependencies=[ONCE], summary="Get the link to set up (or finish setting up) payouts to your bank.")
async def connect_payouts(coach: CoachId) -> LinkOut:
    return LinkOut(url=await account.start_payout_onboarding(coach))


@router.post("/payouts/refresh", summary="Re-check whether your payout account can take payments.")
async def refresh_payouts(db: Database, coach: CoachId) -> PayoutStatus:
    return await account.refresh_payout_status(db, coach)


@router.post("/payouts/disconnect", summary="Disconnect your payout account from your bank.")
async def disconnect_payouts(coach: CoachId) -> PayoutStatus:
    return await account.disconnect_payouts(coach)


@router.get("/plan", summary="Your plan (Free or Pro), its state, and the options.")
async def get_plan(db: Database, coach: CoachId) -> PlanAnswer:
    return await account.plan_answer(db, coach)


@router.post("/plan/subscribe", dependencies=[ONCE], summary="Get the checkout link to switch to Pro.")
async def subscribe_to_plan(db: Database, coach: CoachId) -> LinkOut:
    return LinkOut(url=await account.start_pro_subscription(db, coach))


@router.post("/plan/manage", dependencies=[ONCE], summary="Get the link to manage or cancel your Pro subscription.")
async def manage_plan(db: Database, coach: CoachId) -> LinkOut:
    return LinkOut(url=await account.billing_portal(db, coach))
