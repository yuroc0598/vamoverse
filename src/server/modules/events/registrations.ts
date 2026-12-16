import { EVENT_KIND_LABELS, optionSeatsText } from '@/lib/events-format'
import { forEachIsolated } from '../../isolate'
import { ADMIT_COPY, moveFullText, movedPayText } from '@/lib/format'
import { admitNoticeTitle } from '../bookings/engine'
import { postGroupCampDayCancelled } from '../messaging/group-events'
import { outsideMethods, checkOutsideMethod } from '../payments/paid-fix'
import { CANCEL_SIGNUP_COPY, CLAIMS_COPY, formatMoney, HOLD_COPY, ORDER_COPY, PAY_METHOD_LABELS, refundResultText } from '@/lib/format'
import { createOrder, feeShares, findOrder, playersText, reshareOrder } from '../payments/orders'
import type { DirectMethod, PayMethod } from '@/lib/pay-methods'
import { choosePayMethod } from '../payments/payhow'
import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import { AppError, fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { addClient, removeInvite } from '../clients/clients'
import { cancelOpenCheckouts, createCheckoutPayment, expireCheckouts, requestRefund } from '../payments/core'
import type { Effects } from '../bookings/engine'
import type { Actor } from '../users/accounts'
import { assertJuniorBookable } from '../users/guardians'
import { getPlayer, requireManagedPlayer } from '../users/players'
import { requireConnectedPlayer } from '../connections/connections'
import { isBlocked, eitherBlocked, requireCanReach, requireReportPairNotBlocked, providerUserId } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'
import { postUpdate } from '../messaging/updates'
import { remindedTodayError } from '../bookings/owed'
import { eventSpan, getEventRow, refuseUnfinishedPricing, requireEventRow, REG_OPEN_SQL, REG_SEAT_SQL, type EventRow } from './events'
import { registrationPath } from './links'
import { entryForCode, newPartnerCode, onEntryClosing, pairRegistrations, pairWaitingPartner } from './pairing'
import { currentWaiver, eligibilityFor, INELIGIBLE_MESSAGES, limitsFor, listDays, listOptions, signupState, REGISTRATION_COLUMNS, REGISTRATION_FROM, type RegistrationView } from './views'
import { addRefundDue, paidYouText } from '../payments/refunds-due'
import { cancelOpenPayments, claimKey, recordReceipt, SNAPSHOT_COLUMNS, undoCheck, type MarkPaidUndo, changeReceiptMethod, fixCheck, reverseAllReceipts } from '../payments/receipts'
import { payLine, claimCoachText, claimLeft, claimPreviewText, claimColumns, clearClaimIfSettled, CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD, paidByCardTooText, sentClaimOf, type ClaimColumns, type SentClaim, askBackText } from '../payments/direct'
import { regDaysSql } from './coverage'
import { recordRegistrationFirstJoin } from '../users/first-join'

const HOLD_MS = 30 * 60_000
const OFFER_MS = 12 * 3_600_000
const noEffects = (): Effects => ({ refunds: [], charges: [] })
const addEffects = (into: Effects, more: Effects) => { into.refunds.push(...more.refunds); into.charges.push(...more.charges); return into }

export interface RegistrationRow extends ClaimColumns {
  id: string; eventId: string; optionId: string; providerId: string; playerId: string | null; playerName: string; bookedByUserId: string
  status: RegistrationView['status']; payMethod: PayMethod | null; priceCents: number; paymentStatus: string
  balanceDueCents: number | null; photoConsent: boolean; dayIds: string[]; paidCents: number; paidExternalCents: number; feeLeftCents: number
}

export const FEE_LEFT_SQL = `(SELECT COALESCE(sum(p.processing_fee_cents - p.fee_refund_requested_cents), 0) FROM payments p
     WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded'))::int`

const ROW_COLUMNS = `r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.provider_id AS "providerId", r.player_id AS "playerId",
  r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId", r.status, r.pay_method AS "payMethod", r.price_cents AS "priceCents",
  r.payment_status AS "paymentStatus", r.balance_due_cents AS "balanceDueCents", r.photo_consent AS "photoConsent", ${regDaysSql('r', 'o')} AS "dayIds", r.paid_external_cents AS "paidExternalCents", ${claimColumns('r')},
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

async function addEventStudent(t: Db, event: Pick<EventRow, 'kind' | 'creatorProviderId'>, playerId: string | null) {
  if (playerId) await addClient(t, event.creatorProviderId, playerId, 'booking')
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

export async function register(t: Db, actor: Actor, input: RegisterInput, ip: string | null, opts: { order?: { id: string; feeShareCents: number; position?: number } } = {}): Promise<{ registrationId: string; paymentId: string | null; message: string; status: string }> {
  const event = await requireEventRow(t, input.eventId, { forUpdate: true })
  refuseUnfinishedPricing(event)
  const span = await eventSpan(t, event.id)
  const state = signupState(event, span?.firstStartsAt ?? null)
  if (!state.open) throw fail.forbidden(INELIGIBLE_MESSAGES[state.reason!], { reason: state.reason! })
  const options = await listOptions(t, event)
  const option = options.find((o) => o.id === input.optionId)
  if (!option) throw fail.notFound('Option')
  const player = await requireManagedPlayer(t, actor, input.playerId)
  const existing = await maybeOne<{ id: string; status: string; bookedBy: string }>(t,
    `SELECT id, status, booked_by_user_id AS "bookedBy" FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND status IN ${REG_OPEN_SQL}`, [option.id, player.id])
  const claimId = existing?.status === 'invited'
    && (existing.bookedBy === actor.userId || player.userId === actor.userId) ? existing.id : null
  if (existing?.status === 'invited' && !claimId) throw fail.forbidden('This invite was sent to another family member.', { reason: 'invite_not_yours' })
  if (existing && !claimId) {
    const pending = await maybeOne<{ id: string }>(t, `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'`, [existing.id])
    return { registrationId: existing.id, paymentId: pending?.id ?? null, message: 'Already signed up.', status: 'existing' }
  }
  try { await assertJuniorBookable(t, player) } catch { throw fail.forbidden(INELIGIBLE_MESSAGES.consent_missing, { reason: 'consent_missing' }) }
  const ageDate = event.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
  const eligibility = eligibilityFor(limitsFor(event, option), player, { ageOnDate: ageDate, seatsLeft: option.seatsLeft + (claimId ? 1 : 0), open: true, alreadyRegistered: false, what: event.kind === 'match' ? 'division' : 'camp' })
  if (!eligibility.eligible) throw fail.forbidden(eligibility.message ?? 'Not eligible.', { reason: eligibility.reason ?? 'not_eligible', playerId: player.id })
  // Build 79 (H2): the invite holds a spot, but the spot can still be gone on
  // accept (others filled the group or the shared day after the invite went
  // out). The invite then becomes a waitlist entry instead of overfilling.
  let filledUp = false
  if (claimId) {
    const takenExSelf = (await maybeOne<{ n: number }>(t,
      `SELECT count(*)::int AS n FROM event_registrations WHERE option_id = $1 AND status IN ${REG_SEAT_SQL} AND id <> $2`, [option.id, claimId]))!.n
    const optionRoom = option.capacity !== null ? option.capacity - takenExSelf : Number.MAX_SAFE_INTEGER
    const days = await listDays(t, event.id)
    const eventCap = event.capacity ?? Number.MAX_SAFE_INTEGER
    const covered = days.filter((d) => option.dayIds.includes(d.id) && d.status === 'scheduled')
    const dayRoom = covered.length ? Math.min(...covered.map((d) => eventCap - d.seatsTaken + 1)) : 0
    filledUp = Math.min(optionRoom, dayRoom) <= 0
  }
  const waitlist = eligibility.waitlist || filledUp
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
  const status = waitlist ? 'waitlisted' : choice.payMethod === 'card' ? 'held' : 'confirmed'
  const paymentStatus = choice.payMethod ? 'due' : 'none'
  const id = claimId ?? newId('reg')
  const looking = Boolean(input.partner && 'lookingForPartner' in input.partner)
  if (claimId) {
    const claimed = await t.query(
      `UPDATE event_registrations SET status = $2, pay_method = $3, price_cents = $4, payment_status = $5,
         hold_expires_at = $6, waitlisted_at = $7, photo_consent = $8, waiver_id = $9, waiver_signature_name = $10,
         waiver_agreed_by_user_id = $11, waiver_agreed_at = $12, waiver_ip = $13, offer_expires_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'invited' RETURNING id`,
      [claimId, status, choice.payMethod, price, paymentStatus,
        status === 'held' ? new Date(businessNow().getTime() + HOLD_MS) : null, waitlist ? businessNow() : null, input.photoConsent,
        waiver?.id ?? null, waiver ? input.waiver!.signatureName : null, waiver ? actor.userId : null, waiver ? businessNow() : null, waiver ? ip : null])
    if (!claimed.length) throw fail.conflict('This invite is no longer open.', { reason: 'invite_closed' })
  } else await t.query(
    `INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,
       payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,
       looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
    [id, event.id, option.id, event.creatorProviderId, player.id, player.displayName, actor.userId, status, choice.payMethod, price, paymentStatus,
      status === 'held' ? new Date(businessNow().getTime() + HOLD_MS) : null, waitlist ? new Date() : null, input.photoConsent,
      waiver?.id ?? null, waiver ? input.waiver!.signatureName : null, waiver ? actor.userId : null, waiver ? new Date() : null, waiver ? ip : null,
      doubles && looking, doubles ? newPartnerCode() : null, partnerOf && waitlist ? partnerOf : null, opts.order?.id ?? null, opts.order?.feeShareCents ?? null, opts.order?.position ?? null])
  if (status === 'confirmed') await addEventStudent(t, event, player.id)
  if (status === 'confirmed') await recordRegistrationFirstJoin(t, id, null)
  const paired = Boolean(partnerOf) && !waitlist
  if (partnerOf && !waitlist) await pairRegistrations(t, partnerOf, id, 'link')
  let paymentId: string | null = null
  if (status === 'held') {
    paymentId = await createCheckoutPayment(t, {
      providerId: event.creatorProviderId, payerUserId: actor.userId, purpose: 'event', amountCents: price, registrationId: id,
      ...(opts.order ? { orderId: opts.order.id, processingFeeCents: opts.order.feeShareCents } : {}),
    })
  } else if (status === 'confirmed' && !opts.order) {
    await announceConfirmed(t, event, { id, bookedByUserId: actor.userId, playerName: player.displayName, photoConsent: input.photoConsent }, option.label)
  } else if (waitlist) {
    await notifyHosts(t, event, 'event.waitlisted', ADMIT_COPY.waitingNotice.replace('{name}', player.displayName).replace('{what}', `${option.label} in ${event.title}`), '', { dedupe: `event.waitlisted:${id}` })
  }
  const message = filledUp ? 'This group just filled up, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does.'
    : waitlist ? `Full right now, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does.${partnerOf ? ' You’ll be paired with your partner when you get a spot, if they’re still free.' : ''}`
    : status === 'held' ? 'Complete payment to confirm the spot.' : `${player.displayName} is signed up.${paired ? ' Partner confirmed.' : ''}`
  return { registrationId: id, paymentId, message, status }
}

const INVITE_CONFIRM_BEFORE_MS = 24 * 3_600_000

export interface InviteToOptionInput { eventId: string; optionId: string; playerId: string }

export async function inviteToOption(t: Db, actor: Actor, input: InviteToOptionInput, opts?: { joinInvite: { providerId: string; inviteId: string } }): Promise<{ registrationId: string; expiresAt: Date }> {
  const event = await requireEventRow(t, input.eventId, { forUpdate: true })
  if (event.kind !== 'camp') throw fail.forbidden('Invites are for camps.', { reason: 'event_not_camp' })
  const joinProviderId = opts?.joinInvite?.providerId
  if (!joinProviderId) {
    if (event.creatorProviderId !== actor.providerId) throw fail.forbidden('Only the camp organizer can invite.', { reason: 'not_organizer' })
  } else {
    const link = await maybeOne<{ y: number }>(t, `SELECT 1 AS y FROM event_phone_invites WHERE option_id = $1 AND invite_id = $2`, [input.optionId, opts.joinInvite.inviteId])
    if (!link) throw fail.conflict('This invite was cancelled.', { reason: 'invite_cancelled' })
  }
  const actingProviderId = joinProviderId ?? actor.providerId!
  const options = await listOptions(t, event)
  const option = options.find((o) => o.id === input.optionId)
  if (!option) throw fail.notFound('Option')
  const player = await getPlayer(t, input.playerId)
  if (!player) throw fail.notFound('Player')
  if (!joinProviderId) {
    await requireConnectedPlayer(t, actingProviderId, player.id)
    await requireReportPairNotBlocked(t, await providerUserId(t, actingProviderId), player.userId ?? player.guardianUserId!)
    await requireCanReach(t, actingProviderId, player.userId ?? player.guardianUserId!)
  }
  const span0 = await eventSpan(t, event.id)
  const eligibility = eligibilityFor(limitsFor(event, option), player, { ageOnDate: span0?.startDate ?? null, seatsLeft: option.seatsLeft, open: true, alreadyRegistered: false, what: 'camp' })
  if (!eligibility.eligible) throw fail.forbidden(eligibility.message ?? 'Not eligible.', { reason: eligibility.reason ?? 'not_eligible', playerId: player.id })
  // Build 79 (H2): an invite holds its spot — no inviting into a full group.
  if (eligibility.waitlist) throw fail.forbidden('Full: invite to the waitlist instead.', { reason: 'group_full', playerId: player.id })
  const dupe = await maybeOne<{ status: string }>(t,
    `SELECT status FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND status IN ${REG_OPEN_SQL}`, [option.id, player.id])
  if (dupe?.status === 'invited') throw fail.conflict('Already invited.', { reason: 'already_invited' })
  if (dupe) throw fail.conflict('Already signed up.', { reason: 'already_registered' })
  const now = businessNow().getTime()
  const start = span0 ? new Date(span0.firstStartsAt).getTime() : now + 7 * 86_400_000
  const dayBefore = start - INVITE_CONFIRM_BEFORE_MS
  const expiresAt = new Date(Math.min(start, dayBefore >= now + HOLD_MS ? dayBefore : Math.max(now + HOLD_MS, start - 2 * 3_600_000)))
  const familyUserId = player.guardianUserId ?? player.userId!
  const [family] = await t.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [familyUserId])
  const [coach] = await t.query<{ name: string }>(`SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [event.creatorProviderId])
  const kid = firstName(player.displayName)
  const isJunior = Boolean(player.guardianUserId)
  const id = newId('reg')
  await t.query(
    `INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,
       payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,
       looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position, offer_expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'invited',NULL,$8,'none',NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,$9)`,
    [id, event.id, option.id, event.creatorProviderId, player.id, player.displayName, familyUserId, option.currentPriceCents, expiresAt])
  await postUpdate(t, {
    kind: 'invite', eventKey: `invite:${id}:invited`, actor: 'coach',
    target: { direct: { providerId: event.creatorProviderId, familyUserId } },
    params: { family: firstName(family?.name ?? player.displayName), item: isJunior ? `${event.title} for ${kid}` : event.title,
      coach: firstName(coach?.name ?? ''), headline: 'Camp invite', who: 'you' },
    subject: { type: 'registration', id },
  })
  if (opts?.joinInvite) await markEventInviteDelivered(t, option.id, opts.joinInvite.inviteId)
  return { registrationId: id, expiresAt }
}

