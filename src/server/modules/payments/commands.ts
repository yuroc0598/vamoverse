import { answerClaimCheck } from './claim-checks'
import { familyReceipts } from './family-receipts'
import { authorizedLedgerRow, messageableCounterpart, moneyLedger } from './ledger'
import { checkMessageRef } from './message-ref'
import { startWithUser } from '../messaging/messages'
import { fail } from '../../errors'
import { familyToPay } from './to-pay'
import { z } from 'zod'
import { command } from '../../commands/define'
import { requireProvider } from '../providers/profile'
import { billingPortal, listMyPayments, moneySummary, refreshPayoutStatus, startPayoutOnboarding, startProSubscription } from './account'
import { tx } from '../../db'
import { remindNow } from '../bookings/owed'
import { remindRegistration } from '../events/signups'
import { MONTH_PATTERN, moneyMonth, moneyMonthCsv } from './month'
import { defaultPaymentMethod } from './core'
import { effectivePlan, PLANS } from './plans'
import { getPaid, MAX_QR_BASE64, removeQr, updatePayHow, uploadQr } from './payhow'
import { remindOrder } from './order-reminder'
import { acknowledgeRefund } from './refunds-due'

const qrKind = z.enum(['venmo', 'zelle'])

export const paymentCommands = {
  'payHow.get': command({
    summary: 'How you get paid, in one place: Venmo, Zelle, Card payouts and Cash, each with whether it is on and a one-line summary (your own settings only), plus `ready`, which is only the stored pay-setup stamp (set the first time you save a Venmo handle, a Zelle contact or a QR code, or turn cash on; saving cash off never sets it). It does not say whether you can take bookings: cash is on by default, and a connected card can take bookings with no stamp. For booking readiness use the setup steps (`coach.setupSteps`). The edit commands and the Pay sheet use the same stored settings.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => getPaid(db, actor.providerId),
  }),

  'payHow.update': command({
    summary: 'Set how players pay you outside the app: your Venmo username, and the email or mobile your Zelle uses (null clears).',
    access: 'provider',
    mutates: true,
    input: z.object({ venmoHandle: z.string().max(40).nullish(), zelleContact: z.string().max(254).nullish(), takesCash: z.boolean().optional() }),
    run: ({ actor, db }, input) => updatePayHow(db, actor.providerId, input),
  }),

  'payHow.uploadQr': command({
    summary: 'Upload your Venmo or Zelle QR code (a screenshot or photo, base64). We read the code and keep only what it says; the apps draw a clean QR from it.',
    access: 'provider',
    mutates: true,
    input: z.object({
      kind: qrKind,
      contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      data: z.string().min(1).max(MAX_QR_BASE64 * 2),
    }),
    run: ({ actor, db }, { kind, data }) => uploadQr(db, actor.providerId, { kind, data }),
  }),

  'payHow.removeQr': command({
    summary: 'Remove your Venmo or Zelle QR code.',
    access: 'provider',
    mutates: true,
    input: z.object({ kind: qrKind }),
    run: ({ actor, db }, { kind }) => removeQr(db, actor.providerId, kind),
  }),

  'payouts.connect': command({
    summary: 'Get the link to set up (or finish setting up) payouts to your bank.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: async ({ actor, db }) => ({ url: await startPayoutOnboarding(db, actor.providerId) }),
  }),

  'payouts.refresh': command({
    summary: 'Re-check whether your payout account can take payments.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: ({ actor, db }) => refreshPayoutStatus(db, actor.providerId),
  }),

  'plan.get': command({
    summary: 'Your current plan (Free with a per-payment fee, or Pro monthly with no fee) and the options.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      const provider = await requireProvider(db, actor.providerId)
      return { current: effectivePlan(provider), status: provider.planStatus, plans: PLANS }
    },
  }),

  'plan.subscribe': command({
    summary: 'Get the checkout link to switch to Pro.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: async ({ actor, db }) => ({ url: await startProSubscription(db, actor.providerId) }),
  }),

  'plan.manage': command({
    summary: 'Get the link to manage or cancel your Pro subscription.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: async ({ actor, db }) => ({ url: await billingPortal(db, actor.providerId) }),
  }),

  'money.summary': command({
    summary: 'Your money: collected, refunded, fees in the last N days (default 30), and who still owes you.',
    access: 'provider',
    mutates: false,
    input: z.object({ days: z.number().int().min(1).max(366).default(30) }),
    run: ({ actor, db }, { days }) => moneySummary(db, actor.providerId, days),
  }),

  'money.month': command({
    summary: 'Your earnings for one calendar month (YYYY-MM, your time zone): collected, refunded, platform fees, net, disputes, paid outside the app, sessions taught, and every money row.',
    access: 'provider',
    mutates: false,
    input: z.object({ month: z.string().regex(MONTH_PATTERN, 'Use a month like 2026-11.') }),
    run: ({ actor, db }, { month }) => moneyMonth(db, actor.providerId, month),
  }),

  'money.monthCsv': command({
    summary: 'A month of money rows as a CSV file (the same rows and totals as money.month).',
    access: 'provider',
    mutates: false,
    assistant: false,
    input: z.object({ month: z.string().regex(MONTH_PATTERN, 'Use a month like 2026-11.') }),
    run: ({ actor, db }, { month }) => moneyMonthCsv(db, actor.providerId, month),
  }),

  'money.remind': command({
    summary: 'Send one payment reminder for an exact booking, sign-up or whole order, only when payment is due and no recent reminder bars it. When the family already said they sent it, the reminder asks them to check their payment and the claim stays open.',
    access: 'provider',
    mutates: true,
    input: z.union([z.strictObject({ orderId: z.string() }), z.strictObject({ bookingId: z.string() }), z.strictObject({ registrationId: z.string() })]),
    run: ({ actor }, input) => tx((t) => 'orderId' in input
      ? remindOrder(t, actor, input.orderId)
      : 'bookingId' in input
        ? remindNow(t, actor.providerId, input.bookingId, actor.userId)
        : remindRegistration(t, actor.providerId, input.registrationId, actor.userId)),
  }),

  'money.claimAnswer': command({
    summary: 'Confirm that a payment a family said they sent (Venmo/Zelle) arrived, for a cancelled lesson or sign-up (got is always true). It records the payment and sets up any money to send back; there is no negative answer.',
    access: 'provider',
    mutates: true,
    input: z.object({ checkId: z.string(), got: z.literal(true) }),
    run: ({ actor }, { checkId }) => tx((t) => answerClaimCheck(t, actor.providerId, checkId)),
  }),

  'money.refundGotIt': command({
    summary: 'Acknowledge a direct refund already marked sent to you. Only the payer can acknowledge it; repeating the action is safe.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ refundId: z.string().min(1).max(100) }),
    run: ({ actor, db }, { refundId }) => acknowledgeRefund(db, actor.userId, refundId),
  }),

  'payments.toPay': command({
    summary: 'What you (and your juniors) have to pay: lessons once they start, camps and tournaments from sign-up. Each item says how to pay, with a total.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      return familyToPay(db, actor.userId)
    },
  }),

  'money.ledger': command({
    summary: 'Your money as one list, from your side: what you pay (minus) and what you get paid (plus). Pending = to pay, sent and waiting, or card failed; Completed = paid, received and refunded, grouped by month in your time zone, newest first. A several-player order is one row. Pending, pendingCount and pendingIncomplete come with the first page only (no `before`). pendingIncomplete is true when the pending read found a payment it could not show as a row (for example a mixed or partly settled order); it never says which. On the first page false only means that read found no such row; it does not prove nothing is owed. With `before`, Pending is not read: pending is empty and false is a placeholder, not a completeness signal. Completed pages hold whole months only: nextBefore is the oldest month shown and goes back in as `before` for the next older months; a single month too large to show whole fails with unavailable and reason ledger_month_too_large instead of being cut. Each Pending row also carries actions and destination, read-only and taken from the same rules the commands enforce: actions lists only what the viewer may do now, each as an existing command with its exact target (an orderId only for a whole order the viewer pays or manages, otherwise one bookingId or registrationId that the command confines to that row) and, for I paid and Got it, the allowed methods; a shared order carries coach Got it for the exact order even before payment is due, and one order-scoped Remind only while due and not recently reminded, claimed or not; Money never offers Not yet or per-member payment actions on a shared order; a single held booking or sign-up carries checkout (the existing Pay command for that booking or sign-up) and, for the person who booked it, release (checkout.letGo); a held order carries neither, because those commands resolve a member to the whole order; a standalone booking whose chosen way the session no longer takes (not paid, no claim sent) carries changeMethod with the direct ways the session still takes, never an order member (the command changes one booking and would split the order’s one way to pay); actions are otherwise empty for payer rows whose claim is already sent, pay-later rows, rows of an order that is not shown whole, and anyone without authority. destination is the lesson or event page of that same row; for a whole order it is only the coach’s lesson or event page when every member is in that one session or camp, and null for the family’s orders, held rows and order members. For the coach only, a standalone booking (no order) paid outside the app by cash, Venmo or Zelle and whose pay window has not opened is also listed, with or without a payer claim, with Got it alone (never Remind): the same command, ways, default way, amount and confirmation as the existing coming-up row, only on this list. Completed payments have no destination and, for the coach, only a paid-outside receipt of exactly one booking or sign-up carries changePaid (the other ways, as the existing fix) and markNotPaid (with its confirmation); an order paid in one go, a receipt with a refund due, and every payer receipt carry none. An unsent direct refund is Pending for the coach with I refunded for exactly that obligation. Once sent, it is Completed for the coach and Pending for the payer with Got it until acknowledged. Card refunds and historical direct refunds already sent are Completed with no actions. This does not change the meaning of pendingIncomplete.',
    access: 'user',
    mutates: false,
    input: z.object({ timezone: z.string().max(64).nullish(), before: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullish(), messageRefs: z.boolean().nullish() }),
    run: ({ actor, db }, input) => moneyLedger(db, actor, input),
  }),

  'money.messageRow': command({
    summary: 'Message the one person on a Money row. Send the `messageRef` that `money.ledger` returned for that row when asked with `messageRefs: true`. A row only gets one when every member of it has the same one other person, who is not you; package purchases and payments never do. It is good for a short while and only for the account it was issued to. The row is looked up again in your own Money list, and the usual rules for starting a conversation apply; it refuses, without starting one, when the row is gone, is a purchase or payment, or has no single other person.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ messageRef: z.string().min(1).max(600) }).strict(),
    run: async ({ actor, db }, { messageRef }) => {
      const checked = checkMessageRef(messageRef, actor.userId)
      if (checked.kind === 'expired') throw fail.conflict('This payment may have changed. Refresh Money and try again.', { reason: 'message_ref_expired' })
      if (checked.kind !== 'ok') throw fail.notFound('Payment')
      const row = await authorizedLedgerRow(db, actor, { timezone: checked.claim.timezone, before: checked.claim.before, rowId: checked.claim.rowId })
      const target = row ? messageableCounterpart(row, actor.userId) : null
      if (!target) throw fail.notFound('Payment')
      return { threadId: await startWithUser(db, actor, target) }
    },
  }),

  'payments.mine': command({
    summary: 'Your receipts (one per payment or family order, card and also Venmo, Zelle or cash your coach confirmed), the raw payment list, and the card on file.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => ({ receipts: await familyReceipts(db, actor.userId), payments: await listMyPayments(db, actor), card: await defaultPaymentMethod(db, actor.userId) }),
  }),
}
