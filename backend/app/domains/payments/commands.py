from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BeforeValidator, ValidationError

from app.commands.registry import Context, NoInput, command
from app.core.db import tx
from app.core.schemas import Input, Num, Opt, StrictInput, Text, maximum, minimum, pattern, refuse, whole
from app.core.unset import UNSET
from app.domains.payments import order_commands
from app.domains.payments.service.account import (
    billing_portal,
    money_summary,
    payment_lists,
    plan_answer,
    refresh_payout_status,
    start_payout_onboarding,
    start_pro_subscription,
)
from app.domains.payments.service.claim_checks import answer_claim
from app.domains.payments.service.ledger import money_ledger, open_row_conversation
from app.domains.payments.service.month import money_month, money_month_csv
from app.domains.payments.service.order_reminder import remind_to_pay
from app.domains.payments.service.payhow import (
    MAX_QR_BASE64,
    get_paid,
    remove_qr,
    update_pay_how,
    upload_qr,
)
from app.domains.payments.service.refunds_due import acknowledge_refund
from app.domains.payments.service.to_pay import family_to_pay

_MONTH_ERROR = "Use a month like 2026-11."
_MONTH = r"\A\d{4}-(0[1-9]|1[0-2])\Z"


class PayHowUpdateInput(Input):
    venmo_handle: Annotated[str | None, Text(maximum(40))] = None
    zelle_contact: Annotated[str | None, Text(maximum(254))] = None
    takes_cash: Opt[bool] = None


class UploadQrInput(Input):
    kind: Literal["venmo", "zelle"]
    content_type: Literal["image/jpeg", "image/png", "image/webp"]
    data: Annotated[str, Text(minimum(1), maximum(2 * MAX_QR_BASE64))]


class RemoveQrInput(Input):
    kind: Literal["venmo", "zelle"]


class MoneySummaryInput(Input):
    days: Annotated[int, Num(whole, minimum(1), maximum(366))] = 30


class MoneyMonthInput(Input):
    month: Annotated[str, Text(pattern(_MONTH, _MONTH_ERROR))]


class RemindOrderInput(StrictInput):
    order_id: str


class RemindBookingInput(StrictInput):
    booking_id: str


class RemindRegistrationInput(StrictInput):
    registration_id: str


class ClaimAnswerInput(Input):
    check_id: str | None = None
    order_id: str | None = None
    booking_id: str | None = None
    registration_id: str | None = None
    got: bool
    shown: list[str] | None = None


def _pick_remind(value: Any) -> Any:
    for cls in (RemindOrderInput, RemindBookingInput, RemindRegistrationInput):
        try:
            return cls.model_validate(value)
        except ValidationError:
            continue
    refuse()
    return None


RemindAny = Annotated[Any, BeforeValidator(_pick_remind)]


class RefundGotItInput(Input):
    refund_id: Annotated[str, Text(minimum(1), maximum(100))]


class LedgerInput(Input):
    timezone: Annotated[str | None, Text(maximum(64))] = None
    before: Annotated[str | None, Text(pattern(_MONTH))] = None
    message_refs: bool | None = None


class MessageRowInput(StrictInput):
    message_ref: Annotated[str, Text(minimum(1), maximum(600))]


@command(
    "payHow.get",
    access="provider",
    mutates=False,
    summary="How you get paid, in one place: Venmo, Zelle, Card payouts and Cash, each with whether it is on and a one-line summary (your own settings only), plus `ready`, which is only the stored pay-setup stamp (set the first time you save a Venmo handle, a Zelle contact or a QR code, or turn cash on; saving cash off never sets it). It does not say whether you can take bookings: cash is on by default, and a connected card can take bookings with no stamp. For booking readiness use the setup steps (`coach.setupSteps`). The edit commands and the Pay sheet use the same stored settings.",
)
async def pay_how_get(ctx: Context, data: NoInput) -> Any:
    return await get_paid(ctx.db, ctx.provider_id)


@command(
    "payHow.update",
    access="provider",
    mutates=True,
    summary="Set how players pay you outside the app: your Venmo username, and the email or mobile your Zelle uses (null clears).",
)
async def pay_how_update(ctx: Context, data: PayHowUpdateInput) -> Any:
    return await update_pay_how(
        ctx.provider_id,
        venmo_handle=data.venmo_handle if data.given("venmo_handle") else UNSET,
        zelle_contact=data.zelle_contact if data.given("zelle_contact") else UNSET,
        takes_cash=data.takes_cash,
    )