const INVITE_REMIND_GAP_MS = 24 * 3_600_000

async function phonePlayers(t: Db, userId: string): Promise<{ self: { id: string } | null; junior: { id: string } | null }> {
  const self = await maybeOne<{ id: string }>(t, `SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL`, [userId])
  const juniors = await t.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL`, [userId])
  return { self, junior: juniors.length === 1 ? juniors[0] : null }
}

function pickPhonePlayer(p: { self: { id: string } | null; junior: { id: string } | null }, juniorsEvent: boolean): { id: string } | null {
  // Juniors event: only an unambiguous junior converts; a parent self-player must
  // not (ineligible — and a silent throw would strand the invite). Adults: self first.
  if (juniorsEvent) return p.junior
  return p.self ?? p.junior
}

export async function playerForVerifiedPhone(t: Db, phone: string, juniorsEvent: boolean): Promise<{ id: string } | null> {
  const user = await maybeOne<{ id: string }>(t, `SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL`, [phone])
  return user ? pickPhonePlayer(await phonePlayers(t, user.id), juniorsEvent) : null
}

export async function holdEventPhoneInvite(t: Db, providerId: string, eventId: string, optionId: string, phone: string, name: string): Promise<{ inviteId: string; alreadyInvited: boolean }> {
  const existing = await maybeOne<{ id: string }>(t, `SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'`, [providerId, phone])
  const inviteId = existing?.id ?? newId('inv')
  if (!existing) await t.query(`INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4)`, [inviteId, providerId, name, phone])
  const linked = await maybeOne<{ y: number }>(t, `SELECT 1 AS y FROM event_phone_invites WHERE option_id = $1 AND invite_id = $2`, [optionId, inviteId])
  if (!linked) await t.query(`INSERT INTO event_phone_invites (event_id, option_id, invite_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [eventId, optionId, inviteId])
  return { inviteId, alreadyInvited: Boolean(existing && linked) }
}

async function markEventInviteDelivered(t: Db, optionId: string, inviteId: string): Promise<void> {
  await t.query(`UPDATE event_phone_invites SET delivered_at = now() WHERE option_id = $1 AND invite_id = $2`, [optionId, inviteId])
}

export async function deliverWaitingEvents(t: Db, providerId: string, userId: string, inviteIds: string[]): Promise<number> {
  if (!inviteIds.length) return 0
  const verified = await maybeOne<{ phone: string }>(t, `SELECT phone FROM users WHERE id = $1 AND phone_verified_at IS NOT NULL`, [userId])
  if (!verified || await isBlocked(t, providerId, userId)) return 0
  // Claim-time pair gate (unmatched-number invites can predate the block):
  // a pair-blocked joiner never gets waiting events. Flag-gated like every
  // other v3 gate so OFF stays exact 6.5.
  if (reportV3Enabled() && await eitherBlocked(t, await providerUserId(t, providerId), userId)) return 0
  const account = await phonePlayers(t, userId)
  if (!account.self && !account.junior) return 0
  const waiting = await t.query<{ eventId: string; optionId: string; inviteId: string }>(
    `SELECT w.event_id AS "eventId", w.option_id AS "optionId", w.invite_id AS "inviteId" FROM event_phone_invites w
     JOIN client_invites i ON i.id = w.invite_id
     WHERE w.invite_id = ANY($1::text[]) AND w.delivered_at IS NULL AND i.provider_id = $2 AND i.phone = $3`,
    [inviteIds, providerId, verified.phone])
  let delivered = 0
  const actor = { userId, providerId: null as string | null }
  for (const w of waiting) {
    try {
      const event = await requireEventRow(t, w.eventId)
      if (event.creatorProviderId !== providerId || event.kind !== 'camp') { await markEventInviteDelivered(t, w.optionId, w.inviteId); continue }
      const span = await eventSpan(t, event.id)
      if (!span || new Date(span.lastEndsAt).getTime() <= businessNow().getTime()) { await markEventInviteDelivered(t, w.optionId, w.inviteId); continue }
      if (event.status !== 'published') continue
      // Serialize concurrent joins on the option row, then re-read seats and dupes
      // in this tx so the second joiner sees the first joiner's registration.
      await t.query(`SELECT id FROM event_options WHERE id = $1 FOR UPDATE`, [w.optionId])
      const option = (await listOptions(t, event)).find((o) => o.id === w.optionId)
      if (!option) { await markEventInviteDelivered(t, w.optionId, w.inviteId); continue }
      const player = pickPhonePlayer(account, event.audience === 'juniors')
      if (!player) continue
      const dupe = await maybeOne<{ status: string }>(t,
        `SELECT status FROM event_registrations WHERE option_id = $1 AND player_id = $2 AND status IN ${REG_OPEN_SQL}`, [option.id, player.id])
      if (dupe) { await markEventInviteDelivered(t, w.optionId, w.inviteId); delivered += 1; continue }
      if (option.seatsLeft > 0) {
        await inviteToOption(t, actor as never, { eventId: event.id, optionId: option.id, playerId: player.id }, { joinInvite: { providerId, inviteId: w.inviteId } })
      } else {
        await t.query(
          `INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents,
             payment_status, hold_expires_at, waitlisted_at, photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip,
             looking_for_partner, partner_invite_code, waiting_partner_registration_id, order_id, fee_share_cents, order_position, offer_expires_at)
           VALUES ($1,$2,$3,$4,$5,(SELECT display_name FROM players WHERE id = $5),$6,'waitlisted',NULL,$7,'none',NULL,now(),false,NULL,NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,NULL,NULL)`,
          [newId('reg'), event.id, option.id, providerId, player.id, userId, option.currentPriceCents])
        await markEventInviteDelivered(t, w.optionId, w.inviteId)
      }
      delivered += 1
    } catch { /* leave pending for a later join */ }
  }
  return delivered
}

export async function remindInvite(t: Db, actor: Actor, registrationId: string): Promise<{ message: string }> {
  const event = await requireEventRow(t, (await requireRegistration(t, registrationId)).eventId)
  if (event.creatorProviderId !== actor.providerId) throw fail.forbidden('Only the camp organizer can remind.', { reason: 'not_organizer' })
  const { reg } = await lockRegistration(t, registrationId)
  if (reg.status !== 'invited') throw fail.conflict('Only pending invites can be reminded.', { reason: 'not_invited' })
  const [last] = await t.query<{ sentAt: Date }>(
    `SELECT max(sent_at) AS "sentAt" FROM payment_reminders WHERE registration_id = $1 AND NOT skipped`, [registrationId])
  if (last?.sentAt && Date.now() - new Date(last.sentAt).getTime() < INVITE_REMIND_GAP_MS) throw remindedTodayError(last.sentAt, event.timezone)
  const name = reg.playerName.trim().split(/\s+/)[0] || reg.playerName
  await t.query(`INSERT INTO payment_reminders (id, registration_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3)`,
    [newId('prm'), registrationId, actor.userId])
  await notifyBooker(t, reg, 'event.invited', `${event.title}: invite reminder`, `${event.title} is holding a spot for ${reg.playerName}. Sign up when ready.`, `event.invited:${reg.id}`)
  return { message: `Reminder sent to ${name}.` }
}

export async function cancelInvite(t: Db, actor: Actor, target: { registrationId?: string; inviteId?: string }): Promise<{ message: string }> {
  if (target.inviteId && !target.registrationId) {
    const link = await maybeOne<{ eventId: string }>(t, `SELECT event_id AS "eventId" FROM event_phone_invites WHERE invite_id = $1 AND delivered_at IS NULL`, [target.inviteId])
    if (!link) throw fail.notFound('Invite')
    const event = await requireEventRow(t, link.eventId, { forUpdate: true })
    if (event.creatorProviderId !== actor.providerId) throw fail.forbidden('Only the camp organizer can cancel invites.', { reason: 'not_organizer' })
    await t.query(`DELETE FROM event_phone_invites WHERE invite_id = $1`, [target.inviteId])
    const leftover = await maybeOne<{ y: number }>(t,
      `SELECT 1 AS y FROM event_phone_invites WHERE invite_id = $1 UNION ALL SELECT 1 AS y FROM offering_phone_invites WHERE invite_id = $1 AND delivered_at IS NULL LIMIT 1`, [target.inviteId])
    if (!leftover) await removeInvite(t, actor.providerId, target.inviteId)
    return { message: 'Invite cancelled.' }
  }
  const registrationId = target.registrationId!
  const event = await requireEventRow(t, (await requireRegistration(t, registrationId)).eventId, { forUpdate: true })
  if (event.creatorProviderId !== actor.providerId) throw fail.forbidden('Only the camp organizer can cancel invites.', { reason: 'not_organizer' })
  const { reg } = await lockRegistration(t, registrationId)
  if (reg.status !== 'invited') throw fail.conflict('Only pending invites can be cancelled.', { reason: 'not_invited' })
  const name = reg.playerName.trim().split(/\s+/)[0] || reg.playerName
  await t.query(`UPDATE event_registrations SET status = 'withdrawn', cancelled_at = now(), cancelled_by_user_id = $2, offer_expires_at = NULL, updated_at = now() WHERE id = $1`, [registrationId, actor.userId])
  await t.query(`INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'withdraw', $4, $5)`,
    [newId('erc'), registrationId, actor.userId, JSON.stringify({ status: 'invited' }), JSON.stringify({ status: 'withdrawn' })])
  await notifyBooker(t, reg, 'event.invite_cancelled', `${event.title}: invite cancelled`, `The invite for ${reg.playerName} is off.`, `event.invite_cancelled:${registrationId}`)
  await promoteEventWaitlist(t, event)
  return { message: 'Invite cancelled.' }
}

export async function promoteEventWaitlist(t: Db, event: EventRow): Promise<void> {
  const span = await eventSpan(t, event.id)
  if (!signupState({ status: event.status, signupDeadline: null }, span?.firstStartsAt ?? null).open) return
  const waiting = await t.query<RegistrationRow>(
    `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND r.status = 'waitlisted'
       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $2 AND pb.user_id = r.booked_by_user_id)
     ORDER BY r.waitlisted_at, r.created_at, r.id FOR UPDATE OF r`, [event.id, event.creatorProviderId])
  for (const reg of waiting) {
    const option = (await listOptions(t, event)).find((o) => o.id === reg.optionId)
    if (!option || option.seatsLeft <= 0 || (option.division && option.division.drawStatus !== 'none')) continue
    await giveEventSpot(t, event, reg, option, span!)
  }
}

async function giveEventSpot(t: Db, event: EventRow, reg: RegistrationRow, option: { label: string; currentPriceCents: number }, span: { firstStartsAt: Date | string }, admitted = false): Promise<{ expires: Date | null }> {
  const price = option.currentPriceCents
  const coach = firstName(event.creatorName)
  const self = !reg.playerId || (await maybeOne<{ userId: string | null }>(t, `SELECT user_id AS "userId" FROM players WHERE id = $1`, [reg.playerId]))?.userId === reg.bookedByUserId
  const kid = firstName(reg.playerName)
  if (reg.payMethod === 'card') {
    const start = new Date(span.firstStartsAt).getTime()
    const expires = new Date(Math.min(start, Math.max(businessNow().getTime() + HOLD_MS, Math.min(businessNow().getTime() + OFFER_MS, start - 3_600_000))))
    await t.query(`UPDATE event_registrations SET status = 'offered', price_cents = $2, offer_expires_at = $3, updated_at = now() WHERE id = $1`, [reg.id, price, expires])
    await addEventStudent(t, event, reg.playerId)
    await notifyBooker(t, reg, 'event.waitlist_offered', admitted ? ADMIT_COPY.noticeOffered.replace('{coach}', coach).replace('{title}', event.title) : `A spot opened: ${event.title}`, `${reg.playerName} · ${option.label}.${payLine(price, event.creatorName, 'card', formatDateTime(expires, event.timezone)) || ` Take it by ${formatDateTime(expires, event.timezone)}.`}`, `event.offered:${reg.id}`)
    return { expires }
  }
  await t.query(`UPDATE event_registrations SET status = 'confirmed', price_cents = $2, updated_at = now() WHERE id = $1`, [reg.id, price])
  await pairWaitingPartner(t, reg.id)
  await addEventStudent(t, event, reg.playerId)
  await recordRegistrationFirstJoin(t, reg.id, reg.status)
  await notifyBooker(t, reg, 'event.waitlist_confirmed', admitted ? `${admitNoticeTitle(coach, kid, self, event.title)} · ${option.label}.` : `${(self ? ADMIT_COPY.openedYou : ADMIT_COPY.openedKid).replace(/\{kid\}/g, kid).replace('{title}', event.title)} · ${option.label}.`, payLine(price, event.creatorName, reg.payMethod).trim() || `${reg.playerName} · ${option.label}.`, `event.waitlist_confirmed:${reg.id}`)
  await notifyHosts(t, event, 'event.signup', `${reg.playerName} signed up for ${event.title}`, `${option.label} (from the waitlist).${reg.photoConsent ? '' : ' No photos.'}`, { dedupe: `event.signup:${reg.id}` })
  return { expires: null }
}

export interface AdmitSize { option: number | null; event: number | null; size: number; limit: number; taken: number }

export async function admitSize(t: Db, event: Pick<EventRow, 'id' | 'capacity'>, optionId: string, freed: ReadonlySet<string> = new Set(), daily = false): Promise<AdmitSize> {
  const raw = await maybeOne<{ capacity: number | null; taken: number; dayIds: string[] }>(t,
    `SELECT o.capacity, o.day_ids AS "dayIds", (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN ${REG_SEAT_SQL})::int AS taken
     FROM event_options o WHERE o.id = $1`, [optionId])
  if (!raw) throw fail.notFound('Option')
  const days = (await listDays(t, event.id)).filter((d) => raw.dayIds.includes(d.id) && d.status === 'scheduled')
  const busiest = days.length ? Math.max(...days.map((d) => d.seatsTaken - (freed.has(d.id) ? 1 : 0))) : 0
  const optionCap = raw.capacity !== null && raw.taken >= raw.capacity ? raw.taken + 1 : null
  const eventCap = event.capacity !== null && busiest >= event.capacity ? busiest + 1 : null
  const size = raw.capacity !== null ? Math.max(raw.capacity, raw.taken + 1) : Math.max(event.capacity ?? 0, busiest + 1)
  const byOption = raw.capacity !== null && (optionCap !== null || eventCap === null) && !(daily && eventCap !== null)
  return { option: optionCap, event: eventCap, size, limit: byOption ? raw.capacity! : event.capacity ?? busiest, taken: byOption ? raw.taken : busiest }
}

export async function admitRegistration(t: Db, registrationId: string): Promise<{ message: string }> {
  const { event, reg } = await lockRegistration(t, registrationId)
  const name = reg.playerName.trim().split(/\s+/)[0] || reg.playerName
  if (reg.status !== 'waitlisted') throw fail.conflict(ADMIT_COPY.notWaiting.replace('{name}', name), { reason: 'not_waiting' })
  const span = await eventSpan(t, event.id)
  if (event.status !== 'published' || !span || new Date(span.lastEndsAt).getTime() <= businessNow().getTime()) throw fail.conflict('This has ended or isn’t open.', { reason: 'not_open' })
  const before = (await listOptions(t, event)).find((o) => o.id === reg.optionId)
  if (!before) throw fail.notFound('Option')
  if (before.division && before.division.drawStatus !== 'none') throw fail.conflict('The draw is already made for this division.', { reason: 'draw_made' })
  const { expires } = await giveEventSpot(t, event, reg, before, span, true)
  const payer = await payerName(t, reg)
  return { message: expires ? ADMIT_COPY.untilToPay.replace('{name}', name).replace('{when}', formatDateTime(expires, event.timezone)) : ADMIT_COPY.inTold.replace('{name}', name).replace('{payer}', payer) }
}

const cancelPendingCheckouts = (t: Db, registrationId: string) => cancelOpenCheckouts(t, { registrationId })

async function refundUpTo(t: Db, regId: string, cents: number, effects: Effects, withFee: boolean): Promise<{ cents: number; backCents: number }> {
  if (cents <= 0) return { cents: 0, backCents: 0 }
  const payments = await t.query<{ id: string; refundable: number }>(
    `SELECT id, amount_cents - refund_requested_cents AS refundable FROM payments
     WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC, id DESC`, [regId])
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
  if (claim) await addRefundDue(t, { providerId: reg.providerId, target, cents: claimCents, method: claim.method, reason, fromClaim: true, claim })
}

interface Settled { refundedCents: number; balanceDueCents: number; outsideBackCents: number }

async function settleToPrice(t: Db, reg: RegistrationRow, newPrice: number, effects: Effects): Promise<Settled> {
  const excess = reg.paymentStatus === 'waived' ? 0 : reg.paidCents + reg.paidExternalCents - newPrice
  const refund = await refundUpTo(t, reg.id, Math.min(excess, reg.paidCents), effects, true)
  const refundedCents = refund.backCents
  const outsideBackCents = Math.max(0, Math.min(reg.paidExternalCents, excess - refund.cents))
  const { paymentStatus, balance } = moneyState({ ...reg, paidExternalCents: reg.paidExternalCents - outsideBackCents }, newPrice, refund.cents)
  const owed = reg.status === 'confirmed' ? balance : 0
  effects.checkouts = [...(effects.checkouts ?? []), ...await cancelPendingCheckouts(t, reg.id)]
  await t.query(`UPDATE event_registrations SET price_cents = $2, payment_status = $3, balance_due_cents = $4, paid_external_cents = paid_external_cents - $5, updated_at = now() WHERE id = $1`,
    [reg.id, newPrice, paymentStatus, owed > 0 ? owed : null, outsideBackCents])
  await reconcileRegistrationClaim(t, reg.id)
  return { refundedCents, balanceDueCents: owed, outsideBackCents }
}

const askBack = (event: Pick<EventRow, 'creatorName'>, cents: number, method: string | null = null) => askBackText(event.creatorName, cents, method)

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

function refundPctFor(event: Pick<EventRow, 'refundFullDaysBefore' | 'lateRefundPct'>, firstStartsAt: Date | null, now = businessNow().getTime()): number {
  if (!firstStartsAt) return 100
  return (new Date(firstStartsAt).getTime() - now) / 86_400_000 >= event.refundFullDaysBefore ? 100 : event.lateRefundPct
}

interface ClaimBack { claim: SentClaim | null; backCents: number; rule: 'policy' | 'none' }

const claimBackFor = (claim: SentClaim | null, pctBack: number): number => claim ? Math.round((claimLeft(claim) * pctBack) / 100) : 0

const claimBackAt = (claim: SentClaim | null, pctBack: number, rule: 'policy' | 'none' = 'policy'): ClaimBack =>
  ({ claim, backCents: claimBackFor(claim, pctBack), rule })

async function moneyBackOnClose(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'playerName' | 'payMethod'>, outside: number, c: ClaimBack, why: string, dedupe: string, skipClaimNotice = false): Promise<string> {
  await tellOrganizerToPayBack(t, event, reg, outside, why, `event.money_back:${dedupe}`)
  if (c.claim && !skipClaimNotice) {
    const payer = (await maybeOne<{ name: string }>(t, `SELECT u.display_name AS name FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE r.id = $1`, [reg.id]))?.name ?? reg.playerName
    await enqueue(t, { userId: event.creatorUserId, kind: 'payment.claim_check', title: `${payer} says they paid you`, body: `${event.title}: ${why}${claimCoachText(payer.trim().split(/\s+/)[0] || payer, c.claim, c.backCents, c.rule)}`, link: '/money#claim-checks', dedupeKey: `payment.claim_check:${dedupe}` })
  }
  return `${askBack(event, outside, reg.payMethod)}${c.claim ? ` ${claimPreviewText(event.creatorName, c.claim, c.backCents)}` : ''}`
}

async function tellOrganizerToPayBack(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'playerName' | 'payMethod'>, cents: number, why: string, dedupe: string) {
  if (cents <= 0) return
  await enqueue(t, {
    userId: event.creatorUserId, kind: 'event.money_back', title: `Send ${reg.playerName} ${formatMoney(cents)} back`,
    body: `${event.title}: ${why} ${paidYouText(reg.playerName, reg.payMethod)}. Send them ${formatMoney(cents)} back.`, link: `/events/${event.id}?tab=signups`, dedupeKey: dedupe,
  })
}

export interface CancelTerms { refundCents: number; summary: string }

export interface CancelTermsFull extends CancelTerms { outsideBackCents: number; claimBackCents: number }

type TermsReg = Pick<RegistrationRow, 'status' | 'paidCents' | 'paidExternalCents'> & Partial<ClaimColumns> & { feeLeftCents?: number; payMethod?: string | null }
type TermsEvent = Pick<EventRow, 'refundFullDaysBefore' | 'lateRefundPct' | 'creatorName'>

export function cancelTermsFor(reg: TermsReg, event: TermsEvent, firstStartsAt: Date | null, now = businessNow().getTime()): CancelTermsFull | null {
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
  const keptFee = reg.paidCents > 0 ? ' The card fee isn’t given back.' : ''
  if (daysBefore >= event.refundFullDaysBefore || event.lateRefundPct >= 100) {
    const card = reg.paidCents > 0 ? `Full refund: ${formatMoney(reg.paidCents + (reg.feeLeftCents ?? 0))} back to your card.` : 'Full refund.'
    return { refundCents: reg.paidCents, outsideBackCents: outside, summary: `${card}${askBack(event, outside, reg.payMethod)}` }
  }
  const refund = Math.round((reg.paidCents * event.lateRefundPct) / 100)
  const outsideBack = Math.round((outside * event.lateRefundPct) / 100)
  if (!refund && !outsideBack) return { refundCents: 0, outsideBackCents: 0, summary: 'Late cancellation: no refund.' }
  const card = refund ? ` ${formatMoney(refund)} back (${event.lateRefundPct}%).${keptFee}` : ` ${event.lateRefundPct}% back.`
  return { refundCents: refund, outsideBackCents: outsideBack, summary: `Late cancellation:${card}${askBack(event, outsideBack, reg.payMethod)}` }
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
  const checkouts = await cancelPendingCheckouts(t, id)
  if (checkouts.length) effects.checkouts = checkouts
  await owesBack(t, reg, terms.outsideBackCents, claim, terms.claimBackCents, 'Cancelled')
  await t.query(`UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = booked_by_user_id,
    hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [id, paymentStatus])
  await reshareOrder(t, (await maybeOne<{ orderId: string | null }>(t, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [id]))?.orderId)
  await onEntryClosing(t, id)
  const who = (await maybeOne<{ payer: string; you: boolean }>(t,
    `SELECT u.display_name AS payer, (p.user_id IS NOT DISTINCT FROM r.booked_by_user_id) AS you FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1`, [id]))!
  const firstOf = (name: string) => name.trim().split(/\s+/)[0] || name
  const cardBack = refunded.backCents > 0 ? formatMoney(refunded.backCents) : null
  if (reg.status === 'confirmed') {
    const coachTitle = (who.you ? CANCEL_SIGNUP_COPY.coachTitleSelf : CANCEL_SIGNUP_COPY.coachTitle).replace('{payer}', who.payer).replace('{kid}', firstOf(reg.playerName)).replace('{title}', event.title)
    const coachBody = claim ? claimCoachText(firstOf(who.payer), claim, terms.claimBackCents).trim() : cardBack ? CANCEL_SIGNUP_COPY.coachCard.replace('{amount}', cardBack).replace('{payer}', firstOf(who.payer)) : ''
    await notifyHosts(t, event, claim ? 'payment.claim_check' : 'event.signup_cancelled', coachTitle, coachBody, { dedupe: `event.signup_cancelled:${id}`, link: claim ? '/money#claim-checks' : undefined })
    await notifyBooker(t, reg, 'event.signup_cancelled', CANCEL_SIGNUP_COPY.familyTitle.replace('{whose}', who.you ? 'your' : `${firstOf(reg.playerName)}’s`).replace('{title}', event.title),
      cardBack ? CANCEL_SIGNUP_COPY.familyCard.replace('{amount}', cardBack) : terms.summary, `event.signup_cancelled:${id}:family`)
  }
  await moneyBackOnClose(t, event, reg, terms.outsideBackCents, claimBack, `${reg.playerName} cancelled.`, `${id}:cancel`, reg.status === 'confirmed')
  await promoteEventWaitlist(t, event)
  const summary = terms.summary
  return { reg: (await getRegistration(t, id))!, summary, effects }
}

