import { EVENT_KIND_LABELS } from '@/lib/events-format'
import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import type { DirectMethod, PayMethod } from '@/lib/pay-methods'
import { choosePayMethod } from '../payments/payhow'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { createCheckoutPayment, requestRefund } from '../payments/core'
import type { Effects } from '../bookings/engine'
import type { Actor } from '../users/accounts'
import { assertJuniorBookable } from '../users/guardians'
import { requireManagedPlayer } from '../users/players'
import { eventSpan, getEventRow, requireEventRow, REG_OPEN_SQL, type EventRow } from './events'
import { registrationPath } from './links'
import { entryForCode, newPartnerCode, onEntryClosing, pairRegistrations, pairWaitingPartner } from './pairing'
import { currentWaiver, eligibilityFor, INELIGIBLE_MESSAGES, limitsFor, listOptions, signupState, REGISTRATION_COLUMNS, REGISTRATION_FROM, type RegistrationView } from './views'
import { addRefundDue } from '../payments/refunds-due'
import { claimCoachText, claimLeft, claimPreviewText, claimColumns, clearClaimIfSettled, CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD, paidByCardTooText, sentClaimOf, type ClaimColumns, type SentClaim } from '../payments/direct'

const HOLD_MS = 30 * 60_000
const OFFER_MS = 12 * 3_600_000
const noEffects = (): Effects => ({ refunds: [], charges: [] })

export interface RegistrationRow extends ClaimColumns {
  id: string; eventId: string; optionId: string; providerId: string; playerId: string | null; playerName: string; bookedByUserId: string
  status: RegistrationView['status']; payMethod: PayMethod | null; priceCents: number; paymentStatus: string
  balanceDueCents: number | null; photoConsent: boolean; dayIds: string[]; paidCents: number; paidExternalCents: number; feeLeftCents: number
}

export const FEE_LEFT_SQL = `(SELECT COALESCE(sum(p.processing_fee_cents - p.fee_refund_requested_cents), 0) FROM payments p
     WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded'))::int`

const ROW_COLUMNS = `r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.provider_id AS "providerId", r.player_id AS "playerId",
  r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId", r.status, r.pay_method AS "payMethod", r.price_cents AS "priceCents",
  r.payment_status AS "paymentStatus", r.balance_due_cents AS "balanceDueCents", r.photo_consent AS "photoConsent", o.day_ids AS "dayIds", r.paid_external_cents AS "paidExternalCents", ${claimColumns('r')},
  (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p
     WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS "paidCents",
  ${FEE_LEFT_SQL} AS "feeLeftCents"`

export async function getRegistration(db: Db, id: string, opts: { forUpdate?: boolean } = {}): Promise<RegistrationRow | null> {
  return maybeOne<RegistrationRow>(db, `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.id = $1${opts.forUpdate ? ' FOR UPDATE OF r' : ''}`, [id])
}

export async function requireRegistration(db: Db, id: string): Promise<RegistrationRow> {
  const r = await getRegistration(db, id)
  if (!r) throw fail.notFound('Sign-up')
  return r
}

export async function registrationView(db: Db, id: string): Promise<RegistrationView> {
  return (await maybeOne<RegistrationView>(db, `SELECT ${REGISTRATION_COLUMNS} ${REGISTRATION_FROM} WHERE r.id = $1`, [id]))!
}

async function lockRegistration(t: Db, id: string): Promise<{ event: EventRow; reg: RegistrationRow }> {
  const first = await requireRegistration(t, id)
  const event = await requireEventRow(t, first.eventId, { forUpdate: true })
  return { event, reg: (await getRegistration(t, id, { forUpdate: true }))! }
}

async function notifyBooker(t: Db, reg: Pick<RegistrationRow, 'id' | 'bookedByUserId'>, kind: string, title: string, body: string, dedupe?: string) {
  await enqueue(t, { userId: reg.bookedByUserId, kind, title, body, link: registrationPath(reg.id), dedupeKey: dedupe ?? null })
}

async function notifyHosts(t: Db, event: EventRow, kind: string, title: string, body: string, opts: { link?: string; dedupe?: string; coHostsOnly?: boolean } = {}) {
  const hosts = await t.query<{ userId: string }>(
    `SELECT user_id AS "userId" FROM event_hosts WHERE event_id = $1 AND status = 'accepted' AND user_id IS NOT NULL${opts.coHostsOnly ? ` AND role = 'cohost'` : ''}`, [event.id])
  for (const h of hosts) await enqueue(t, { userId: h.userId, kind, title, body, link: opts.link ?? `/events/${event.id}?tab=signups`, dedupeKey: opts.dedupe ? `${opts.dedupe}:${h.userId}` : null })
}

async function announceConfirmed(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'bookedByUserId' | 'playerName' | 'photoConsent'>, optionLabel: string) {
  await notifyBooker(t, reg, 'event.registered', `You’re signed up: ${event.title}`, `${reg.playerName} · ${optionLabel}.`, `event.registered:${reg.id}`)
  await notifyHosts(t, event, 'event.signup', `${reg.playerName} signed up for ${event.title}`, `${optionLabel}.${reg.photoConsent ? '' : ' No photos.'}`, { dedupe: `event.signup:${reg.id}` })
}

const optionLabel = async (db: Db, optionId: string) => (await maybeOne<{ label: string }>(db, `SELECT label FROM event_options WHERE id = $1`, [optionId]))?.label ?? ''

export interface RegisterInput {
  eventId: string; optionId: string; playerId: string; photoConsent: boolean
  waiver?: { waiverId: string; signatureName: string; agree: true } | null
  partner?: { inviteCode: string } | { lookingForPartner: true } | null
  method?: PayMethod | null
}