@command(
    "payHow.uploadQr",
    access="provider",
    mutates=True,
    summary="Upload your Venmo or Zelle QR code (a screenshot or photo, base64). We read the code and keep only what it says; the apps draw a clean QR from it.",
)
async def pay_how_upload_qr(ctx: Context, data: UploadQrInput) -> Any:
    return await upload_qr(ctx.db, ctx.provider_id, {"kind": data.kind, "data": data.data})


@command("payHow.removeQr", access="provider", mutates=True, summary="Remove your Venmo or Zelle QR code.")
async def pay_how_remove_qr(ctx: Context, data: RemoveQrInput) -> Any:
    return await remove_qr(ctx.provider_id, data.kind)


@command("payouts.connect", access="provider", mutates=True, assistant=False, summary="Get the link to set up (or finish setting up) payouts to your bank.")
async def payouts_connect(ctx: Context, data: NoInput) -> Any:
    return {"url": await start_payout_onboarding(ctx.provider_id)}


@command("payouts.refresh", access="provider", mutates=True, assistant=False, summary="Re-check whether your payout account can take payments.")
async def payouts_refresh(ctx: Context, data: NoInput) -> Any:
    return await refresh_payout_status(ctx.db, ctx.provider_id)


@command("plan.get", access="provider", mutates=False, summary="Your current plan (Free with a per-payment fee, or Pro monthly with no fee) and the options.")
async def plan_get(ctx: Context, data: NoInput) -> Any:
    return await plan_answer(ctx.db, ctx.provider_id)


@command("plan.subscribe", access="provider", mutates=True, assistant=False, summary="Get the checkout link to switch to Pro.")
async def plan_subscribe(ctx: Context, data: NoInput) -> Any:
    return {"url": await start_pro_subscription(ctx.db, ctx.provider_id)}


@command("plan.manage", access="provider", mutates=True, assistant=False, summary="Get the link to manage or cancel your Pro subscription.")
async def plan_manage(ctx: Context, data: NoInput) -> Any:
    return {"url": await billing_portal(ctx.db, ctx.provider_id)}


@command(
    "money.summary", access="provider", mutates=False, summary="Your money: collected, refunded, fees in the last N days (default 30), and who still owes you."
)
async def money_summary_cmd(ctx: Context, data: MoneySummaryInput) -> Any:
    return await money_summary(ctx.db, ctx.provider_id, data.days)


@command(
    "money.month",
    access="provider",
    mutates=False,
    summary="Your earnings for one calendar month (YYYY-MM, your time zone): collected, refunded, platform fees, net, disputes, paid outside the app, sessions taught, and every money row.",
)
async def money_month_cmd(ctx: Context, data: MoneyMonthInput) -> Any:
    return await money_month(ctx.db, ctx.provider_id, data.month)


@command(
    "money.monthCsv",
    access="provider",
    mutates=False,
    assistant=False,
    summary="A month of money rows as a CSV file (the same rows and totals as money.month).",
)
async def money_month_csv_cmd(ctx: Context, data: MoneyMonthInput) -> Any:
    return await money_month_csv(ctx.db, ctx.provider_id, data.month)


@command(
    "money.remind",
    access="provider",
    mutates=True,
    summary="Send one payment reminder for an exact booking, sign-up or whole order, only when payment is due and no recent reminder bars it. When the family already said they sent it, the reminder asks them to check their payment and the claim stays open.",
)
async def money_remind(ctx: Context, data: RemindAny) -> Any:
    if isinstance(data, RemindOrderInput):
        return await remind_to_pay(ctx.me, order_id=data.order_id)
    if isinstance(data, RemindBookingInput):
        return await remind_to_pay(ctx.me, booking_id=data.booking_id)
    assert isinstance(data, RemindRegistrationInput)
    return await remind_to_pay(ctx.me, registration_id=data.registration_id)


@command(
    "money.claimAnswer",
    access="provider",
    mutates=True,
    summary="Confirm that a payment a family said they sent (Venmo/Zelle) arrived, for a cancelled lesson or sign-up. It records the payment and sets up any money to send back; got false records that it never arrived and nothing goes back.",
)
async def money_claim_answer(ctx: Context, data: ClaimAnswerInput) -> Any:
    async with tx() as t:
        return await answer_claim(t, ctx.provider_id, data.check_id, data.order_id, data.booking_id, data.registration_id, data.got, data.shown)


@command(
    "money.refundGotIt",
    access="user",
    mutates=True,
    assistant=False,
    summary="Acknowledge a direct refund already marked sent to you. Only the payer can acknowledge it; repeating the action is safe.",
)
async def money_refund_got_it(ctx: Context, data: RefundGotItInput) -> Any:
    return await acknowledge_refund(ctx.db, ctx.user_id, data.refund_id)