type Refund = 'full' | 'policy' | 'none'

async function closeWithRefund(t: Db, event: EventRow, reg: RegistrationRow, refund: Refund, byUserId: string, why: string, dedupe: string, effects: Effects, reason: string): Promise<{ refundedCents: number; baseCents: number; directBackCents: number; askBack: string }> {
  const span = await eventSpan(t, event.id)
  const policyTerms = cancelTermsFor({ ...reg, status: 'confirmed' }, event, span?.firstStartsAt ?? null)
  if (refund === 'policy' && refundPctFor(event, span?.firstStartsAt ?? null) >= 100) refund = 'full'
  const amount = refund === 'full' ? reg.paidCents : refund === 'policy' ? policyTerms?.refundCents ?? 0 : 0
  const outside = refund === 'full' ? reg.paidExternalCents : refund === 'policy' ? policyTerms?.outsideBackCents ?? 0 : 0
  const claim = sentClaimOf(reg)
  const refunded = await refundUpTo(t, reg.id, amount, effects, refund === 'full')
  const paymentStatus = statusAfterClosing(reg, refunded.cents)
  effects.checkouts = [...(effects.checkouts ?? []), ...await cancelPendingCheckouts(t, reg.id)]
  const claimBack = refund === 'full' ? claimBackAt(claim, 100) : refund === 'policy' ? { claim, backCents: policyTerms?.claimBackCents ?? 0, rule: 'policy' as const } : claimBackAt(claim, 0, 'none')
  await owesBack(t, reg, outside, claim, claimBack.backCents, reason)
  await t.query(`UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = $3,
    hold_expires_at = NULL, offer_expires_at = NULL, ${CLEAR_CLAIM}, updated_at = now() WHERE id = $1`, [reg.id, paymentStatus, byUserId])
  await onEntryClosing(t, reg.id)
  const askBack = await moneyBackOnClose(t, event, reg, outside, claimBack, why, dedupe)
  return { refundedCents: refunded.backCents, baseCents: refunded.cents, directBackCents: outside + claimBack.backCents, askBack }
}