export async function register(t: Db, actor: Actor, input: RegisterInput, ip: string | null): Promise<{ registrationId: string; paymentId: string | null; message: string }> {
  const event = await requireEventRow(t, input.eventId, { forUpdate: true })
  const span = await eventSpan(t, event.id)
  const state = signupState(event, span?.firstStartsAt ?? null)
  if (!state.open) throw fail.forbidden(INELIGIBLE_MESSAGES[state.reason!], { reason: state.reason! })
  const options = await listOptions(t, event)
  const option = options.find((o) => o.id === input.optionId)
  if (!option) throw fail.notFound('Option')
  const player = await requireManagedPlayer(t, actor, input.playerId)
  const existing = await maybeOne<{ id: string; status: string }>(t,
    `SELECT id, status FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND status IN ${REG_OPEN_SQL}`, [option.id, player.id])
  if (existing) {
    const pending = await maybeOne<{ id: string }>(t, `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'`, [existing.id])
    return { registrationId: existing.id, paymentId: pending?.id ?? null, message: 'Already signed up.' }
  }
  try { await assertJuniorBookable(t, player) } catch { throw fail.forbidden(INELIGIBLE_MESSAGES.consent_missing, { reason: 'consent_missing' }) }
  const ageDate = event.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
  const eligibility = eligibilityFor(limitsFor(event, option), player, { ageOnDate: ageDate, seatsLeft: option.seatsLeft, open: true, alreadyRegistered: false })
  if (!eligibility.eligible) throw fail.forbidden(eligibility.message ?? 'Not eligible.', { reason: eligibility.reason ?? 'not_eligible', playerId: player.id })
  const doubles = option.division?.format === 'doubles'
  if (input.partner && !doubles) throw fail.badRequest('Partners are only for doubles divisions.', { reason: 'partner_invalid' })
  const partnerOf = input.partner && 'inviteCode' in input.partner ? await entryForCode(t, option.id, input.partner.inviteCode) : null
  const waiver = await currentWaiver(t, event.id)
  if (waiver) {
    if (!input.waiver) throw fail.badRequest('Read and agree to the waiver to sign up.', { reason: 'waiver_required' })
    if (input.waiver.waiverId !== waiver.id) throw fail.conflict('The waiver was updated while you were signing up. Please read the new version.', { reason: 'waiver_outdated' })
  }
  const price = option.currentPriceCents
  const choice = choosePayMethod({ priceCents: price, methods: event.methods, takesCards: event.takesCards }, input.method)
  const waitlist = eligibility.waitlist
  const status = waitlist ? 'waitlisted' : choice.payMethod === 'card' ? 'held' : 'confirmed'
  const paymentStatus = choice.payMethod ? 'due' : 'none'
  const id = newId('reg')
  const looking = Boolean(input.partner && 'lookingForPartner' in input.partner)
  await t.query(
    `INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,
       payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,
       looking_for_partner, partner_invite_code, waiting_partner_registration_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
    [id, event.id, option.id, event.creatorProviderId, player.id, player.displayName, actor.userId, status, choice.payMethod, price, paymentStatus,
      status === 'held' ? new Date(Date.now() + HOLD_MS) : null, waitlist ? new Date() : null, input.photoConsent,
      waiver?.id ?? null, waiver ? input.waiver!.signatureName : null, waiver ? actor.userId : null, waiver ? new Date() : null, waiver ? ip : null,
      doubles && looking, doubles ? newPartnerCode() : null, partnerOf && waitlist ? partnerOf : null])
  const paired = Boolean(partnerOf) && !waitlist
  if (partnerOf && !waitlist) await pairRegistrations(t, partnerOf, id, 'link')
  let paymentId: string | null = null
  if (status === 'held') {
    paymentId = await createCheckoutPayment(t, { providerId: event.creatorProviderId, payerUserId: actor.userId, purpose: 'event', amountCents: price, registrationId: id })
  } else if (status === 'confirmed') {
    await announceConfirmed(t, event, { id, bookedByUserId: actor.userId, playerName: player.displayName, photoConsent: input.photoConsent }, option.label)
  }
  const message = waitlist ? `Full right now, so you’re on the waitlist. We’ll let you know the moment a spot opens.${partnerOf ? ' You’ll be paired with your partner when you get a spot, if they’re still free.' : ''}`
    : status === 'held' ? 'Complete payment to confirm the spot.' : `${player.displayName} is signed up.${paired ? ' Partner confirmed.' : ''}`
  return { registrationId: id, paymentId, message }
}

async function promoteEventWaitlist(t: Db, event: EventRow): Promise<void> {
  const span = await eventSpan(t, event.id)
  if (!signupState({ status: event.status, signupDeadline: null }, span?.firstStartsAt ?? null).open) return
  const waiting = await t.query<RegistrationRow>(
    `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND r.status = 'waitlisted' ORDER BY r.waitlisted_at, r.created_at FOR UPDATE OF r`, [event.id])
  for (const reg of waiting) {
    const option = (await listOptions(t, event)).find((o) => o.id === reg.optionId)
    if (!option || option.seatsLeft <= 0 || (option.division && option.division.drawStatus !== 'none')) continue
    const price = option.currentPriceCents
    if (reg.payMethod === 'card') {
      const latest = new Date(span!.firstStartsAt).getTime() - 3_600_000
      const expires = new Date(Math.max(Date.now() + HOLD_MS, Math.min(Date.now() + OFFER_MS, latest)))
      await t.query(`UPDATE event_registrations SET status = 'offered', price_cents = $2, offer_expires_at = $3, updated_at = now() WHERE id = $1`, [reg.id, price, expires])
      await notifyBooker(t, reg, 'event.waitlist_offered', `A spot opened: ${event.title}`, `${reg.playerName} · ${option.label}. Claim it by ${formatDateTime(expires, event.timezone)}.`, `event.offered:${reg.id}`)
    } else {
      await t.query(`UPDATE event_registrations SET status = 'confirmed', price_cents = $2, updated_at = now() WHERE id = $1`, [reg.id, price])
      await pairWaitingPartner(t, reg.id)
      await notifyBooker(t, reg, 'event.waitlist_confirmed', `You’re in: ${event.title}`, `${reg.playerName} · ${option.label}. A spot opened.`, `event.waitlist_confirmed:${reg.id}`)
      await notifyHosts(t, event, 'event.signup', `${reg.playerName} signed up for ${event.title}`, `${option.label} (from the waitlist).${reg.photoConsent ? '' : ' No photos.'}`, { dedupe: `event.signup:${reg.id}` })
    }
  }
}

async function cancelPendingCheckouts(t: Db, registrationId: string) {
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'`, [registrationId])
}

async function refundUpTo(t: Db, regId: string, cents: number, effects: Effects, withFee: boolean): Promise<{ cents: number; backCents: number }> {
  if (cents <= 0) return { cents: 0, backCents: 0 }
  const payments = await t.query<{ id: string; refundable: number }>(
    `SELECT id, amount_cents - refund_requested_cents AS refundable FROM payments
     WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC`, [regId])
  let left = cents
  let backCents = 0
  for (const p of payments) {
    if (left <= 0) break
    const amount = Math.min(left, p.refundable)
    backCents += await requestRefund(t, p.id, amount, { withFee })
    effects.refunds.push(p.id)
    left -= amount
  }
  return { cents: cents - left, backCents }
}

