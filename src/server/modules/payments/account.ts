import { openClaimChecks, type ClaimCheckRow } from './claim-checks'
import { feeLabel } from './plans'
import { MARK_PAID_COPY, CLAIMS_COPY  } from '@/lib/format'
import { openClaims, type ClaimRow } from './claims-list'
import { formatDateTime } from '@/lib/time'
import { type OutsideMethod, markPaidWaysFor } from './paid-fix'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { getProcessor } from './processor'
import { applyAccountStatus } from './settlement'
import { customerFor, PAYMENT_COLUMNS, type Payment } from './core'
import { canRemind, listOwed, listUpcomingUnpaid, remindedText, whoText } from '../bookings/owed'
import { providerTimeZone, requireProvider } from '../providers/profile'
import { moneyRows, moneyTotals, type MoneyRow } from './month'
import { sentClaimOf, unclaimed, type SentClaim } from './direct'
import { listToRefund, type ToRefund } from './refunds-due'
import { listOwedRegistrations, type OwedRegistration } from '../events/signups'
import { comingUpTitle, INVITE_COPY, lessonWhat, markPaidConfirm, notPaidTitle, notPaidTodo, PAY_METHOD_LABELS } from '@/lib/format'

async function providerRow(db: Db, providerId: string) {
  const row = await maybeOne<{ accountId: string | null; email: string | null; userId: string }>(db,
    `SELECT pr.stripe_account_id AS "accountId", u.email, u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  return row
}

export async function startPayoutOnboarding(db: Db, providerId: string): Promise<string> {
  const processor = await getProcessor()
  const row = await providerRow(db, providerId)
  let accountId = row.accountId
  if (!accountId) {
    accountId = await processor.createConnectedAccount({ id: providerId, email: row.email })
    await db.query(`UPDATE providers SET stripe_account_id = $2 WHERE id = $1 AND stripe_account_id IS NULL`, [providerId, accountId])
  }
  return processor.onboardingLink(accountId, providerId)
}

export async function refreshPayoutStatus(db: Db, providerId: string): Promise<{ chargesEnabled: boolean; payoutsEnabled: boolean }> {
  const row = await providerRow(db, providerId)
  if (!row.accountId) return { chargesEnabled: false, payoutsEnabled: false }
  const status = await (await getProcessor()).accountStatus(row.accountId)
  await applyAccountStatus(db, row.accountId, status.chargesEnabled, status.payoutsEnabled)
  return status
}

async function providerCustomer(db: Db, providerId: string): Promise<string> {
  return customerFor(db, (await providerRow(db, providerId)).userId)
}

export async function startProSubscription(db: Db, providerId: string): Promise<string> {
  return (await getProcessor()).subscriptionCheckout({ providerId, customerId: await providerCustomer(db, providerId) })
}

export async function billingPortal(db: Db, providerId: string): Promise<string> {
  return (await getProcessor()).billingPortal(await providerCustomer(db, providerId), providerId)
}

export interface MoneySummary {
  collectedCents: number
  paidOutsideCents: number
  rows: (MoneyRow & PlayerLink)[]
  refundedCents: number
  feesCents: number
  processingFeesCents: number
  owedCents: number
  owed: {
    bookingId: string; sessionId: string; playerName: string; whoText: string; sessionTitle: string; startsAt: Date
    amountCents: number
    payMethod: string | null; paymentStatus: string
    lastRemindedAt: Date | null; remindersSent: number
    remindedText: string | null
    canRemind: boolean
    canPayByCard: boolean
    sentClaim: SentClaim | null
    markPaidConfirm: string
    markPaidMethods: OutsideMethod[]
    markPaidMethod: OutsideMethod | null
    actions: { notReceived: boolean; markPaid: boolean }
    markPaidLabel: string
    notReceivedLabel: string
    playerId: string | null
    student: boolean
  }[]
  recent: (Payment & { payerName: string } & PlayerLink)[]
  owedEvents: (OwedRegistration & PlayerLink)[]
  toRefund: (ToRefund & PlayerLink)[]
  notPaidPlayers: number
  notPaidTodo: string | null
  notPaidTitle: string
  claims: { title: string; rows: (ClaimRow & PlayerLink)[] } | null
  claimChecks: { title: string; rows: ClaimCheckRow[] } | null
  feeLabel: string
  comingUp: { title: string; amountCents: number; rows: ({ bookingId: string; sessionId: string; whoText: string; sessionTitle: string; startsAt: Date; amountCents: number; payMethod: string | null; methodText: string | null; markPaidConfirm: string; markPaidMethods: OutsideMethod[]; markPaidMethod: OutsideMethod | null; markPaidLabel: string; actions: { markPaid: boolean } } & PlayerLink)[] } | null
}

type PlayerLink = { playerId: string | null; student: boolean }

async function playerLinks(db: Db, providerId: string, ids: { bookingIds: (string | null)[]; registrationIds: (string | null)[]; paymentIds: (string | null)[] }): Promise<Map<string, PlayerLink>> {
  const clean = (list: (string | null)[]) => [...new Set(list.filter((x): x is string => Boolean(x)))]
  const rows = await db.query<{ key: string; playerId: string | null; student: boolean }>(
    `WITH t AS (
       SELECT 'b:' || b.id AS key, b.player_id FROM bookings b WHERE b.id = ANY($2)
       UNION ALL SELECT 'r:' || r.id, r.player_id FROM event_registrations r WHERE r.id = ANY($3)
       UNION ALL SELECT 'p:' || p.id, COALESCE(b.player_id, r.player_id) FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id WHERE p.id = ANY($4))
     SELECT t.key, t.player_id AS "playerId", EXISTS (SELECT 1 FROM clients c WHERE c.provider_id = $1 AND c.player_id = t.player_id AND c.status = 'active') AS student FROM t`,
    [providerId, clean(ids.bookingIds), clean(ids.registrationIds), clean(ids.paymentIds)])
  return new Map(rows.map((r) => [r.key, { playerId: r.playerId, student: r.student }]))
}

const cardTrouble = (o: { paymentStatus: string; payMethod: string | null; startsAt: Date | string }) =>
  o.paymentStatus === 'failed' || o.paymentStatus === 'charging' || (o.payMethod === 'card' && new Date(o.startsAt).getTime() <= Date.now())

export async function moneySummary(db: Db, providerId: string, days = 30): Promise<MoneySummary> {
  const timeZone = await providerTimeZone(db, providerId)
  const to = new Date()
  const rows = await moneyRows(db, providerId, timeZone, new Date(to.getTime() - days * 86_400_000), to)
  const totals = moneyTotals(rows)
  const owed = (await listOwed(db, providerId)).filter((o) => !(o.playerOwes && sentClaimOf(o) && unclaimed(o.amountCents, sentClaimOf(o)) === 0)).map((o) => {
    const sentClaim = o.playerOwes ? sentClaimOf(o) : null
    return {
      bookingId: o.bookingId, sessionId: o.sessionId, playerName: o.playerName, whoText: whoText(o.playerName, o.payerName), sessionTitle: o.sessionTitle, startsAt: o.startsAt, amountCents: unclaimed(o.amountCents, sentClaim),
      payMethod: o.payMethod, paymentStatus: o.paymentStatus, lastRemindedAt: o.lastRemindedAt, remindersSent: o.remindersSent, remindedText: remindedText(o.lastRemindedAt, timeZone),
      canRemind: canRemind(o), canPayByCard: o.canPayByCard, sentClaim,
      markPaidConfirm: markPaidConfirm(o.playerName, unclaimed(o.amountCents, sentClaim) || o.amountCents, lessonWhat(o.sessionTitle, o.startsAt, timeZone)),
      markPaidMethods: markPaidWaysFor(o.acceptedMethods, cardTrouble(o)), markPaidMethod: markPaidWaysFor(o.acceptedMethods, cardTrouble(o)).find((m) => m === (o.sentMethod ?? o.payMethod)) ?? null,
      actions: { notReceived: Boolean(sentClaim), markPaid: true },
      markPaidLabel: sentClaim ? MARK_PAID_COPY.gotIt : MARK_PAID_COPY.button, notReceivedLabel: MARK_PAID_COPY.notYet,
    }
  })
  const upcoming = (await listUpcomingUnpaid(db, providerId)).map((o) => {
    const amountCents = unclaimed(o.amountCents, o.playerOwes ? sentClaimOf(o) : null)
    return {
      bookingId: o.bookingId, sessionId: o.sessionId, whoText: whoText(o.playerName, o.payerName), sessionTitle: o.sessionTitle, startsAt: o.startsAt, amountCents, payMethod: o.payMethod,
      methodText: o.paymentStatus === 'charging' ? INVITE_COPY.charging : o.payMethod === 'card' && o.cardTiming === 'day_before' ? INVITE_COPY.chargedOn.replace('{date}', formatDateTime(new Date(new Date(o.startsAt).getTime() - o.cancelWindowHours * 3_600_000), timeZone, { hour: undefined, minute: undefined }))
        : o.payMethod ? PAY_METHOD_LABELS[o.payMethod] : null,
      markPaidConfirm: markPaidConfirm(o.playerName, amountCents || o.amountCents, lessonWhat(o.sessionTitle, o.startsAt, timeZone)), actions: { markPaid: !(o.paymentStatus === 'charging' || (o.payMethod === 'card' && o.cardTiming === 'day_before')) },
      markPaidMethods: markPaidWaysFor(o.acceptedMethods, cardTrouble(o)), markPaidMethod: markPaidWaysFor(o.acceptedMethods, cardTrouble(o)).find((m) => m === o.payMethod) ?? null,
      markPaidLabel: o.playerOwes && sentClaimOf(o) ? MARK_PAID_COPY.gotIt : MARK_PAID_COPY.button,
    }
  }).filter((o) => o.amountCents > 0 || o.methodText === INVITE_COPY.charging)
  const upcomingCents = upcoming.reduce((sum, o) => sum + o.amountCents, 0)
  const recent = await db.query<Payment & { payerName: string }>(
    `SELECT ${PAYMENT_COLUMNS}, u.display_name AS "payerName" FROM payments p JOIN users u ON u.id = p.payer_user_id
     WHERE p.provider_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' AND p.created_at > now() - make_interval(days => $2)
     ORDER BY p.created_at DESC LIMIT 50`, [providerId, days])
  const owedEvents = (await listOwedRegistrations(db, providerId)).filter((o) => !(o.sentClaim && o.amountCents === 0))
  const toRefund = await listToRefund(db, providerId)
  const unpaid = [...owed, ...owedEvents].filter((o) => o.amountCents > 0)
  const owedCents = unpaid.reduce((sum, o) => sum + o.amountCents, 0)
  const notPaidPlayers = new Set(unpaid.map((o) => o.playerName.trim().toLowerCase())).size
  const who = await playerLinks(db, providerId, {
    bookingIds: [...owed.map((o) => o.bookingId), ...upcoming.map((o) => o.bookingId), ...toRefund.map((r) => r.bookingId), ...recent.map((r) => r.bookingId)],
    registrationIds: [...owedEvents.map((o) => o.registrationId), ...toRefund.map((r) => r.registrationId), ...recent.map((r) => r.registrationId)],
    paymentIds: rows.map((r) => r.paymentId),
  })
  const tag = (ref: { bookingId?: string | null; registrationId?: string | null; paymentId?: string | null }) =>
    (ref.bookingId && who.get(`b:${ref.bookingId}`)) || (ref.registrationId && who.get(`r:${ref.registrationId}`)) || (ref.paymentId && who.get(`p:${ref.paymentId}`)) || { playerId: null, student: false }
  const claims = await openClaims(db, providerId)
  const claimWho = claims ? await playerLinks(db, providerId, { bookingIds: claims.rows.map((r) => r.bookingId ?? r.bookingIds[0] ?? null), registrationIds: claims.rows.map((r) => r.registrationId ?? r.registrationIds[0] ?? null), paymentIds: [] }) : new Map()
  return {
    collectedCents: totals.collectedCents, refundedCents: totals.refundedCents, feesCents: totals.platformFeesCents, processingFeesCents: totals.processingFeesCents,
    paidOutsideCents: totals.paidOutsideCents, rows: rows.map((r) => ({ ...r, ...tag(r) })),
    owedCents, owed: owed.map((o) => ({ ...o, ...tag(o) })), recent: recent.map((r) => ({ ...r, ...tag(r) })), owedEvents: owedEvents.map((o) => ({ ...o, ...tag(o) })), toRefund: toRefund.map((r) => ({ ...r, ...tag(r) })),
    notPaidPlayers, notPaidTodo: owedCents > 0 ? notPaidTodo(notPaidPlayers, owedCents) : null, notPaidTitle: notPaidTitle(owedCents),
    claims: claims ? { ...claims, rows: claims.rows.map((r) => ({ ...r, ...((claimWho.get(`b:${r.bookingId ?? r.bookingIds[0]}`) ?? claimWho.get(`r:${r.registrationId ?? r.registrationIds[0]}`)) ?? { playerId: null, student: false }) })) } : null,
    claimChecks: await claimChecksGroup(db, providerId),
    feeLabel: feeLabel((await requireProvider(db, providerId)).plan),
    comingUp: upcoming.length ? { title: comingUpTitle(upcoming.length, upcomingCents), amountCents: upcomingCents, rows: upcoming.map((o) => ({ ...o, ...tag(o) })) } : null,
  }
}

export async function listMyPayments(db: Db, actor: Actor): Promise<(Payment & { providerName: string })[]> {
  return db.query<Payment & { providerName: string }>(
    `SELECT ${PAYMENT_COLUMNS}, u.display_name AS "providerName" FROM payments p
     JOIN providers pr ON pr.id = p.provider_id JOIN users u ON u.id = pr.user_id
     WHERE p.payer_user_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' ORDER BY p.created_at DESC LIMIT 100`, [actor.userId])
}

async function claimChecksGroup(db: Db, providerId: string): Promise<{ title: string; rows: ClaimCheckRow[] } | null> {
  const rows = await openClaimChecks(db, providerId)
  return rows.length ? { title: CLAIMS_COPY.checksTitle, rows } : null
}