@command(
    "payments.toPay",
    access="user",
    mutates=False,
    summary="What you (and your juniors) have to pay: lessons once they start, camps and tournaments from sign-up. Each item says how to pay, with a total.",
)
async def payments_to_pay(ctx: Context, data: NoInput) -> Any:
    return await family_to_pay(ctx.db, ctx.user_id)


@command(
    "money.ledger",
    access="user",
    mutates=False,
    summary="Your money as one list, from your side: what you pay (minus) and what you get paid (plus). Pending = to pay, sent and waiting, or card failed; Completed = paid, received and refunded, grouped by month in your time zone, newest first. A several-player order is one row. Pending, pendingCount and pendingIncomplete come with the first page only (no `before`). pendingIncomplete is true when the pending read found a payment it could not show as a row (for example a mixed or partly settled order); it never says which. On the first page false only means that read found no such row; it does not prove nothing is owed. With `before`, Pending is not read: pending is empty and false is a placeholder, not a completeness signal. Completed pages hold whole months only: nextBefore is the oldest month shown and goes back in as `before` for the next older months; a single month too large to show whole fails with unavailable and reason ledger_month_too_large instead of being cut. Each Pending row also carries actions and destination, read-only and taken from the same rules the commands enforce: actions lists only what the viewer may do now, each as an existing command with its exact target (an orderId only for a whole order the viewer pays or manages, otherwise one bookingId or registrationId that the command confines to that row) and, for I paid and Got it, the allowed methods; a shared order carries coach Got it for the exact order even before payment is due, and one order-scoped Remind only while due and not recently reminded, claimed or not; Money never offers Not yet or per-member payment actions on a shared order; a single held booking or sign-up carries checkout (the existing Pay command for that booking or sign-up) and, for the person who booked it, release (checkout.letGo); a held order carries neither, because those commands resolve a member to the whole order; a standalone booking whose chosen way the session no longer takes (not paid, no claim sent) carries changeMethod with the direct ways the session still takes, never an order member (the command changes one booking and would split the order’s one way to pay); actions are otherwise empty for payer rows whose claim is already sent, pay-later rows, rows of an order that is not shown whole, and anyone without authority. destination is the lesson or event page of that same row; for a whole order it is only the coach’s lesson or event page when every member is in that one session or camp, and null for the family’s orders, held rows and order members. For the coach only, a standalone booking (no order) paid outside the app by cash, Venmo or Zelle and whose pay window has not opened is also listed, with or without a payer claim, with Got it alone (never Remind): the same command, ways, default way, amount and confirmation as the existing coming-up row, only on this list. Completed payments have no destination and, for the coach, only a paid-outside receipt of exactly one booking or sign-up carries changePaid (the other ways, as the existing fix) and markNotPaid (with its confirmation); an order paid in one go, a receipt with a refund due, and every payer receipt carry none. An unsent direct refund is Pending for the coach with I refunded for exactly that obligation. Once sent, it is Completed for the coach and Pending for the payer with Got it until acknowledged. Card refunds and historical direct refunds already sent are Completed with no actions. This does not change the meaning of pendingIncomplete.",
)
async def money_ledger_cmd(ctx: Context, data: LedgerInput) -> Any:
    return await money_ledger(ctx.db, ctx.me, timezone=data.timezone, before=data.before, message_refs=data.message_refs)


@command(
    "money.messageRow",
    access="user",
    mutates=True,
    assistant=False,
    summary="Message the one person on a Money row. Send the `messageRef` that `money.ledger` returned for that row when asked with `messageRefs: true`. A row only gets one when every member of it has the same one other person, who is not you; package purchases and payments never do. It is good for a short while and only for the account it was issued to. The row is looked up again in your own Money list, and the usual rules for starting a conversation apply; it refuses, without starting one, when the row is gone, is a purchase or payment, or has no single other person.",
)
async def money_message_row(ctx: Context, data: MessageRowInput) -> Any:
    return {"threadId": await open_row_conversation(ctx.db, ctx.me, data.message_ref)}


@command(
    "payments.mine",
    access="user",
    mutates=False,
    summary="Your receipts (one per payment or family order, card and also Venmo, Zelle or cash your coach confirmed), the raw payment list, and the card on file.",
)
async def payments_mine(ctx: Context, data: NoInput) -> Any:
    return await payment_lists(ctx.db, ctx.me)


__all__ = ["order_commands"]