function statusAfterClosing(reg: Pick<RegistrationRow, 'paymentStatus' | 'paidCents'>, refunded: number): string {
  if (refunded > 0 && refunded >= reg.paidCents) return 'refunded'
  if (reg.paymentStatus === 'due' || reg.paymentStatus === 'failed') return reg.paidCents - refunded > 0 ? 'paid' : 'none'
  return reg.paymentStatus
}

function moneyState(reg: Pick<RegistrationRow, 'status' | 'paymentStatus' | 'paidCents' | 'paidExternalCents'>, price: number, refunded = 0): { paymentStatus: string; balance: number } {
  if (reg.paymentStatus === 'waived') return { paymentStatus: 'waived', balance: 0 }
  if (reg.paymentStatus === 'none' && price === 0) return { paymentStatus: 'none', balance: 0 }
  const card = reg.paidCents - refunded
  const balance = Math.max(0, price - card - reg.paidExternalCents)
  if (balance > 0) return { paymentStatus: reg.paymentStatus === 'failed' ? 'failed' : 'due', balance }
  if (card > 0) return { paymentStatus: 'paid', balance: 0 }
  if (reg.paidExternalCents > 0) return { paymentStatus: 'paid_external', balance: 0 }
  return { paymentStatus: price === 0 ? 'waived' : reg.paymentStatus, balance: 0 }
}

const directMethodOf = (reg: Pick<RegistrationRow, 'payMethod'>, claim: SentClaim | null): DirectMethod =>
  claim?.method ?? (reg.payMethod === 'venmo' || reg.payMethod === 'zelle' ? reg.payMethod : 'cash')

async function owesBack(t: Db, reg: Pick<RegistrationRow, 'id' | 'providerId' | 'payMethod'>, outsideCents: number, claim: SentClaim | null, claimCents: number, reason: string): Promise<void> {
  const target = { registrationId: reg.id }
  await addRefundDue(t, { providerId: reg.providerId, target, cents: outsideCents, method: directMethodOf(reg, null), reason })
  if (claim) await addRefundDue(t, { providerId: reg.providerId, target, cents: claimCents, method: claim.method, reason, fromClaim: true })
}

interface Settled { refundedCents: number; balanceDueCents: number; outsideBackCents: number }

async function settleToPrice(t: Db, reg: RegistrationRow, newPrice: number, effects: Effects): Promise<Settled> {
  const excess = reg.paymentStatus === 'waived' ? 0 : reg.paidCents + reg.paidExternalCents - newPrice
  const refund = await refundUpTo(t, reg.id, Math.min(excess, reg.paidCents), effects, true)
  const refundedCents = refund.backCents
  const outsideBackCents = Math.max(0, Math.min(reg.paidExternalCents, excess - refund.cents))
  const { paymentStatus, balance } = moneyState({ ...reg, paidExternalCents: reg.paidExternalCents - outsideBackCents }, newPrice, refund.cents)
  const owed = reg.status === 'confirmed' ? balance : 0
  await cancelPendingCheckouts(t, reg.id)
  await t.query(`UPDATE event_registrations SET price_cents = $2, payment_status = $3, balance_due_cents = $4, paid_external_cents = paid_external_cents - $5, updated_at = now() WHERE id = $1`,
    [reg.id, newPrice, paymentStatus, owed > 0 ? owed : null, outsideBackCents])
  await reconcileRegistrationClaim(t, reg.id)
  return { refundedCents, balanceDueCents: owed, outsideBackCents }
}

const askBack = (event: Pick<EventRow, 'creatorName'>, cents: number) => cents > 0 ? ` Ask ${event.creatorName} for ${formatMoney(cents)} back.` : ''

export function registrationOwed(reg: Pick<RegistrationRow, 'status' | 'paymentStatus' | 'balanceDueCents' | 'priceCents'>): number {
  return reg.status === 'confirmed' && (reg.paymentStatus === 'due' || reg.paymentStatus === 'failed') ? reg.balanceDueCents ?? reg.priceCents : 0
}

async function reconcileRegistrationClaim(t: Db, id: string, opts: { byCard?: boolean } = {}): Promise<void> {
  const reg = await getRegistration(t, id)
  if (!reg) return
  const owed = registrationOwed(reg)
  await clearClaimIfSettled(t, 'event_registrations', id, owed, opts.byCard ? async (claim) => {
    const event = (await getEventRow(t, reg.eventId))!
    await enqueue(t, { userId: event.creatorUserId, kind: 'payment.claim_cleared', ...paidByCardTooText(reg.playerName, claim), link: `/events/${event.id}?tab=signups`, dedupeKey: `payment.claim_cleared:${id}:${new Date(claim.at).getTime()}` })
  } : undefined)
}

function refundPctFor(event: Pick<EventRow, 'refundFullDaysBefore' | 'lateRefundPct'>, firstStartsAt: Date | null, now = Date.now()): number {
  if (!firstStartsAt) return 100
  return (new Date(firstStartsAt).getTime() - now) / 86_400_000 >= event.refundFullDaysBefore ? 100 : event.lateRefundPct
}

interface ClaimBack { claim: SentClaim | null; backCents: number; rule: 'policy' | 'none' }

const claimBackFor = (claim: SentClaim | null, pctBack: number): number => claim ? Math.round((claimLeft(claim) * pctBack) / 100) : 0

const claimBackAt = (claim: SentClaim | null, pctBack: number, rule: 'policy' | 'none' = 'policy'): ClaimBack =>
  ({ claim, backCents: claimBackFor(claim, pctBack), rule })

async function moneyBackOnClose(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'playerName'>, outside: number, c: ClaimBack, why: string, dedupe: string): Promise<string> {
  await tellOrganizerToPayBack(t, event, reg, outside, why, `event.money_back:${dedupe}`)
  if (c.claim) {
    const title = c.backCents > 0 ? `Refund ${reg.playerName} directly` : `${reg.playerName} said they paid you`
    await enqueue(t, { userId: event.creatorUserId, kind: 'payment.refund_directly', title, body: `${event.title}: ${why}${claimCoachText(reg.playerName, c.claim, c.backCents, c.rule)}`, link: `/events/${event.id}?tab=signups`, dedupeKey: `payment.refund_directly:${dedupe}` })
  }
  return askBack(event, outside + c.backCents)
}