export async function removeRegistration(t: Db, id: string, refund: Refund, byUserId: string): Promise<{ reg: RegistrationRow; refundedCents: number; message: string; effects: Effects }> {
  const { event, reg } = await lockRegistration(t, id)
  if (!['held', 'confirmed', 'waitlisted', 'offered', 'withdrawn', 'invited'].includes(reg.status)) throw fail.conflict('This sign-up is already closed.', { reason: 'already_closed' })
  const effects = noEffects()
  const { refundedCents: refunded, baseCents, directBackCents, askBack: back } = await closeWithRefund(t, event, reg, refund, byUserId, `${reg.playerName} was removed.`, `${id}:removed`, effects, 'Removed')
  const money = refunded ? `${formatMoney(refunded)} is on its way back to you.${back}` : back ? back.trim() : 'No refund.'
  await notifyBooker(t, reg, 'event.removed', `${reg.playerName} was removed from ${event.title}`, money, `event.removed:${id}`)
  if (['held', 'confirmed', 'offered', 'invited'].includes(reg.status)) await promoteEventWaitlist(t, event)
  const payer = (await maybeOne<{ name: string }>(t, `SELECT u.display_name AS name FROM users u WHERE u.id = $1`, [reg.bookedByUserId]))?.name ?? reg.playerName
  const message = refundResultText({ name: reg.playerName, cardBackCents: refunded, baseCents, directBackCents, payer, method: reg.payMethod })
  return { reg: (await getRegistration(t, id))!, refundedCents: refunded, message, effects }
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

export async function onRegistrationPaid(t: Db, payment: { id: string; registrationId: string | null; amountCents: number }, quiet = false): Promise<Effects> {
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
  await addEventStudent(t, event, reg.playerId)
  await recordRegistrationFirstJoin(t, reg.id, reg.status)
  await reconcileRegistrationClaim(t, reg.id, { byCard: true })
  if (holding) {
    if (!quiet) await announceConfirmed(t, event, reg, label)
    await pairWaitingPartner(t, reg.id)
  } else {
    await notifyHosts(t, event, 'payment.received', `${reg.playerName} paid ${formatMoney(payment.amountCents)}`, `${event.title}.`, { dedupe: `payment.received:${payment.id}`, coHostsOnly: false })
  }
  if (balance > 0 && !reg.sentAt) await notifyBooker(t, reg, 'event.balance_due', `${event.title}: ${formatMoney(balance)} left to pay`, `${reg.playerName} · ${label}. The price changed before your payment finished.`, `event.balance_due:${payment.id}`)
  return effects
}

export async function letGoHeldRegistration(t: Db, userId: string, id: string): Promise<Effects> {
  const { event, reg } = await lockRegistration(t, id)
  if (reg.bookedByUserId !== userId) throw fail.notFound('Sign-up')
  if (reg.status !== 'held') throw fail.conflict(HOLD_COPY.notHeld, { reason: 'not_held' })
  const orderId = (await maybeOne<{ orderId: string | null }>(t, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [id]))?.orderId ?? null
  const released = await t.query<{ id: string }>(
    `UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, updated_at = now()
     WHERE status = 'held' AND (id = $1 OR ($2::text IS NOT NULL AND order_id = $2)) RETURNING id`, [id, orderId])
  const effects: Effects = { refunds: [], charges: [], checkouts: [] }
  for (const r of released) {
    effects.checkouts!.push(...(await cancelPendingCheckouts(t, r.id)))
    await onEntryClosing(t, r.id)
  }
  await promoteEventWaitlist(t, event)
  return effects
}

export async function expireRegistrationHolds(db: Db, tx: <T>(fn: (t: Db) => Promise<T>) => Promise<T>): Promise<number> {
  const due = await db.query<{ id: string }>(
    `SELECT id FROM event_registrations WHERE (status = 'held' AND hold_expires_at < $1::timestamptz) OR (status = 'offered' AND offer_expires_at < $1::timestamptz) OR (status = 'invited' AND offer_expires_at < $1::timestamptz) LIMIT 500`, [businessNow()])
  const pages: string[] = []
  await forEachIsolated(due, 'events.expire_hold_failed', (r) => r.id, async ({ id }) => {
    await tx(async (t) => {
      const { event, reg } = await lockRegistration(t, id)
      const rows = await t.query(
        `UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now()
         WHERE id = $1 AND ((status = 'held' AND hold_expires_at < $2::timestamptz) OR (status = 'offered' AND offer_expires_at < $2::timestamptz) OR (status = 'invited' AND offer_expires_at < $2::timestamptz)) RETURNING id`, [id, businessNow()])
      if (!rows.length) return
      pages.push(...await cancelPendingCheckouts(t, id))
      await onEntryClosing(t, id)
      const orderId = (await maybeOne<{ orderId: string | null }>(t, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [id]))?.orderId
      const siblings = orderId ? await t.query<{ id: string }>(
        `UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, updated_at = now() WHERE order_id = $1 AND status = 'held' RETURNING id`, [orderId]) : []
      for (const sibling of siblings) {
        pages.push(...await cancelPendingCheckouts(t, sibling.id))
        await onEntryClosing(t, sibling.id)
      }
      await notifyBooker(t, reg, 'event.expired', `Spot released: ${event.title}`, 'The time to pay ran out, so the spot went to the next person. Sign up again any time.', orderId ? `event.expired:${orderId}` : `event.expired:${id}`)
      await promoteEventWaitlist(t, event)
    })
  })
  await expireCheckouts(pages)
  return due.length
}

export interface DirectRefund { registrationId: string; playerName: string; amountCents: number; method: 'venmo' | 'zelle' | 'cash' }

const DIRECT_BY = { venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' } as const

function refundsLine(refundedCents: number, direct: DirectRefund[]): string {
  const card = refundedCents ? `Back to cards: ${formatMoney(refundedCents)}.` : ''
  const outside = direct.length ? `You send back: ${direct.map((d) => `${d.playerName} ${formatMoney(d.amountCents)} ${DIRECT_BY[d.method]}`).join(', ')}.` : ''
  return [card, outside].filter(Boolean).join(' ') || 'Nobody gets money back.'
}

const SELECTED_DAYS_CANCEL_BLOCKED = 'This camp has sign-ups for chosen days, so a single day can’t be cancelled yet.'

export async function refuseSelectedDayCancellation(t: Db, dayIds: string[]): Promise<void> {
  if (!dayIds.length) return
  const chosen = await maybeOne(t,
    `SELECT 1 FROM event_registrations r WHERE r.day_ids IS NOT NULL AND r.day_ids && $1::text[] AND r.status IN ${REG_SEAT_SQL} LIMIT 1`, [dayIds])
  if (chosen) throw fail.conflict(SELECTED_DAYS_CANCEL_BLOCKED, { reason: 'selected_days_cancel_blocked' })
}

export async function cancelEventDay(t: Db, event: EventRow, dayId: string, reason: string | null): Promise<{ notified: number; refundedCents: number; owedReducedCents: number; directRefunds: DirectRefund[]; refundsLine: string; effects: Effects }> {
  const day = await maybeOne<{ startsAt: Date; status: string; date: string }>(t, `SELECT starts_at AS "startsAt", status, date::text AS date FROM event_days WHERE id = $1 AND event_id = $2 FOR UPDATE`, [dayId, event.id])
  if (!day) throw fail.notFound('Day')
  if (day.status !== 'scheduled') throw fail.conflict('That day is already cancelled.', { reason: 'day_cancelled' })
  if (new Date(day.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict('That day has already started.', { reason: 'started' })
  await refuseSelectedDayCancellation(t, [dayId])
  await t.query(`UPDATE event_days SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [dayId, reason])
  const regs = await t.query<RegistrationRow>(
    `SELECT ${ROW_COLUMNS} FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.event_id = $1 AND $2 = ANY(${regDaysSql('r', 'o')}) AND r.status IN ('held','confirmed','offered') FOR UPDATE OF r`, [event.id, dayId])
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
    else if (owedBefore > settled.balanceDueCents && !claimBack) money = ` You now pay ${formatMoney(owedBefore - settled.balanceDueCents)} less.`
    money += `${askBack(event, settled.outsideBackCents, reg.payMethod)}${claim && claimBack ? ` ${claimPreviewText(event.creatorName, claim, claimBack)}` : ''}`
    await tellOrganizerToPayBack(t, event, reg, settled.outsideBackCents, `${dayLabel} is cancelled.`, `event.money_back:${dayId}:${reg.id}`)
    if (settled.outsideBackCents) directRefunds.push({ registrationId: reg.id, playerName: reg.playerName, amountCents: settled.outsideBackCents, method: directMethodOf(reg, null) })
    await owesBack(t, reg, settled.outsideBackCents, claim, claimBack, `${dayLabel} cancelled`)
    if (claim && claimBack) {
      directRefunds.push({ registrationId: reg.id, playerName: reg.playerName, amountCents: claimBack, method: claim.method })
      await t.query(`UPDATE event_registrations SET sent_back_cents = sent_back_cents + $2 WHERE id = $1 AND sent_at IS NOT NULL`, [reg.id, claimBack])
      await enqueue(t, { userId: event.creatorUserId, kind: 'payment.refund_directly', title: `Send ${reg.playerName} money back`, body: `${event.title}: ${dayLabel} is cancelled.${claimCoachText(reg.playerName, claim, claimBack)}`, link: `/events/${event.id}?tab=signups`, dedupeKey: `payment.refund_directly:${dayId}:${reg.id}` })
    }
    await notifyBooker(t, reg, 'event.day_cancelled', `${event.title}: ${dayLabel} is cancelled`, `${reg.playerName} · ${when}.${money}`, `event.day_cancelled:${dayId}:${reg.id}`)
  }
  await notifyHosts(t, event, 'event.day_cancelled', `${event.title}: ${dayLabel} is cancelled`, reason ?? 'Cancelled by the organizer.', { link: `/events/${event.id}`, dedupe: `event.day_cancelled:${dayId}`, coHostsOnly: true })
  await postGroupCampDayCancelled(t, event, { id: dayId, startsAt: day.startsAt }, regs.map((r) => r.bookedByUserId))
  return { notified: regs.length, refundedCents, owedReducedCents, directRefunds, refundsLine: refundsLine(refundedCents, directRefunds), effects }
}

export interface SignupDayCancelOutcome {
  dayId: string; dayLabel: string; shareCents: number; feeKeptCents: number; refundedCents: number
  priceAfterCents: number; remainingDays: number; wholeCancelled: boolean; rule: string; refundLine: string; summary: string; effects: Effects
}

export async function cancelSignupDay(t: Db, regId: string, dayId: string): Promise<SignupDayCancelOutcome> {
  const { event, reg } = await lockRegistration(t, regId)
  if (!['held', 'confirmed', 'offered'].includes(reg.status)) throw fail.conflict('This sign-up can’t change days any more.', { reason: 'not_cancellable' })
  const day = await maybeOne<{ startsAt: Date; status: string }>(t, `SELECT starts_at AS "startsAt", status FROM event_days WHERE id = $1 AND event_id = $2`, [dayId, event.id])
  if (!day) throw fail.notFound('Day')
  if (day.status !== 'scheduled') throw fail.conflict('That day is already cancelled.', { reason: 'day_cancelled' })
  if (new Date(day.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict('That day has already started.', { reason: 'started' })
  if (!reg.dayIds.includes(dayId)) throw fail.badRequest('That day isn’t part of this sign-up.', { reason: 'not_included' })
  const remaining = reg.dayIds.filter((d) => d !== dayId)
  const dayLabel = formatDateTime(day.startsAt, event.timezone, { hour: undefined, minute: undefined })
  if (!remaining.length) {
    const span = await eventSpan(t, event.id)
    const terms = cancelTermsFor(reg, event, span?.firstStartsAt ?? null)
    const done = await cancelRegistration(t, regId)
    const after = (await getRegistration(t, regId))!
    return {
      dayId, dayLabel, shareCents: reg.priceCents, feeKeptCents: Math.max(0, reg.priceCents - (terms?.refundCents ?? 0)),
      refundedCents: terms?.refundCents ?? 0, priceAfterCents: after.priceCents, remainingDays: 0, wholeCancelled: true,
      rule: 'Last remaining day: the whole sign-up is cancelled.', refundLine: terms?.summary ?? done.summary, summary: done.summary, effects: done.effects,
    }
  }
  const scheduled = await t.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled'`, [event.id])
  const active = Math.max(1, scheduled.filter((d) => reg.dayIds.includes(d.id)).length)
  const share = Math.round(reg.priceCents / active)
  const pct = refundPctFor(event, day.startsAt)
  const dayRefund = Math.round((share * pct) / 100)
  const feeKept = share - dayRefund
  const effects = noEffects()
  const settled = await settleToPrice(t, reg, Math.max(0, reg.priceCents - share + feeKept), effects)
  const claim = sentClaimOf(reg)
  const claimBack = claimBackFor(claim, pct)
  await t.query(`UPDATE event_registrations SET day_ids = $2, updated_at = now() WHERE id = $1`, [regId, remaining])
  const after = (await getRegistration(t, regId))!
  let money = ''
  if (settled.refundedCents) money = ` ${formatMoney(settled.refundedCents)} is on its way back to you.`
  else if (reg.status === 'held' || reg.status === 'offered') money = ` The price is now ${formatMoney(after.priceCents)}.`
  else if (feeKept) money = ` Late cancellation: ${formatMoney(feeKept)} kept.`
  else if (!settled.outsideBackCents && !claimBack) money = ` You now pay ${formatMoney(share)} less.`
  money += `${askBack(event, settled.outsideBackCents, reg.payMethod)}${claim && claimBack ? ` ${claimPreviewText(event.creatorName, claim, claimBack)}` : ''}`
  const rule = pct >= 100 ? 'Free cancellation.' : `Late cancellation: ${formatMoney(feeKept)} kept (${100 - pct}% of the day’s share).`
  const refundLine = settled.refundedCents ? `${formatMoney(settled.refundedCents)} back to your card.` : money.trim()
  await owesBack(t, reg, settled.outsideBackCents, claim, claimBack, `${dayLabel} cancelled`)
  await notifyHosts(t, event, 'event.signup_cancelled', `${reg.playerName} cancelled ${dayLabel} (${event.title})`,
    `${dayLabel}: ${reg.playerName} cancelled one camp day.${money}`, { link: `/events/${event.id}?tab=signups`, dedupe: `event.signup_day_cancelled:${regId}:${dayId}` })
  await notifyBooker(t, reg, 'event.day_cancelled', `${event.title}: ${dayLabel} is cancelled`,
    `${reg.playerName} · ${dayLabel}.${money}`, `event.signup_day_cancelled:${regId}:${dayId}:family`)
  const summary = `${dayLabel} cancelled.${money}`
  return {
    dayId, dayLabel, shareCents: share, feeKeptCents: feeKept, refundedCents: settled.refundedCents,
    priceAfterCents: after.priceCents, remainingDays: remaining.length, wholeCancelled: false,
    rule, refundLine, summary, effects,
  }
}

export async function cancelWholeEvent(t: Db, event: EventRow, reason: string | null): Promise<{ notified: number; refundedCents: number; directRefunds: DirectRefund[]; refundsLine: string; effects: Effects }> {
  if (event.status !== 'published') throw fail.conflict('Only a published event can be cancelled. Delete a draft instead.', { reason: 'not_allowed' })
  await t.query(`UPDATE events SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1`, [event.id, reason])
  await t.query(`UPDATE event_days SET status = 'cancelled', cancel_reason = COALESCE(cancel_reason, $2) WHERE event_id = $1 AND status = 'scheduled' AND starts_at > $3::timestamptz`, [event.id, reason, businessNow()])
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
    effects.checkouts = [...(effects.checkouts ?? []), ...await cancelPendingCheckouts(t, reg.id)]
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

export async function settleOutside(t: Db, id: string, how: 'paid' | 'waived', method: 'cash' | 'venmo' | 'zelle' | null = null, quiet = false): Promise<RegistrationRow> {
  const { event, reg } = await lockRegistration(t, id)
  if (reg.status !== 'confirmed' || (reg.paymentStatus !== 'due' && reg.paymentStatus !== 'failed')) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (how === 'paid') checkOutsideMethod(event.methods, method, reg.paymentStatus === 'failed')
  const before = (await maybeOne<Omit<MarkPaidUndo, 'receiptId' | 'payments'>>(t, `SELECT ${SNAPSHOT_COLUMNS}, paid_external_cents AS "paidExternalCents" FROM event_registrations WHERE id = $1`, [id]))!
  const payments = await cancelOpenPayments(t, 'registration_id', id)
  const owed = reg.balanceDueCents ?? Math.max(0, reg.priceCents - reg.paidCents - reg.paidExternalCents)
  let receiptId: string | null = null
  let claimed: { at: Date | null; method: string | null } | null = null
  if (how === 'paid') {
    const claimAt = (await maybeOne<{ at: Date | null; method: string | null }>(t, `SELECT sent_at AS at, COALESCE(sent_method, pay_method) AS method FROM event_registrations WHERE id = $1`, [id]))!
    receiptId = await recordReceipt(t, { providerId: reg.providerId, target: { registrationId: id }, amountCents: owed, method: method ?? claimAt.method, claimKey: claimAt.at ? claimKey({ registrationId: id }, claimAt.at) : null })
    claimed = claimAt
  }
  const undo: MarkPaidUndo | null = how === 'paid' ? { ...before, receiptId, payments } : null
  await t.query(`UPDATE event_registrations SET payment_status = $2, paid_external_at = CASE WHEN $2 = 'paid_external' THEN now() END,
      paid_external_cents = paid_external_cents + CASE WHEN $2 = 'paid_external' THEN $3::int ELSE 0 END, balance_due_cents = NULL, ${how === 'paid' ? `${PAID_WITH_CLAIMED_METHOD}, ` : ''}${CLEAR_CLAIM}, mark_paid_undo = $4, updated_at = now() WHERE id = $1`,
    [id, how === 'paid' ? 'paid_external' : 'waived', owed, undo ? JSON.stringify(undo) : null])
  if (how === 'paid' && method) await t.query(`UPDATE event_registrations SET pay_method = $2 WHERE id = $1`, [id, method])
  if (!quiet && how === 'paid' && claimed?.at && (method ?? claimed.method) && (method ?? claimed.method) !== 'card') {
    const event = (await maybeOne<{ title: string; coach: string }>(t, `SELECT e.title, u.display_name AS coach FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id WHERE e.id = $1`, [reg.eventId]))!
    const { enqueue } = await import('../notifications/outbox')
    const { registrationPath } = await import('./links')
    await enqueue(t, { userId: reg.bookedByUserId, kind: 'payment.received', title: `Payment received: ${event.title}`, link: registrationPath(id), dedupeKey: `payment.got:${receiptId}`,
      body: CLAIMS_COPY.gotIt.replace('{coach}', event.coach.trim().split(/\s+/)[0] || event.coach).replace('{amount}', formatMoney(owed)).replace('{method}', PAY_METHOD_LABELS[(method ?? claimed.method) as 'venmo']).replace('{what}', event.title) })
  }
  return (await getRegistration(t, id))!
}

export async function unsettleOutside(t: Db, id: string): Promise<RegistrationRow> {
  const { reg } = await lockRegistration(t, id)
  const row = (await maybeOne<{ undo: MarkPaidUndo | null; paidExternalAt: Date | null }>(t, `SELECT mark_paid_undo AS undo, paid_external_at AS "paidExternalAt" FROM event_registrations WHERE id = $1`, [id]))!
  const undo = await undoCheck(t, 'registration_id', { id, status: reg.status, paymentStatus: reg.paymentStatus, paidExternalAt: row.paidExternalAt, undo: row.undo })
  await t.query(
    `UPDATE event_registrations SET payment_status = $2, pay_method = $3, sent_method = $4, sent_at = $5, sent_cents = $6, sent_back_cents = $7, not_received_at = $8, balance_due_cents = $9,
       paid_external_cents = $10, paid_external_at = NULL, mark_paid_undo = NULL, updated_at = now() WHERE id = $1`,
    [id, undo.paymentStatus, undo.payMethod, undo.sentMethod, undo.sentAt, undo.sentCents, undo.sentBackCents, undo.notReceivedAt, undo.balanceDueCents, undo.paidExternalCents ?? 0])
  return (await getRegistration(t, id))!
}

export async function changeRegistrationPaidMethod(t: Db, id: string, method: 'cash' | 'venmo' | 'zelle'): Promise<RegistrationRow> {
  const { event, reg } = await lockRegistration(t, id)
  await fixCheck(t, 'registration_id', id, reg.paymentStatus)
  if (!outsideMethods(event.methods).includes(method)) throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted' })
  await changeReceiptMethod(t, 'registration_id', id, method)
  await t.query(`UPDATE event_registrations SET pay_method = $2, mark_paid_undo = NULL, updated_at = now() WHERE id = $1`, [id, method])
  return (await getRegistration(t, id))!
}

export async function markRegistrationNotPaid(t: Db, id: string): Promise<RegistrationRow> {
  const { reg } = await lockRegistration(t, id)
  await fixCheck(t, 'registration_id', id, reg.paymentStatus)
  const reversed = await reverseAllReceipts(t, 'registration_id', id)
  await t.query(`UPDATE event_registrations SET payment_status = 'due', paid_external_at = NULL, paid_external_cents = GREATEST(0, paid_external_cents - $2), mark_paid_undo = NULL, updated_at = now() WHERE id = $1`, [id, reversed])
  return (await getRegistration(t, id))!
}

export interface MoveTarget {
  optionId: string; label: string; dayIds: string[]; priceCents: number; seatsLeft: number; seatsText: string; allowed: boolean
  reason: 'organizer_only' | 'full' | 'ineligible' | 'same_option' | 'started' | 'draw_made' | null; message: string | null
  refundChoice: boolean; refundOptions: RefundOptions | null; confirm: string; full: boolean
}

export interface RefundOptions { full: string; policy: string | null; none: string }

const MOVE_MESSAGES = {
  organizer_only: 'Switching cancels the current spot and its refund, so only {name} can do it.', full: 'Full.', ineligible: 'Not eligible for this one.',
  same_option: 'Already in this one.', started: 'It has already started.', draw_made: 'The draw is made, so divisions are set.',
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

export async function freedSpotText(t: Db, event: EventRow, reg: Pick<RegistrationRow, 'id' | 'optionId' | 'dayIds' | 'status'>, takingDayIds: readonly string[] = []): Promise<string | null> {
  if (!['held', 'confirmed', 'offered'].includes(reg.status)) return null
  const waiter = await maybeOne<{ playerName: string; payer: string; payMethod: string | null }>(t,
    `SELECT r.player_name AS "playerName", u.display_name AS payer, r.pay_method AS "payMethod" FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id
     WHERE r.option_id = $1 AND r.status = 'waitlisted' ORDER BY r.waitlisted_at, r.created_at, r.id LIMIT 1`, [reg.optionId])
  if (!waiter) return null
  const freed = new Set(reg.dayIds.filter((d) => !takingDayIds.includes(d)))
  const option = (await listOptions(t, event, undefined, freed)).find((o) => o.id === reg.optionId)
  if (!option) return null
  const days = await listDays(t, event.id)
  const eventCap = event.capacity ?? Number.MAX_SAFE_INTEGER
  const covered = days.filter((d) => option.dayIds.includes(d.id) && d.status === 'scheduled')
  const dayRoom = covered.length ? Math.min(...covered.map((d) => eventCap - d.seatsTaken + (freed.has(d.id) ? 1 : 0) - (takingDayIds.includes(d.id) && !reg.dayIds.includes(d.id) ? 1 : 0))) : 0
  const optionRoom = option.groupCapacity !== null ? option.groupCapacity - (option.capacity - option.seatsLeft) : Number.MAX_SAFE_INTEGER
  const taken = (await maybeOne<{ n: number }>(t, `SELECT count(*)::int AS n FROM event_registrations WHERE option_id = $1 AND status IN ${REG_SEAT_SQL} AND id <> $2`, [reg.optionId, reg.id]))!.n
  const room = Math.min(dayRoom, option.groupCapacity !== null ? option.groupCapacity - taken : optionRoom)
  if (room <= 0) return null
  const price = option.currentPriceCents
  const text = price <= 0 ? ADMIT_COPY.freedFree : waiter.payMethod === 'card' ? ADMIT_COPY.freedOffered : waiter.payer === waiter.playerName ? ADMIT_COPY.freedPaySelf : ADMIT_COPY.freedPay
  return text.replace('{name}', waiter.playerName).replace('{group}', option.label).replace('{payer}', waiter.payer).replace('{amount}', formatMoney(price))
}

export async function moveTargets(t: Db, event: EventRow, reg: RegistrationRow, canRefund: boolean): Promise<MoveTarget[]> {
  if (reg.status !== 'confirmed') notConfirmed()
  const span = await eventSpan(t, event.id)
  const started = !span || new Date(span.firstStartsAt).getTime() <= businessNow().getTime()
  const player = reg.playerId ? await maybeOne<Parameters<typeof eligibilityFor>[1]>(t,
    `SELECT id, user_id AS "userId", guardian_user_id AS "guardianUserId", display_name AS "displayName", birth_date AS "birthDate", birth_year AS "birthYear", gender,
       utr_singles AS "utrSingles", utr_doubles AS "utrDoubles", ntrp, wtn, utr_profile_id AS "utrProfileId", tier FROM players WHERE id = $1`, [reg.playerId]) : null
  const ageDate = event.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
  const options = await listOptions(t, event, undefined, new Set(reg.dayIds))
  const shown = new Map((await listOptions(t, event)).map((o) => [o.id, o.seatsLeft]))
  const from = options.find((o) => o.id === reg.optionId)
  const refundOptions = started || !canRefund ? null : refundOptionsFor(reg, event, span?.firstStartsAt ?? null)
  const claim = sentClaimOf(reg)
  const payer = await payerName(t, reg)
  const name = firstName(reg.playerName)
  const said = claim ? `${payer} says they sent ${formatMoney(claim.amountCents)} by ${PAY_METHOD_LABELS[claim.method]}. ` : ''
  const freed = new Set(reg.dayIds)
  const paidSomething = Boolean(claim) || ['paid', 'paid_external', 'partially_refunded'].includes(reg.paymentStatus)
  const groupCount = options.length
  const out: MoveTarget[] = []
  for (const o of options) {
    const seatsLeft = o.seatsLeft
    const fits = player ? eligibilityFor({ ...limitsFor(event, o), drawMade: false }, player, { ageOnDate: ageDate, seatsLeft: Math.max(1, seatsLeft), open: true, alreadyRegistered: false }) : null
    const drawMade = Boolean((o.division && o.division.drawStatus !== 'none') || (from?.division && from.division.drawStatus !== 'none'))
    const reason: MoveTarget['reason'] = o.id === reg.optionId ? 'same_option' : started ? 'started' : drawMade ? 'draw_made' : !canRefund ? 'organizer_only'
      : fits && !fits.eligible ? 'ineligible' : null
    const full = reason === null && seatsLeft <= 0
    let fullText = ''
    if (full) {
      const size = await admitSize(t, event, o.id, freed, groupCount > 1)
      const daily = size.event !== null && groupCount > 1
      const waiting = (await t.query<{ name: string }>(`SELECT player_name AS name FROM event_registrations WHERE option_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id`, [o.id])).map((r) => r.name)
      fullText = `${moveFullText({ group: o.label, capacity: size.limit, taken: size.taken, name, count: daily ? size.event! : size.size, kids: event.audience === 'juniors', daily, waiting })} `
    }
    const price = o.currentPriceCents
    const owe = price > 0 ? `Then ${payer} pays ${formatMoney(price)} for ${o.label}.` : `${o.label} is free.`
    const nothingBack = paidSomething ? ` ${ADMIT_COPY.noMoneyBack}` : ` ${ADMIT_COPY.nothingPaidFor.replace('{group}', from?.label ?? '')}`
    const freedLine = reason === null ? await freedSpotText(t, event, reg, o.dayIds) : null
    const confirm = `${fullText}${said}${name}’s ${from?.label ?? ''} spot is cancelled.${refundOptions ? '' : nothingBack} ${owe}${freedLine ? ` ${freedLine}` : ''}`
    out.push({ optionId: o.id, label: o.label, dayIds: o.dayIds, priceCents: price, seatsLeft: shown.get(o.id) ?? seatsLeft, seatsText: optionSeatsText(shown.get(o.id) ?? seatsLeft, o.waitlistCount), allowed: reason === null, reason, message: reason ? MOVE_MESSAGES[reason].replace('{name}', event.creatorName || 'the organizer') : null,
      refundChoice: Boolean(refundOptions), refundOptions, confirm, full })
  }
  return out
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

async function payerName(t: Db, reg: Pick<RegistrationRow, 'bookedByUserId' | 'playerName'>): Promise<string> {
  return (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [reg.bookedByUserId]))?.name ?? reg.playerName
}

interface SwitchDone { registrationId: string; refundedCents: number; summary: string }

async function priorSwitch(t: Db, id: string, toOptionId: string): Promise<SwitchDone | null> {
  const row = await maybeOne<{ after: SwitchDone & { optionId: string } }>(t,
    `SELECT after FROM event_registration_changes WHERE registration_id = $1 AND kind = 'move' AND after ? 'registrationId' ORDER BY at DESC, id DESC LIMIT 1`, [id])
  if (!row || row.after.optionId !== toOptionId) return null
  return { registrationId: row.after.registrationId, refundedCents: row.after.refundedCents, summary: row.after.summary }
}

export async function movedTo(db: Db, id: string): Promise<{ registrationId: string; optionLabel: string } | null> {
  return maybeOne(db,
    `SELECT n.id AS "registrationId", o.label AS "optionLabel" FROM event_registration_changes c
     JOIN event_registrations n ON n.id = c.after->>'registrationId' JOIN event_options o ON o.id = n.option_id
     WHERE c.registration_id = $1 AND c.kind = 'move' ORDER BY c.at DESC, c.id DESC LIMIT 1`, [id])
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
     SELECT $2, event_id, $3, provider_id, player_id, player_name, booked_by_user_id, 'confirmed', $7::text, $4, $5,
       photo_consent, waiver_id, waiver_signature_name, waiver_agreed_by_user_id, waiver_agreed_at, waiver_ip, false,
       CASE WHEN (SELECT format FROM event_options WHERE id = $3) = 'doubles' THEN $6 END
     FROM event_registrations WHERE id = $1`,
    [id, nextId, toOptionId, price, price > 0 ? 'due' : 'none', newPartnerCode(), price > 0 && reg.payMethod && reg.payMethod !== 'card' && event.methods.includes(reg.payMethod) ? reg.payMethod : null])
  const payer = await payerName(t, reg)
  const summary = [
    ADMIT_COPY.moved.replace('{name}', firstName(reg.playerName)).replace('{group}', target.label),
    closed.refundedCents ? `${formatMoney(closed.refundedCents)} refunded to their card.` : '',
    closed.directBackCents ? `Send ${payer} ${formatMoney(closed.directBackCents)} back.` : '',
    (price > 0 ? ADMIT_COPY.movedToldPay.replace('{amount}', formatMoney(price)) : ADMIT_COPY.movedTold).replace('{payer}', payer),
  ].filter(Boolean).join(' ')
  await t.query(`INSERT INTO event_registration_changes (id, registration_id, by_user_id, kind, before, after) VALUES ($1, $2, $3, 'move', $4, $5)`,
    [newId('erc'), id, byUserId, JSON.stringify({ optionId: reg.optionId, priceCents: reg.priceCents }), JSON.stringify({ optionId: toOptionId, priceCents: price, registrationId: nextId, refundedCents: closed.refundedCents, summary })])
  const money = `${closed.refundedCents ? ` ${formatMoney(closed.refundedCents)} is on its way back to you.` : ''}${closed.askBack}${price > 0 ? ` ${movedPayText(price, target.label, price > 0 && reg.payMethod && reg.payMethod !== 'card' && event.methods.includes(reg.payMethod) ? reg.payMethod : null)}` : ''}`
  await notifyBooker(t, { id: nextId, bookedByUserId: reg.bookedByUserId }, 'event.moved', ADMIT_COPY.movedNotice.replace('{coach}', firstName(event.creatorName)).replace('{kid}', firstName(reg.playerName)).replace('{from}', from).replace('{to}', target.label), `${event.title}.${money}`, `event.moved:${id}`)
  const waitingBefore = new Set((await t.query<{ id: string }>(`SELECT id FROM event_registrations WHERE option_id = $1 AND status = 'waitlisted'`, [reg.optionId])).map((r) => r.id))
  await promoteEventWaitlist(t, event)
  const got = waitingBefore.size ? await t.query<{ name: string }>(`SELECT player_name AS name FROM event_registrations WHERE id = ANY($1) AND status IN ('confirmed','offered') ORDER BY updated_at`, [[...waitingBefore]]) : []
  const fullSummary = got.length ? `${summary} ${got.map((g) => ADMIT_COPY.movedFreed.replace('{name}', g.name).replace('{group}', from)).join(' ')}` : summary
  return { registrationId: nextId, refundedCents: closed.refundedCents, summary: fullSummary, effects }
}


export interface OrderEntry { playerId: string; optionId: string }

export async function registerOrder(t: Db, actor: Actor, input: Omit<RegisterInput, 'optionId' | 'playerId' | 'partner'> & { entries: OrderEntry[]; requestId: string }, ip: string | null): Promise<{ orderId: string; registrationIds: string[]; paymentIds: string[] }> {
  const event = await requireEventRow(t, input.eventId, { forUpdate: true })
  refuseUnfinishedPricing(event)
  const existing = await findOrder(t, actor.userId, input.requestId)
  if (existing) {
    const regs = await t.query<{ id: string }>(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id`, [existing.id])
    const pending = await t.query<{ id: string }>(`SELECT id FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at, id`, [existing.id])
    return { orderId: existing.id, registrationIds: regs.map((r) => r.id), paymentIds: pending.map((p) => p.id) }
  }
  const options = await listOptions(t, event)
  const prices = input.entries.map((e) => options.find((o) => o.id === e.optionId)?.currentPriceCents ?? 0)
  const card = input.method === 'card' && prices.some((p) => p > 0)
  const shares = card ? feeShares(prices) : prices.map(() => 0)
  const orderId = await createOrder(t, { payerUserId: actor.userId, providerId: event.creatorProviderId, kind: 'event', requestId: input.requestId, payMethod: input.method ?? null })
  const registrationIds: string[] = []
  const paymentIds: string[] = []
  for (const [i, entry] of input.entries.entries()) {
    const player = await requireManagedPlayer(t, actor, entry.playerId)
    const name = player.displayName.trim().split(/\s+/)[0] || player.displayName
    let placed
    try {
      placed = await register(t, actor, { ...input, optionId: entry.optionId, playerId: entry.playerId, partner: null }, ip, { order: { id: orderId, feeShareCents: shares[i], position: i } })
    } catch (error) {
      if (error instanceof AppError) throw new AppError(error.code, error.message.startsWith(`${name} `) ? error.message : ORDER_COPY.notEligible.replace('{name}', name).replace('{reason}', error.message), { ...(error.details as object), playerId: player.id })
      throw error
    }
    if (placed.status === 'existing') throw fail.conflict(ORDER_COPY.alreadyBooked.replace('{name}', name), { reason: 'already_booked', playerId: player.id })
    if (placed.status === 'waitlisted') {
      const left = (await listOptions(t, event)).find((o) => o.id === entry.optionId)?.seatsLeft ?? 0
      const text = left <= 0 ? ORDER_COPY.noneLeft : left === 1 ? ORDER_COPY.notEnoughSpotsOne : ORDER_COPY.notEnoughSpots.replace('{n}', String(left))
      throw fail.conflict(text, { reason: 'not_enough_spots', spotsLeft: i + left })
    }
    registrationIds.push(placed.registrationId)
    if (placed.paymentId) paymentIds.push(placed.paymentId)
  }
  const regs = await Promise.all(registrationIds.map((id) => requireRegistration(t, id)))
  if (regs.every((r) => r.status === 'confirmed')) await tellSignedUp(t, event, regs)
  return { orderId, registrationIds, paymentIds }
}

async function tellSignedUp(t: Db, event: EventRow, regs: RegistrationRow[]): Promise<void> {
  const names = playersText(regs.map((r) => r.playerName))
  const labels = [...new Set(await Promise.all(regs.map((r) => optionLabel(t, r.optionId))))].join(', ')
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [regs[0].bookedByUserId]))?.name ?? ''
  const orderId = (await maybeOne<{ orderId: string }>(t, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [regs[0].id]))?.orderId
  for (const r of regs) await addEventStudent(t, event, r.playerId)
  await notifyBooker(t, regs[0], 'event.registered', ORDER_COPY.signedUpTitle.replace('{title}', event.title),
    ORDER_COPY.signedUpBody.replace('{players}', names).replace('{option}', labels), `order.signed_up:${orderId}`)
  await notifyHosts(t, event, 'event.signup', ORDER_COPY.coachSignedUpTitle.replace('{players}', names).replace('{title}', event.title),
    `${ORDER_COPY.coachSignedUpBody.replace('{payer}', payer)}${regs.some((r) => !r.photoConsent) ? ' No photos.' : ''}`, { dedupe: `order.signed_up:${orderId}` })
}

export async function onRegistrationOrderPaid(t: Db, all: { id: string; registrationId: string | null; amountCents: number; processingFeeCents: number }[]): Promise<Effects> {
  const effects = noEffects()
  const found = await Promise.all(all.map((p) => (p.registrationId ? getRegistration(t, p.registrationId, { forUpdate: true }) : null)))
  const holding = (r: RegistrationRow | null) => r && (r.status === 'held' || r.status === 'offered')
  if (found.every((r) => r && !holding(r))) {
    for (const p of all) addEffects(effects, await onRegistrationPaid(t, p))
    return effects
  }
  const dropped = found.filter((r) => r && !holding(r) && r.status !== 'expired' && r.status !== 'confirmed') as RegistrationRow[]
  for (const r of dropped) {
    const p = all.find((x) => x.registrationId === r.id)!
    if (p.amountCents > 0) {
      await requestRefund(t, p.id, p.amountCents, { withFee: true })
      effects.refunds.push(p.id)
      const name = firstName(r.playerName)
      await notifyBooker(t, r, 'event.refunded', ORDER_COPY.droppedTitle.replace('{name}', name),
        ORDER_COPY.droppedBody.replace('{name}', name).replace('{amount}', formatMoney(p.amountCents + p.processingFeeCents)), `order.dropped:${p.id}`)
    }
  }
  const payments = all.filter((p) => !dropped.some((r) => r.id === p.registrationId))
  const regs = found.filter((r) => !dropped.includes(r!))
  if (!regs.length) return effects
  if (regs.every(holding)) {
    for (const p of payments) await t.query(`UPDATE event_registrations SET fee_share_cents = $2 WHERE id = $1`, [p.registrationId, p.processingFeeCents])
    for (const p of payments) addEffects(effects, await onRegistrationPaid(t, p, true))
    const event = (await getEventRow(t, regs[0]!.eventId))!
    await tellSignedUp(t, event, await Promise.all(regs.map((r) => requireRegistration(t, r!.id))))
    return effects
  }
  for (const p of payments) {
    if (p.amountCents > 0) {
      await requestRefund(t, p.id, p.amountCents, { withFee: true })
      effects.refunds.push(p.id)
    }
  }
  const live = regs.filter(holding) as RegistrationRow[]
  await t.query(`UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = ANY($1)`, [live.map((r) => r.id)])
  for (const r of live) await onEntryClosing(t, r.id)
  const first = regs.find(Boolean)!
  const event = (await getEventRow(t, first.eventId))!
  await notifyBooker(t, first, 'event.refunded', ORDER_COPY.refundedTitle.replace('{title}', event.title), ORDER_COPY.refundedBody, `order.refunded:${payments[0].id}`)
  await promoteEventWaitlist(t, event)
  return effects
}