async function tellOrganizerToPayBack(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'playerName'>, cents: number, why: string, dedupe: string) {
  if (cents <= 0) return
  await enqueue(t, {
    userId: event.creatorUserId, kind: 'event.money_back', title: `Give ${reg.playerName} ${formatMoney(cents)} back`,
    body: `${event.title}: ${why} They paid you outside the app, so ${formatMoney(cents)} goes back to them.`, link: `/events/${event.id}?tab=signups`, dedupeKey: dedupe,
  })
}

export interface CancelTerms { refundCents: number; summary: string }

export interface CancelTermsFull extends CancelTerms { outsideBackCents: number; claimBackCents: number }

type TermsReg = Pick<RegistrationRow, 'status' | 'paidCents' | 'paidExternalCents'> & Partial<ClaimColumns> & { feeLeftCents?: number }
type TermsEvent = Pick<EventRow, 'refundFullDaysBefore' | 'lateRefundPct' | 'creatorName'>

export function cancelTermsFor(reg: TermsReg, event: TermsEvent, firstStartsAt: Date | null, now = Date.now()): CancelTermsFull | null {
  const base = baseCancelTerms(reg, event, firstStartsAt, now)
  if (!base) return null
  const claim = reg.status === 'confirmed' && reg.sentAt ? sentClaimOf(reg as ClaimColumns) : null
  if (!claim) return { ...base, claimBackCents: 0 }
  const back = claimBackFor(claim, refundPctFor(event, firstStartsAt, now))
  const line = claimPreviewText(event.creatorName, claim, back)
  return { ...base, claimBackCents: back, summary: base.summary === 'Cancel for free.' ? line : `${base.summary} ${line}` }
}

function baseCancelTerms(reg: TermsReg, event: TermsEvent, firstStartsAt: Date | null, now: number): Omit<CancelTermsFull, 'claimBackCents'> | null {
  if (!['held', 'confirmed', 'waitlisted', 'offered'].includes(reg.status)) return null
  if (!firstStartsAt || new Date(firstStartsAt).getTime() <= now) return null
  const outside = reg.paidExternalCents
  if (reg.status !== 'confirmed' || reg.paidCents + outside <= 0) return { refundCents: 0, outsideBackCents: 0, summary: reg.status === 'waitlisted' ? 'Leave the waitlist, free.' : 'Cancel for free.' }
  const daysBefore = (new Date(firstStartsAt).getTime() - now) / 86_400_000
  const keptFee = reg.paidCents > 0 ? ' The processing fee isn’t refunded.' : ''
  if (daysBefore >= event.refundFullDaysBefore || event.lateRefundPct >= 100) {
    const card = reg.paidCents > 0 ? `Full refund: ${formatMoney(reg.paidCents + (reg.feeLeftCents ?? 0))} back to your card.` : 'Full refund.'
    return { refundCents: reg.paidCents, outsideBackCents: outside, summary: `${card}${askBack(event, outside)}` }
  }
  const refund = Math.round((reg.paidCents * event.lateRefundPct) / 100)
  const outsideBack = Math.round((outside * event.lateRefundPct) / 100)
  if (!refund && !outsideBack) return { refundCents: 0, outsideBackCents: 0, summary: 'Late cancellation: no refund.' }
  const card = refund ? ` ${formatMoney(refund)} back (${event.lateRefundPct}%).${keptFee}` : ` ${event.lateRefundPct}% back.`
  return { refundCents: refund, outsideBackCents: outsideBack, summary: `Late cancellation:${card}${askBack(event, outsideBack)}` }
}

export async function cancelRegistration(t: Db, id: string): Promise<{ reg: RegistrationRow; summary: string; effects: Effects }> {
  const { event, reg } = await lockRegistration(t, id)
  const span = await eventSpan(t, event.id)
  const terms = cancelTermsFor(reg, event, span?.firstStartsAt ?? null)
  if (!terms) throw fail.conflict('This sign-up can’t be cancelled any more. Ask the organizer.', { reason: 'not_cancellable' })
  const effects = noEffects()
  const claim = sentClaimOf(reg)
  const claimBack: ClaimBack = { claim, backCents: terms.claimBackCents, rule: 'policy' }
  const refunded = await refundUpTo(t, id, terms.refundCents, effects, terms.refundCents > 0 && terms.refundCents >= reg.paidCents)
  const paymentStatus = statusAfterClosing(reg, refunded.cents)
  await cancelPendingCheckouts(t, id)
  await owesBack(t, reg, terms.outsideBackCents, claim, terms.claimBackCents, 'Cancelled')
  await t.query(`UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = booked_by_user_id,
    hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [id, paymentStatus])
  await onEntryClosing(t, id)
  if (reg.status === 'confirmed') await notifyHosts(t, event, 'event.signup_cancelled', `${reg.playerName} cancelled`, `${event.title}.`, { dedupe: `event.signup_cancelled:${id}` })
  await moneyBackOnClose(t, event, reg, terms.outsideBackCents, claimBack, `${reg.playerName} cancelled.`, `${id}:cancel`)
  await promoteEventWaitlist(t, event)
  const summary = terms.summary
  return { reg: (await getRegistration(t, id))!, summary, effects }
}

type Refund = 'full' | 'policy' | 'none'

async function closeWithRefund(t: Db, event: EventRow, reg: RegistrationRow, refund: Refund, byUserId: string, why: string, dedupe: string, effects: Effects, reason: string): Promise<{ refundedCents: number; directBackCents: number; askBack: string }> {
  const span = await eventSpan(t, event.id)
  const policyTerms = cancelTermsFor({ ...reg, status: 'confirmed' }, event, span?.firstStartsAt ?? null)
  if (refund === 'policy' && refundPctFor(event, span?.firstStartsAt ?? null) >= 100) refund = 'full'
  const amount = refund === 'full' ? reg.paidCents : refund === 'policy' ? policyTerms?.refundCents ?? 0 : 0
  const outside = refund === 'full' ? reg.paidExternalCents : refund === 'policy' ? policyTerms?.outsideBackCents ?? 0 : 0
  const claim = sentClaimOf(reg)
  const refunded = await refundUpTo(t, reg.id, amount, effects, refund === 'full')
  const paymentStatus = statusAfterClosing(reg, refunded.cents)
  await cancelPendingCheckouts(t, reg.id)
  const claimBack = refund === 'full' ? claimBackAt(claim, 100) : refund === 'policy' ? { claim, backCents: policyTerms?.claimBackCents ?? 0, rule: 'policy' as const } : claimBackAt(claim, 0, 'none')
  await owesBack(t, reg, outside, claim, claimBack.backCents, reason)
  await t.query(`UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = $3,
    hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [reg.id, paymentStatus, byUserId])
  await onEntryClosing(t, reg.id)
  const askBack = await moneyBackOnClose(t, event, reg, outside, claimBack, why, dedupe)
  return { refundedCents: refunded.backCents, directBackCents: outside + claimBack.backCents, askBack }
}

export async function removeRegistration(t: Db, id: string, refund: Refund, byUserId: string): Promise<{ reg: RegistrationRow; refundedCents: number; effects: Effects }> {
  const { event, reg } = await lockRegistration(t, id)
  if (!['held', 'confirmed', 'waitlisted', 'offered', 'withdrawn'].includes(reg.status)) throw fail.conflict('This sign-up is already closed.', { reason: 'already_closed' })
  const effects = noEffects()
  const { refundedCents: refunded, askBack: back } = await closeWithRefund(t, event, reg, refund, byUserId, `${reg.playerName} was removed.`, `${id}:removed`, effects, 'Removed')
  const money = refunded ? `${formatMoney(refunded)} is on its way back to you.${back}` : back ? back.trim() : 'No refund.'
  await notifyBooker(t, reg, 'event.removed', `${reg.playerName} was removed from ${event.title}`, money, `event.removed:${id}`)
  if (['held', 'confirmed', 'offered'].includes(reg.status)) await promoteEventWaitlist(t, event)
  return { reg: (await getRegistration(t, id))!, refundedCents: refunded, effects }
}

export async function withdrawRegistration(t: Db, id: string, byUserId: string, reason: string | null): Promise<RegistrationRow> {
  const { event, reg } = await lockRegistration(t, id)
  if (event.kind !== 'match') throw fail.forbidden('Withdrawing is for match entries; for a camp, the organizer removes the sign-up.', { reason: 'not_allowed' })
  if (!['confirmed', 'waitlisted', 'offered', 'held'].includes(reg.status)) throw fail.conflict('This entry is already closed.', { reason: 'already_closed' })
  await cancelPendingCheckouts(t, id)
  await t.query(`UPDATE event_registrations SET status = 'withdrawn', cancelled_at = now(), cancelled_by_user_id = $2, updated_at = now() WHERE id = $1`, [id, byUserId])
  await t.query(`INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'withdraw', $4, $5)`,
    [newId('erc'), id, byUserId, JSON.stringify({ status: reg.status }), JSON.stringify({ status: 'withdrawn', reason })])
  await onEntryClosing(t, id)
  const paid = reg.paymentStatus === 'paid'
  await notifyBooker(t, reg, 'event.withdrawn', `${reg.playerName} was withdrawn from ${event.title}`,
    `${reason ? `${reason}. ` : ''}${paid ? `Refunds are up to the organizer, ${event.creatorName}.` : ''}`.trim() || 'The organizers withdrew this entry.', `event.withdrawn:${id}`)
  await promoteEventWaitlist(t, event)
  return (await getRegistration(t, id))!
}

export async function onRegistrationPaid(t: Db, payment: { id: string; registrationId: string | null; amountCents: number }): Promise<Effects> {
  const effects = noEffects()
  if (!payment.registrationId || !(await getRegistration(t, payment.registrationId))) return effects
  const { event, reg } = await lockRegistration(t, payment.registrationId)
  const label = await optionLabel(t, reg.optionId)
  const holding = reg.status === 'held' || reg.status === 'offered'
  const owing = reg.status === 'confirmed' && (reg.paymentStatus === 'due' || reg.paymentStatus === 'failed')
  if (!holding && !owing) {
    await requestRefund(t, payment.id, payment.amountCents, { withFee: true })
    effects.refunds.push(payment.id)
    await notifyBooker(t, reg, 'event.refunded', `Refunded: ${event.title}`, 'The spot was no longer held when your payment finished, so we refunded it in full.', `event.refunded:${payment.id}`)
    return effects
  }
  const back = Math.max(0, Math.min(reg.paidCents + reg.paidExternalCents - reg.priceCents, payment.amountCents))
  if (back > 0) {
    await requestRefund(t, payment.id, back, { withFee: true })
    effects.refunds.push(payment.id)
  }
  const { paymentStatus, balance } = moneyState({ ...reg, status: 'confirmed', paymentStatus: 'due' }, reg.priceCents, back)
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = $1 AND id <> $2 AND status IN ('pending','failed')`, [reg.id, payment.id])
  await t.query(`UPDATE event_registrations SET status = 'confirmed', payment_status = $2, balance_due_cents = $3, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1`,
    [reg.id, paymentStatus, balance > 0 ? balance : null])
  await reconcileRegistrationClaim(t, reg.id, { byCard: true })
  if (holding) {
    await announceConfirmed(t, event, reg, label)
    await pairWaitingPartner(t, reg.id)
  } else {
    await notifyHosts(t, event, 'payment.received', `${reg.playerName} paid ${formatMoney(payment.amountCents)}`, `${event.title}.`, { dedupe: `payment.received:${payment.id}`, coHostsOnly: false })
  }
  if (balance > 0) await notifyBooker(t, reg, 'event.balance_due', `${formatMoney(balance)} still to pay: ${event.title}`, `${reg.playerName} · ${label}. The price changed before your payment finished.`, `event.balance_due:${payment.id}`)
  return effects
}

export async function expireRegistrationHolds(db: Db, tx: <T>(fn: (t: Db) => Promise<T>) => Promise<T>): Promise<number> {
  const due = await db.query<{ id: string }>(
    `SELECT id FROM event_registrations WHERE (status = 'held' AND hold_expires_at < now()) OR (status = 'offered' AND offer_expires_at < now()) LIMIT 500`)
  for (const { id } of due) {
    await tx(async (t) => {
      const { event, reg } = await lockRegistration(t, id)
      const rows = await t.query(
        `UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
         WHERE id = $1 AND ((status = 'held' AND hold_expires_at < now()) OR (status = 'offered' AND offer_expires_at < now())) RETURNING id`, [id])
      if (!rows.length) return
      await cancelPendingCheckouts(t, id)
      await onEntryClosing(t, id)
      await notifyBooker(t, reg, 'event.expired', `Spot released: ${event.title}`, 'The time to pay ran out, so the spot went to the next person. Sign up again any time.', `event.expired:${id}`)
      await promoteEventWaitlist(t, event)
    })
  }
  return due.length
}

export interface DirectRefund { registrationId: string; playerName: string; amountCents: number; method: 'venmo' | 'zelle' | 'cash' }

const DIRECT_LABELS = { venmo: 'Venmo', zelle: 'Zelle', cash: 'cash' } as const

function refundsLine(refundedCents: number, direct: DirectRefund[]): string {
  const card = refundedCents ? `Card refunds: ${formatMoney(refundedCents)} in total.` : ''
  const outside = direct.length ? `Refund directly: ${direct.map((d) => `${d.playerName} ${formatMoney(d.amountCents)} (${DIRECT_LABELS[d.method]})`).join(', ')}.` : ''
  return [card, outside].filter(Boolean).join(' ') || 'No refunds.'
}

export async function cancelEventDay(t: Db, event: EventRow, dayId: string, reason: string | null): Promise<{ notified: number; refundedCents: number; owedReducedCents: number; directRefunds: DirectRefund[]; refundsLine: string; effects: Effects }> {
  const day = await maybeOne<{ startsAt: Date; status: string; date: string }>(t, `SELECT starts_at AS "startsAt", status, date::text AS date FROM event_days WHERE id = $1 AND event_id = $2 FOR UPDATE`, [dayId, event.id])
  if (!day) throw fail.notFound('Day')
  if (day.status !== 'scheduled') throw fail.conflict('That day is already cancelled.', { reason: 'day_cancelled' })
  if (new Date(day.startsAt).getTime() <= Date.now()) throw fail.conflict('That day has already started.', { reason: 'started' })
  await t.query(`UPDATE event_days SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [dayId, reason])
  const regs = await t.query<RegistrationRow>(
    `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND $2 = ANY(o.day_ids) AND r.status IN ('held','confirmed','offered') FOR UPDATE OF r`, [event.id, dayId])
  const effects = noEffects()
  let refundedCents = 0
  let owedReducedCents = 0
  const directRefunds: DirectRefund[] = []
  const dayLabel = formatDateTime(day.startsAt, event.timezone, { hour: undefined, minute: undefined })
  const when = `${dayLabel}${reason ? ` (${reason})` : ''}`
  const activeDays = new Map((await t.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 AND (status = 'scheduled' OR id = $2)`, [event.id, dayId])).map((d) => [d.id, true]))
  for (const reg of regs) {
    const active = reg.dayIds.filter((d) => activeDays.has(d)).length
    const share = Math.round(reg.priceCents / Math.max(1, active))
    const owedBefore = reg.paymentStatus === 'due' || reg.paymentStatus === 'failed' ? reg.balanceDueCents ?? reg.priceCents - reg.paidCents : 0
    const claim = sentClaimOf(reg)
    const settled = await settleToPrice(t, reg, Math.max(0, reg.priceCents - share), effects)
    const claimBack = claim ? Math.max(0, claimLeft(claim) - settled.balanceDueCents) : 0
    refundedCents += settled.refundedCents
    owedReducedCents += Math.max(0, owedBefore - settled.balanceDueCents)
    let money = ''
    if (settled.refundedCents) money = ` ${formatMoney(settled.refundedCents)} is on its way back to you.`
    else if (reg.status === 'held' || reg.status === 'offered') money = ` The price is now ${formatMoney(Math.max(0, reg.priceCents - share))}.`
    else if (owedBefore > settled.balanceDueCents && !claimBack) money = ` You owe ${formatMoney(owedBefore - settled.balanceDueCents)} less.`
    money += askBack(event, settled.outsideBackCents + claimBack)
    await tellOrganizerToPayBack(t, event, reg, settled.outsideBackCents, `${dayLabel} is cancelled.`, `event.money_back:${dayId}:${reg.id}`)
    if (settled.outsideBackCents) directRefunds.push({ registrationId: reg.id, playerName: reg.playerName, amountCents: settled.outsideBackCents, method: directMethodOf(reg, null) })
    await owesBack(t, reg, settled.outsideBackCents, claim, claimBack, `${dayLabel} cancelled`)
    if (claim && claimBack) {
      directRefunds.push({ registrationId: reg.id, playerName: reg.playerName, amountCents: claimBack, method: claim.method })
      await t.query(`UPDATE event_registrations SET sent_back_cents = sent_back_cents + $2 WHERE id = $1 AND sent_at IS NOT NULL`, [reg.id, claimBack])
      await enqueue(t, { userId: event.creatorUserId, kind: 'payment.refund_directly', title: `Refund ${reg.playerName} directly`, body: `${event.title}: ${dayLabel} is cancelled.${claimCoachText(reg.playerName, claim, claimBack)}`, link: `/events/${event.id}?tab=signups`, dedupeKey: `payment.refund_directly:${dayId}:${reg.id}` })
    }
    await notifyBooker(t, reg, 'event.day_cancelled', `${event.title}: ${dayLabel} is cancelled`, `${reg.playerName} · ${when}.${money}`, `event.day_cancelled:${dayId}:${reg.id}`)
  }
  await notifyHosts(t, event, 'event.day_cancelled', `${event.title}: ${dayLabel} is cancelled`, reason ?? 'Cancelled by the organizer.', { link: `/events/${event.id}`, dedupe: `event.day_cancelled:${dayId}`, coHostsOnly: true })
  return { notified: regs.length, refundedCents, owedReducedCents, directRefunds, refundsLine: refundsLine(refundedCents, directRefunds), effects }
}

export async function cancelWholeEvent(t: Db, event: EventRow, reason: string | null): Promise<{ notified: number; refundedCents: number; directRefunds: DirectRefund[]; refundsLine: string; effects: Effects }> {
  if (event.status !== 'published') throw fail.conflict('Only a published event can be cancelled. Delete a draft instead.', { reason: 'not_allowed' })
  await t.query(`UPDATE events SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1`, [event.id, reason])
  await t.query(`UPDATE event_days SET status = 'cancelled', cancel_reason = COALESCE(cancel_reason, $2) WHERE event_id = $1 AND status = 'scheduled' AND starts_at > now()`, [event.id, reason])
  const regs = await t.query<RegistrationRow>(
    `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = $1 AND (r.status IN ${REG_OPEN_SQL}
       OR (r.status = 'withdrawn' AND (r.paid_external_cents > 0 OR r.sent_at IS NOT NULL OR EXISTS (SELECT 1 FROM payments p WHERE p.registration_id = r.id
         AND p.status IN ('succeeded','partially_refunded') AND p.amount_cents > p.refund_requested_cents)))) FOR UPDATE OF r`, [event.id])
  const effects = noEffects()
  let refundedCents = 0
  const directRefunds: DirectRefund[] = []
  for (const reg of regs) {
    const claim = sentClaimOf(reg)
    const back = await refundUpTo(t, reg.id, reg.paidCents, effects, true)
    refundedCents += back.backCents
    await cancelPendingCheckouts(t, reg.id)
    const claimBack = claimBackAt(claim, 100)
    const direct = reg.paidExternalCents + claimBack.backCents
    if (direct) directRefunds.push({ registrationId: reg.id, playerName: reg.playerName, amountCents: direct, method: directMethodOf(reg, claim) })
    await owesBack(t, reg, reg.paidExternalCents, claim, claimBack.backCents, `${EVENT_KIND_LABELS[event.kind] ?? 'Event'} cancelled`)
    await t.query(`UPDATE event_registrations SET status = 'cancelled', payment_status = $2,
      cancelled_at = now(), hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [reg.id, statusAfterClosing(reg, back.cents)])
    const outside = await moneyBackOnClose(t, event, reg, reg.paidExternalCents, claimBack, 'it was cancelled.', `${reg.id}:event`)
    await notifyBooker(t, reg, 'event.cancelled', `Cancelled: ${event.title}`, `${reason ? `${reason}. ` : ''}${event.creatorName} cancelled it.${back.backCents ? ` ${formatMoney(back.backCents)} is on its way back to you.` : ''}${outside}`, `event.cancelled:${reg.id}`)
  }
  await notifyHosts(t, event, 'event.cancelled', `Cancelled: ${event.title}`, reason ?? 'Cancelled by the organizer.', { link: `/events/${event.id}`, dedupe: `event.cancelled:${event.id}`, coHostsOnly: true })
  return { notified: regs.length, refundedCents, directRefunds, refundsLine: refundsLine(refundedCents, directRefunds), effects }
}

export async function settleOutside(t: Db, id: string, how: 'paid' | 'waived'): Promise<RegistrationRow> {
  const reg = (await getRegistration(t, id, { forUpdate: true }))
  if (!reg) throw fail.notFound('Sign-up')
  if (reg.status !== 'confirmed' || (reg.paymentStatus !== 'due' && reg.paymentStatus !== 'failed')) throw fail.conflict('Nothing is owed on this sign-up.', { reason: 'nothing_owed' })
  await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = $1 AND status IN ('pending','failed')`, [id])
  const owed = reg.balanceDueCents ?? Math.max(0, reg.priceCents - reg.paidCents - reg.paidExternalCents)
  await t.query(`UPDATE event_registrations SET payment_status = $2, paid_external_at = CASE WHEN $2 = 'paid_external' THEN now() END,
      paid_external_cents = paid_external_cents + CASE WHEN $2 = 'paid_external' THEN $3::int ELSE 0 END, balance_due_cents = NULL, ${how === 'paid' ? `${PAID_WITH_CLAIMED_METHOD}, ` : ''}${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`,
    [id, how === 'paid' ? 'paid_external' : 'waived', owed])
  return (await getRegistration(t, id))!
}

export interface MoveTarget {
  optionId: string; label: string; dayIds: string[]; priceCents: number; seatsLeft: number; allowed: boolean
  reason: 'organizer_only' | 'full' | 'ineligible' | 'same_option' | 'started' | 'draw_made' | null; message: string | null
  refundChoice: boolean; refundOptions: RefundOptions | null; confirm: string
}

export interface RefundOptions { full: string; policy: string | null; none: string }

const MOVE_MESSAGES = {
  organizer_only: 'Switching cancels the current spot and its refund, so only the organizer can do it.', full: 'Full.', ineligible: 'Not eligible for this option.',
  same_option: 'Already in this option.', started: 'It has already started.', draw_made: 'The draw is made, so divisions are set.',
} as const

function notConfirmed(): never {
  throw fail.conflict('Only a confirmed sign-up can switch. Cancel it and sign up again instead.', { reason: 'not_confirmed' })
}

const BACK_BY = { venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' } as const

function backWords(cardCents: number, directCents: number, method: keyof typeof BACK_BY): string {
  if (cardCents && directCents) return `${formatMoney(cardCents)} back to their card + ${formatMoney(directCents)} you send back ${BACK_BY[method]}`
  if (cardCents) return `${formatMoney(cardCents)} back to their card`
  if (directCents) return `${formatMoney(directCents)} — you send it back ${BACK_BY[method]}`
  return 'nothing back'
}

export function refundOptionsFor(reg: Pick<RegistrationRow, 'status' | 'paidCents' | 'paidExternalCents' | 'feeLeftCents' | 'payMethod'> & ClaimColumns, event: EventRow, firstStartsAt: Date | null): RefundOptions | null {
  const claim = sentClaimOf(reg)
  const fullDirect = reg.paidExternalCents + claimBackFor(claim, 100)
  if (reg.paidCents + fullDirect <= 0) return null
  const method = claim?.method ?? (reg.payMethod === 'venmo' || reg.payMethod === 'zelle' ? reg.payMethod : 'cash')
  const terms = cancelTermsFor({ ...reg, status: 'confirmed' }, event, firstStartsAt)
  const policyDirect = (terms?.outsideBackCents ?? 0) + (terms?.claimBackCents ?? 0)
  const pct = refundPctFor(event, firstStartsAt)
  return {
    full: `Full refund: ${backWords(reg.paidCents + reg.feeLeftCents, fullDirect, method)}`,
    policy: pct >= 100 ? null : `Per policy (${pct}%): ${backWords(terms?.refundCents ?? 0, policyDirect, method)}`,
    none: 'No refund',
  }
}

export async function moveTargets(t: Db, event: EventRow, reg: RegistrationRow, canRefund: boolean): Promise<MoveTarget[]> {
  if (reg.status !== 'confirmed') notConfirmed()
  const span = await eventSpan(t, event.id)
  const started = !span || new Date(span.firstStartsAt).getTime() <= Date.now()
  const player = reg.playerId ? await maybeOne<Parameters<typeof eligibilityFor>[1]>(t,
    `SELECT id, user_id AS "userId", guardian_user_id AS "guardianUserId", display_name AS "displayName", birth_date AS "birthDate", gender,
       utr_singles AS "utrSingles", utr_doubles AS "utrDoubles", ntrp, wtn, utr_profile_id AS "utrProfileId", tier FROM players WHERE id = $1`, [reg.playerId]) : null
  const ageDate = event.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
  const options = await listOptions(t, event, undefined, new Set(reg.dayIds))
  const shown = new Map((await listOptions(t, event)).map((o) => [o.id, o.seatsLeft]))
  const from = options.find((o) => o.id === reg.optionId)
  const refundOptions = started || !canRefund ? null : refundOptionsFor(reg, event, span?.firstStartsAt ?? null)
  const claim = sentClaimOf(reg)
  const said = claim ? `${reg.playerName} says they sent ${formatMoney(claim.amountCents)} by ${PAY_METHOD_LABELS[claim.method]}. ` : ''
  return options.map((o) => {
    const seatsLeft = o.seatsLeft
    const fits = player ? eligibilityFor({ ...limitsFor(event, o), drawMade: false }, player, { ageOnDate: ageDate, seatsLeft, open: true, alreadyRegistered: false }) : null
    const drawMade = Boolean((o.division && o.division.drawStatus !== 'none') || (from?.division && from.division.drawStatus !== 'none'))
    const reason: MoveTarget['reason'] = o.id === reg.optionId ? 'same_option' : started ? 'started' : drawMade ? 'draw_made' : !canRefund ? 'organizer_only'
      : seatsLeft <= 0 ? 'full' : fits && !fits.eligible ? 'ineligible' : null
    const price = o.currentPriceCents
    const owe = price > 0 ? `${refundOptions ? 'They then owe' : 'They’ll owe'} ${formatMoney(price)} for ${o.label}.` : `${o.label} is free.`
    const confirm = `${said}${reg.playerName}’s ${from?.label ?? ''} spot is cancelled.${refundOptions ? '' : ' Nothing to refund.'} ${owe}`
    return { optionId: o.id, label: o.label, dayIds: o.dayIds, priceCents: price, seatsLeft: shown.get(o.id) ?? seatsLeft, allowed: reason === null, reason, message: reason ? MOVE_MESSAGES[reason] : null,
      refundChoice: Boolean(refundOptions), refundOptions, confirm }
  })
}

interface SwitchDone { registrationId: string; refundedCents: number; summary: string }

async function priorSwitch(t: Db, id: string, toOptionId: string): Promise<SwitchDone | null> {
  const row = await maybeOne<{ after: SwitchDone & { optionId: string } }>(t,
    `SELECT after FROM event_registration_changes WHERE registration_id = $1 AND kind = 'move' AND after ? 'registrationId' ORDER BY at DESC LIMIT 1`, [id])
  if (!row || row.after.optionId !== toOptionId) return null
  return { registrationId: row.after.registrationId, refundedCents: row.after.refundedCents, summary: row.after.summary }
}

export async function movedTo(db: Db, id: string): Promise<{ registrationId: string; optionLabel: string } | null> {
  return maybeOne(db,
    `SELECT n.id AS "registrationId", o.label AS "optionLabel" FROM event_registration_changes c
     JOIN event_registrations n ON n.id = c.after->>'registrationId' JOIN event_options o ON o.id = n.option_id
     WHERE c.registration_id = $1 AND c.kind = 'move' ORDER BY c.at DESC LIMIT 1`, [id])
}

export async function moveRegistration(t: Db, id: string, toOptionId: string, canRefund: boolean, byUserId: string, refund: Refund | undefined): Promise<SwitchDone & { effects: Effects }> {
  const { event, reg } = await lockRegistration(t, id)
  if (reg.status === 'cancelled') {
    const done = await priorSwitch(t, id, toOptionId)
    if (done) return { ...done, effects: noEffects() }
  }
  if (reg.status !== 'confirmed') notConfirmed()
  const target = (await moveTargets(t, event, reg, canRefund)).find((m) => m.optionId === toOptionId)
  if (!target) throw fail.notFound('Option')
  if (!target.allowed) throw fail.forbidden(target.message ?? 'Not possible.', { reason: target.reason ?? 'not_allowed' })
  const twin = reg.playerId && await maybeOne(t, `SELECT 1 FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND id <> $3 AND status IN ${REG_OPEN_SQL}`, [toOptionId, reg.playerId, id])
  if (twin) throw fail.conflict(`${reg.playerName} is already signed up for ${target.label}.`, { reason: 'already_registered' })
  if (target.refundChoice && !refund) throw fail.badRequest('Choose the refund for the current spot.', { reason: 'refund_required' })
  const effects = noEffects()
  const from = await optionLabel(t, reg.optionId)
  const closed = await closeWithRefund(t, event, reg, target.refundChoice ? refund! : 'none', byUserId, `${reg.playerName} switched to ${target.label}.`, `${id}:moved`, effects, `Switched to ${target.label}`)
  const nextId = newId('reg')
  const price = target.priceCents
  await t.query(
    `INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents, payment_status,
       photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip, looking_for_partner, partner_invite_code)
     SELECT $2, event_id, $3, provider_id, player_id, player_name, booked_by_user_id, 'confirmed', NULL, $4, $5,
       photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip, false,
       CASE WHEN (SELECT format FROM event_options WHERE id = $3) = 'doubles' THEN $6 END
     FROM event_registrations WHERE id = $1`,
    [id, nextId, toOptionId, price, price > 0 ? 'due' : 'none', newPartnerCode()])
  const summary = `${reg.playerName} switched to ${target.label}.${closed.refundedCents ? ` ${formatMoney(closed.refundedCents)} refunded.` : ''}${closed.directBackCents ? ` Give them ${formatMoney(closed.directBackCents)} back directly.` : ''}${price > 0 ? ` They owe ${formatMoney(price)} for ${target.label}.` : ''}`
  await t.query(`INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'move', $4, $5)`,
    [newId('erc'), id, byUserId, JSON.stringify({ optionId: reg.optionId, priceCents: reg.priceCents }), JSON.stringify({ optionId: toOptionId, priceCents: price, registrationId: nextId, refundedCents: closed.refundedCents, summary })])
  const money = `${closed.refundedCents ? ` ${formatMoney(closed.refundedCents)} is on its way back to you.` : ''}${closed.askBack}${price > 0 ? ` ${formatMoney(price)} to pay for ${target.label}.` : ''}`
  await notifyBooker(t, { id: nextId, bookedByUserId: reg.bookedByUserId }, 'event.moved', `${event.title}: ${reg.playerName} switched`, `From ${from} to ${target.label}.${money}`, `event.moved:${id}`)
  await promoteEventWaitlist(t, event)
  return { registrationId: nextId, refundedCents: closed.refundedCents, summary, effects }
}

