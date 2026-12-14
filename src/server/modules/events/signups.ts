import { claimStateFor, type ClaimState } from '../payments/claim-checks'
import { orderStatusFor, type OrderStatus } from '../payments/order-status'
import { heldFor, type HeldNotice } from '../payments/holds'
import { orderSummary, playersText, type OrderSummary } from '../payments/orders'
import { MARK_PAID_COPY, EVENT_COPY, ADMIT_COPY, admitConfirmText, PAY_COPY, PAY_METHOD_LABELS, formatMoney, markPaidConfirm, MONEY_FATE_COPY, moneyFateText, notPaidAmount, paymentLabel, PAYMENT_REMINDER_COPY, TO_PAY_COPY   } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import { cardQuote, type CardQuote } from '@/lib/fees'
import { addDays, formatDateTime, formatTime, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { ageOn, effectiveBirthDate, playerRatings, COACH_PHOTO_SQL, type Rating } from '../users/players'
import type { Tier } from '@/lib/format'
import { eventSpan, REG_OWED_SQL, requireEventRow, type EventRow } from './events'
import { registrationPath, verifyRegistrationToken } from './links'
import { partnerLinkFor } from './pairing'
import { paidFixes, type OutsideMethod, type PaidFix, markPaidWaysFor } from '../payments/paid-fix'
import { admitSize, cancelTermsFor, freedSpotText, FEE_LEFT_SQL, getRegistration, movedTo, refundOptionsFor, registrationOwed, type CancelTerms, type RefundOptions } from './registrations'
import { refundsFor, refundSumsSql, refundViews, type RefundDue, type RefundSent, type RefundSums } from '../payments/refunds-due'
import { claimColumns, sentClaimOf, unclaimed, type ClaimColumns, type HowToPay, type SentClaim } from '../payments/direct'
import { registrationHowToPay } from './sent'
import { remindedText, remindedTodayError, whoText } from '../bookings/owed'
import { startsDayWord } from '../notifications/reminders'
import { postRegistrationReminderLine } from '../messaging/payment-remind'
import { REGISTRATION_STATUS_LABELS, eventDateRange } from '@/lib/events-format'
import { listDays, publicHosts, REGISTRATION_COLUMNS, REGISTRATION_FROM, toEventView, type EventDayView, type EventView, type RegistrationView } from './views'
import { regDaysSql } from './coverage'

const MANUAL_GAP_MS = 24 * 3_600_000

interface RegistrationActions {
  markPaid: boolean; waive: boolean; remind: boolean; remove: boolean; move: boolean; withdraw: boolean; attendance: boolean; message: boolean
  pair: boolean; unpair: boolean; refundSent: boolean; admit: boolean
}

export interface RegistrationRowView {
  registrationId: string; playerId: string | null; playerName: string; junior: boolean; age: number | null; ageText: string | null
  ratings: Rating[]; tier: Tier | null; noPhotos: boolean; bookerName: string
  optionId: string; optionLabel: string; status: RegistrationView['status']; statusLabel: string; markPaidLabel: string; whoText: string; paymentText: string | null; freedText: string | null; paidFix: PaidFix | null; markPaidMethods: OutsideMethod[]; markPaidMethod: OutsideMethod | null; closed: boolean; payMethod: string | null; paymentStatus: string; refundOptions: RefundOptions | null
  refundDirect: RefundDue | null; refundSent: RefundSent | null
  priceCents: number; owedCents: number; markPaidConfirm: string | null; lastRemindedAt: Date | null; remindedText: string | null; admitLabel: string | null; admitConfirm: string | null; canRemind: boolean; sentClaim: SentClaim | null; photoConsent: boolean
  waiver: { version: number; agreedAt: Date; agreedByName: string } | null
  attendance: Record<string, 'present' | 'absent'>
  waitlistedAt: Date | null; createdAt: Date
  actions: RegistrationActions
  partnerRegistrationId: string | null; partnerName: string | null; lookingForPartner: boolean; seed: number | null
  photoUrl: string | null; partnerPhotoUrl: string | null
}

interface RawRow extends ClaimColumns, RefundSums {
  registrationId: string; playerId: string | null; playerName: string; junior: boolean; birthDate: string | null; birthYear: number | null
  utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null
  photoConsent: boolean; bookerName: string; optionId: string; optionLabel: string; status: RegistrationView['status']; payMethod: string | null; paymentStatus: string
  priceCents: number; balanceDueCents: number | null; paidCents: number; paidExternalCents: number; feeLeftCents: number;  lastRemindedAt: Date | null; waiverVersion: number | null; waiverAgreedAt: Date | null
  waiverName: string | null; waitlistedAt: Date | null; createdAt: Date
  partnerRegistrationId: string | null; partnerName: string | null; lookingForPartner: boolean; seed: number | null
  photoUrl: string | null; partnerPhotoUrl: string | null
  format: 'singles' | 'doubles' | null; drawMade: boolean; cardBackCents: number; cardFeeBackCents: number; movedToLabel: string | null
}

const owedSql = REG_OWED_SQL

const CLOSED_STATUSES: readonly string[] = ['cancelled', 'withdrawn', 'expired', 'declined']

export interface RosterSpots { taken: number; invited: number; waitlist: number; capacity: number | null }

export async function rosterSpots(db: Db, eventId: string, optionId?: string): Promise<RosterSpots> {
  const event = await requireEventRow(db, eventId)
  const [counts] = await db.query<{ taken: number; invited: number; waitlist: number }>(
    `SELECT count(*) FILTER (WHERE r.status IN ('held','confirmed','offered'))::int AS taken,
       count(*) FILTER (WHERE r.status = 'invited')::int AS invited,
       count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlist
     FROM event_registrations r WHERE r.event_id = $1 AND ($2::text IS NULL OR r.option_id = $2) AND r.status <> 'expired'`,
    [eventId, optionId ?? null])
  let capacity: number | null = event.capacity
  if (optionId) {
    const [o] = await db.query<{ capacity: number | null }>(`SELECT capacity FROM event_options WHERE id = $1`, [optionId])
    capacity = o?.capacity ?? event.capacity
  }
  return { taken: counts?.taken ?? 0, invited: counts?.invited ?? 0, waitlist: counts?.waitlist ?? 0, capacity }
}

export async function listRegistrations(db: Db, event: EventRow, opts: { optionId?: string; canManageMoney: boolean; canMove: boolean; canWithdraw: boolean; canAttendance: boolean; canRunDraw?: boolean }): Promise<RegistrationRowView[]> {
  const span = await eventSpan(db, event.id)
  const rows = await db.query<RawRow>(
    `SELECT r.id AS "registrationId", r.player_id AS "playerId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior, p.birth_date AS "birthDate", p.birth_year AS "birthYear",
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,
       r.photo_consent AS "photoConsent", u.display_name AS "bookerName", r.option_id AS "optionId", o.label AS "optionLabel", r.status,
       r.pay_method AS "payMethod", r.payment_status AS "paymentStatus", r.price_cents AS "priceCents", r.balance_due_cents AS "balanceDueCents", ${claimColumns('r')},
       r.paid_external_cents AS "paidExternalCents", ${FEE_LEFT_SQL} AS "feeLeftCents", ${refundSumsSql('registration_id', 'r.id')},
       (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p
          WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS "paidCents",
       (SELECT max(pr.sent_at) FROM payment_reminders pr WHERE pr.registration_id = r.id AND NOT pr.skipped) AS "lastRemindedAt",
       w.version AS "waiverVersion", r.waiver_agreed_at AS "waiverAgreedAt", r.waiver_signature_name AS "waiverName",
       r.waitlisted_at AS "waitlistedAt", r.created_at AS "createdAt",
       r.partner_registration_id AS "partnerRegistrationId", pr.player_name AS "partnerName", r.looking_for_partner AS "lookingForPartner", r.seed,
       CASE WHEN r.photo_consent THEN ${COACH_PHOTO_SQL('$3', 'p')} END AS "photoUrl",
       CASE WHEN pr.photo_consent THEN ${COACH_PHOTO_SQL('$3', 'pp')} END AS "partnerPhotoUrl",
       o.format, EXISTS (SELECT 1 FROM event_draws dr WHERE dr.option_id = r.option_id) AS "drawMade",
       (SELECT COALESCE(sum(p.refund_requested_cents + p.fee_refund_requested_cents), 0) FROM payments p WHERE p.registration_id = r.id)::int AS "cardBackCents",
       (SELECT COALESCE(sum(p.fee_refund_requested_cents), 0) FROM payments p WHERE p.registration_id = r.id)::int AS "cardFeeBackCents",
       (SELECT mo.label FROM event_registration_changes c JOIN event_registrations n ON n.id = c.after->>'registrationId' JOIN event_options mo ON mo.id = n.option_id
          WHERE c.registration_id = r.id AND c.kind = 'move' ORDER BY c.at DESC, c.id DESC LIMIT 1) AS "movedToLabel"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
     LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id
     LEFT JOIN players pp ON pp.id = pr.player_id
     JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN event_waivers w ON w.id = r.waiver_id
     WHERE r.event_id = $1 AND ($2::text IS NULL OR r.option_id = $2) AND r.status NOT IN ('expired')
     ORDER BY CASE r.status WHEN 'confirmed' THEN 0 WHEN 'held' THEN 1 WHEN 'offered' THEN 1 WHEN 'waitlisted' THEN 2 ELSE 3 END,
       r.waitlisted_at NULLS FIRST, r.created_at, r.id`, [event.id, opts.optionId ?? null, event.creatorProviderId])
  const marks = await db.query<{ registrationId: string; dayId: string; status: 'present' | 'absent' }>(
    `SELECT a.registration_id AS "registrationId", a.event_day_id AS "dayId", a.status FROM event_attendance a
     JOIN event_registrations r ON r.id = a.registration_id WHERE r.event_id = $1`, [event.id])
  const ageDate = event.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
  const open = ['held', 'confirmed', 'offered', 'waitlisted']
  const admittable = (r: { status: string; drawMade: boolean }) => opts.canManageMoney && event.status === 'published' && r.status === 'waitlisted' && !r.drawMade
  const sizes = new Map<string, Awaited<ReturnType<typeof admitSize>>>()
  const groupCount = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM event_options WHERE event_id = $1`, [event.id]))[0].n
  for (const r of rows) if (admittable(r) && !sizes.has(r.optionId)) sizes.set(r.optionId, await admitSize(db, event, r.optionId, new Set(), groupCount > 1))
  const admitTexts = (r: { status: string; drawMade: boolean; optionId: string; optionLabel: string; playerName: string; bookerName: string; priceCents: number; payMethod: string | null }) => {
    if (!admittable(r)) return { admitLabel: null, admitConfirm: null }
    const name = r.playerName.trim().split(/\s+/)[0] || r.playerName
    const size = sizes.get(r.optionId)!
    const daily = size.event !== null && groupCount > 1
    return {
      admitLabel: ADMIT_COPY.button.replace('{name}', name),
      admitConfirm: admitConfirmText({ group: r.optionLabel, capacity: size.limit, taken: size.taken, name, count: daily ? size.event! : size.size, kids: event.audience === 'juniors', daily,
        payer: r.bookerName, amountCents: r.priceCents, method: r.payMethod, methods: event.methods }),
    }
  }
  const fixes = opts.canManageMoney ? await paidFixes(db, { registrationIds: rows.map((r) => r.registrationId) }) : new Map<string, PaidFix>()
  const freedTexts = new Map<string, string | null>()
  if (opts.canManageMoney) {
    const waitingIn = new Set(rows.filter((r) => r.status === 'waitlisted').map((r) => r.optionId))
    for (const r of rows) {
      if (!waitingIn.has(r.optionId) || !['held', 'confirmed', 'offered'].includes(r.status)) continue
      const full = await getRegistration(db, r.registrationId)
      if (full) freedTexts.set(r.registrationId, await freedSpotText(db, event, full))
    }
  }
  const holds = new Map((await db.query<{ id: string; until: Date }>(`SELECT id, hold_expires_at AS until FROM event_registrations WHERE id = ANY($1) AND status = 'held' AND hold_expires_at > $2::timestamptz`,
    [rows.filter((r) => r.status === 'held').map((r) => r.registrationId), businessNow()])).map((h) => [h.id, h.until]))
  return rows.map((r) => {
    const owed = r.status === 'confirmed' && (r.paymentStatus === 'due' || r.paymentStatus === 'failed')
    const remindable = owed && opts.canManageMoney && (!r.lastRemindedAt || Date.now() - new Date(r.lastRemindedAt).getTime() >= MANUAL_GAP_MS)
    const sentClaim = owed ? sentClaimOf(r) : null
    const removable = opts.canManageMoney && (open.includes(r.status) || r.status === 'withdrawn')
    const attendance: Record<string, 'present' | 'absent'> = {}
    for (const m of marks) if (m.registrationId === r.registrationId) attendance[m.dayId] = m.status
    const born = effectiveBirthDate(r)
    return {
      registrationId: r.registrationId, playerId: r.playerId, playerName: r.playerName, junior: r.junior,
      age: born && ageDate ? ageOn(born, ageDate) : null,
      ageText: born && ageDate ? (event.kind === 'match' ? EVENT_COPY.ageOnDec31.replace('{age}', String(ageOn(born, ageDate))) : String(ageOn(born, ageDate))) : null, ratings: playerRatings(r), tier: r.tier, noPhotos: !r.photoConsent,
      bookerName: r.bookerName, optionId: r.optionId, optionLabel: r.optionLabel, status: r.status, markPaidLabel: sentClaim ? MARK_PAID_COPY.gotIt : MARK_PAID_COPY.button, statusLabel: holds.has(r.registrationId) ? TO_PAY_COPY.heldUntil.replace('{time}', formatTime(holds.get(r.registrationId)!, event.timezone).replace(/\u202f/g, ' ')) : REGISTRATION_STATUS_LABELS[r.status] ?? r.status, whoText: whoText(r.playerName, r.junior ? r.bookerName : null),
      paymentText: signupPaymentText(r, owed, owed ? unclaimed(r.balanceDueCents ?? r.priceCents, sentClaim) : 0),
      freedText: removable ? freedTexts.get(r.registrationId) ?? null : null,
      paidFix: fixes.get(r.registrationId) ?? null, markPaidMethods: markPaidWaysFor(event.methods, r.paymentStatus === 'failed'), markPaidMethod: markPaidWaysFor(event.methods, r.paymentStatus === 'failed').find((m) => m === (r.sentMethod ?? r.payMethod)) ?? null, closed: CLOSED_STATUSES.includes(r.status), payMethod: r.payMethod,
      refundOptions: removable ? refundOptionsFor({ ...r, payMethod: r.payMethod as RegistrationView['payMethod'] }, event, span?.firstStartsAt ?? null) : null,
      paymentStatus: r.paymentStatus, priceCents: r.priceCents, owedCents: owed ? unclaimed(r.balanceDueCents ?? r.priceCents, sentClaim) : 0,
      markPaidConfirm: opts.canManageMoney && owed ? markPaidConfirm(r.playerName, unclaimed(r.balanceDueCents ?? r.priceCents, sentClaim) || (r.balanceDueCents ?? r.priceCents), event.title) : null,
      ...refundViews(r, { playerName: r.bookerName, payeeName: event.creatorName, timeZone: event.timezone }),
      lastRemindedAt: r.lastRemindedAt, remindedText: owed ? remindedText(r.lastRemindedAt, event.timezone) : null, ...admitTexts(r), canRemind: remindable, sentClaim, photoConsent: r.photoConsent,
      waiver: r.waiverVersion !== null ? { version: r.waiverVersion, agreedAt: r.waiverAgreedAt!, agreedByName: r.waiverName ?? '' } : null,
      attendance, waitlistedAt: r.waitlistedAt, createdAt: r.createdAt,
      actions: {
        markPaid: opts.canManageMoney && owed, waive: opts.canManageMoney && owed, remind: remindable,
        remove: removable,
        move: opts.canMove && opts.canManageMoney && r.status === 'confirmed', withdraw: opts.canWithdraw && !opts.canManageMoney && open.includes(r.status),
        attendance: opts.canAttendance && r.status === 'confirmed', message: r.playerId !== null,
        pair: Boolean(opts.canRunDraw) && r.format === 'doubles' && !r.drawMade && !r.partnerRegistrationId && ['held', 'confirmed'].includes(r.status),
        unpair: Boolean(opts.canRunDraw) && !r.drawMade && Boolean(r.partnerRegistrationId),
        refundSent: opts.canManageMoney && r.refundOpenCents > 0,
        admit: admittable(r),
      },
      partnerRegistrationId: r.partnerRegistrationId, partnerName: r.partnerName, lookingForPartner: r.lookingForPartner, seed: r.seed, photoUrl: r.photoUrl, partnerPhotoUrl: r.partnerPhotoUrl,
    }
  })
}

function signupPaymentText(r: RawRow, owed: boolean, owedCents: number): string | null {
  if (CLOSED_STATUSES.includes(r.status)) return moneyFateText({ movedTo: r.status === 'cancelled' ? r.movedToLabel : null, cardBackCents: r.cardBackCents, cardFeeBackCents: r.cardFeeBackCents, sentBackCents: r.refundSentCents, openBackCents: r.refundOpenCents, openBackMethod: r.refundOpenMethod })
  if (r.status !== 'confirmed') return null
  if (owed) return r.sentAt ? null : owedCents > 0 ? notPaidAmount(owedCents) : MONEY_FATE_COPY.notPaidYet
  return paymentLabel(r.paymentStatus, r.payMethod) || null
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const STATUS_LABELS = REGISTRATION_STATUS_LABELS

export async function registrationsCsv(db: Db, event: EventRow): Promise<{ filename: string; csv: string }> {
  const rows = await listRegistrations(db, event, { canManageMoney: false, canMove: false, canWithdraw: false, canAttendance: false })
  const days = await listDays(db, event.id)
  const header = ['Name', 'Age', 'Rating or level', 'Option', 'Status', 'Paid?', 'Price', 'No photos', 'Waiver version', 'Waiver agreed', ...days.map((d) => d.date)]
  const lines = [header.map(cell).join(',')]
  for (const r of rows) {
    const level = r.ratings.length ? r.ratings.map((x) => `${x.system.toUpperCase()} ${x.value}`).join(' / ') : r.tier ?? ''
    lines.push([
      cell(r.playerName), String(r.age ?? ''), cell(level), cell(r.optionLabel), cell(STATUS_LABELS[r.status] ?? r.status), cell(paymentLabel(r.paymentStatus, r.payMethod)),
      (r.priceCents / 100).toFixed(2), r.noPhotos ? 'Yes' : '', String(r.waiver?.version ?? ''), r.waiver ? zonedParts(new Date(r.waiver.agreedAt), event.timezone).date : '',
      ...days.map((d) => r.attendance[d.id] === 'present' ? 'Present' : r.attendance[d.id] === 'absent' ? 'Absent' : ''),
    ].join(','))
  }
  const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'
  return { filename: `${slug}-signups.csv`, csv: `${lines.join('\r\n')}\r\n` }
}

export interface AttendanceRow { registrationId: string; playerName: string; junior: boolean; noPhotos: boolean; photoUrl: string | null; status: 'present' | 'absent' | null }

export async function attendanceFor(db: Db, event: EventRow, dayId: string): Promise<{ day: EventDayView; rows: AttendanceRow[]; timezone: string }> {
  const day = (await listDays(db, event.id)).find((d) => d.id === dayId)
  if (!day) throw fail.notFound('Day')
  const rows = await db.query<AttendanceRow>(
    `SELECT r.id AS "registrationId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior, NOT r.photo_consent AS "noPhotos",
       CASE WHEN r.photo_consent THEN ${COACH_PHOTO_SQL('$3', 'p')} END AS "photoUrl", a.status
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
     LEFT JOIN event_attendance a ON a.registration_id = r.id AND a.event_day_id = $2
     WHERE r.event_id = $1 AND $2 = ANY(${regDaysSql('r', 'o')}) AND r.status = 'confirmed' ORDER BY r.player_name, r.id`, [event.id, dayId, event.creatorProviderId])
  return { day, rows, timezone: event.timezone }
}

export async function markAttendance(db: Db, event: EventRow, registrationId: string, dayId: string, status: 'present' | 'absent' | null, byUserId: string): Promise<AttendanceRow> {
  const reg = await getRegistration(db, registrationId)
  if (!reg || reg.eventId !== event.id) throw fail.notFound('Sign-up')
  if (!reg.dayIds.includes(dayId)) throw fail.badRequest('That sign-up doesn’t cover this day.', { reason: 'not_allowed' })
  if (reg.status !== 'confirmed') throw fail.conflict('Only signed-up players can be marked.', { reason: 'not_allowed' })
  if (status === null) await db.query(`DELETE FROM event_attendance WHERE registration_id = $1 AND event_day_id = $2`, [registrationId, dayId])
  else await db.query(
    `INSERT INTO event_attendance (registration_id, event_day_id, status, marked_by_user_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (registration_id, event_day_id) DO UPDATE SET status = $3, marked_by_user_id = $4, marked_at = now()`, [registrationId, dayId, status, byUserId])
  return (await attendanceFor(db, event, dayId)).rows.find((r) => r.registrationId === registrationId)!
}

export type RegistrationAccess = 'owner' | 'host'

export async function registrationAccess(db: Db, actor: Actor, id: string, token?: string | null): Promise<RegistrationAccess> {
  const reg = await getRegistration(db, id)
  if (!reg) throw fail.notFound('Sign-up')
  if (reg.bookedByUserId === actor.userId) return 'owner'
  const managed = reg.playerId && await maybeOne(db, `SELECT 1 FROM players WHERE id = $1 AND (user_id = $2 OR guardian_user_id = $2)`, [reg.playerId, actor.userId])
  if (managed) return 'owner'
  const host = await maybeOne(db, `SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'`, [reg.eventId, actor.userId])
  if (host) return 'host'
  if (verifyRegistrationToken(id, token)) throw fail.forbidden('This sign-up belongs to another account. Sign in with the account it was made with.', { reason: 'booking_other_account' })
  throw fail.notFound('Sign-up')
}

export interface RegistrationDetail {
  hold: HeldNotice | null
  orderStatus: OrderStatus | null
  registration: RegistrationView; event: EventView; hosts: { name: string; slug: string | null }[]; days: EventDayView[]; photoConsent: boolean
  access: RegistrationAccess; pendingPayment: boolean; refundedCents: number; balanceDueCents: number; canPayBalance: boolean; refundDirect: RefundDue | null; refundSent: RefundSent | null; paidCents: number
  payByCard: CardQuote | null
  howToPay: HowToPay | null
  order: OrderSummary | null
  cancelTerms: CancelTerms | null; movedTo: { registrationId: string; optionLabel: string } | null; headline: { title: string; tone: 'success' | 'warning' | 'muted' | 'danger'; body?: string | null }; groupLine: string; calendarUrl: string | null; notice: string | null; claimState: ClaimState | null
  partnerLink: string | null; partnerName: string | null; lookingForPartner: boolean
  playerPhotoUrl: string | null; partnerPhotoUrl: string | null
}

function headlineFor(r: RegistrationView, organizer: string, paidCents = 0, body: string | null = null): RegistrationDetail['headline'] {
  switch (r.status) {
    case 'confirmed': return { body, title: r.paymentStatus === 'due' ? `Signed up · pay ${organizer}` : r.paymentStatus === 'paid' && paidCents > 0 ? PAY_COPY.signedUpPaid.replace('{amount}', formatMoney(paidCents)) : 'You’re signed up', tone: r.paymentStatus === 'due' || r.paymentStatus === 'failed' ? 'warning' : 'success' }
    case 'held': return { title: 'Finish paying to keep the spot', tone: 'warning' }
    case 'offered': return { title: 'A spot opened: take it', tone: 'warning' }
    case 'waitlisted': return { title: 'On the waitlist · Nothing is charged unless a spot opens', tone: 'muted' }
    case 'withdrawn': return { title: 'Withdrawn', tone: 'danger' }
    case 'expired': return { title: 'Spot released', tone: 'muted' }
    default: return { title: 'Cancelled', tone: 'muted' }
  }
}

function payWhenText(method: string | null, failed: boolean, owedCents: number, firstStartsAt: Date, event: EventRow): string {
  if (method === 'cash' && !failed) {
    const day = formatDateTime(firstStartsAt, event.timezone, { weekday: undefined, hour: undefined, minute: undefined })
    return new Date(firstStartsAt).getTime() > businessNow().getTime() ? TO_PAY_COPY.bringCashOn.replace('{amount}', formatMoney(owedCents)).replace('{when}', day) : TO_PAY_COPY.wasDue.replace('{when}', day)
  }
  const due = new Date(new Date(firstStartsAt).getTime() - event.refundFullDaysBefore * 86_400_000)
  const day = formatDateTime(due, event.timezone, { hour: undefined, minute: undefined })
  return (due.getTime() > businessNow().getTime() ? TO_PAY_COPY.payBy : TO_PAY_COPY.wasDue).replace('{when}', day)
}

async function registrationPlayerPhoto(db: Db, viewerUserId: string, creatorProviderId: string, id: string, access: RegistrationAccess): Promise<string | null> {
  // Owner sees their own player's photo; hosts see it only with photo consent; others see nothing.
  const r = await maybeOne<{ mine: boolean; consent: boolean; photo: string | null }>(db,
    `SELECT ((p.user_id = $2 OR p.guardian_user_id = $2 OR (p.id IS NULL AND r.booked_by_user_id = $2))) AS mine, r.photo_consent AS consent,
       COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo
     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1`, [id, viewerUserId])
  if (!r?.photo) return null
  if (access === 'owner' && r.mine) return r.photo
  if (access === 'host' && r.consent) {
    const gated = await maybeOne<{ photo: string | null }>(db, `SELECT ${COACH_PHOTO_SQL('$2', 'p')} AS photo
      FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1`, [id, creatorProviderId])
    return gated?.photo ?? null
  }
  return null
}

async function registrationPartnerPhoto(db: Db, viewerUserId: string, creatorProviderId: string, id: string, access: RegistrationAccess): Promise<string | null> {
  // Owner sees their own pairing's partner photo; hosts see it only with the PARTNER's consent; others nothing.
  const r = await maybeOne<{ mine: boolean; photo: string | null }>(db,
    `SELECT ((p.user_id = $2 OR p.guardian_user_id = $2)) AS mine,
       COALESCE(pp.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = pp.user_id)) AS photo
     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
     LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id LEFT JOIN players pp ON pp.id = pr.player_id
     WHERE r.id = $1`, [id, viewerUserId])
  if (!r?.photo) return null
  if (access === 'owner' && r.mine) return r.photo
  if (access === 'host') {
    const gated = await maybeOne<{ photo: string | null; consent: boolean }>(db,
      `SELECT pr.photo_consent AS consent, CASE WHEN pr.photo_consent THEN ${COACH_PHOTO_SQL('$2', 'pp')} END AS photo
       FROM event_registrations r LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id
       LEFT JOIN players pp ON pp.id = pr.player_id WHERE r.id = $1`, [id, creatorProviderId])
    return gated?.consent ? gated?.photo ?? null : null
  }
  return null
}

export async function registrationDetail(db: Db, actor: Actor, id: string, token: string | null | undefined, event: EventRow): Promise<RegistrationDetail> {
  const access = await registrationAccess(db, actor, id, token)
  const registration = (await maybeOne<RegistrationView>(db, `SELECT ${REGISTRATION_COLUMNS} ${REGISTRATION_FROM} WHERE r.id = $1`, [id]))!
  const reg = (await getRegistration(db, id))!
  const days = (await listDays(db, event.id)).filter((d) => reg.dayIds.includes(d.id))
  const span = await eventSpan(db, event.id)
  const live = days.filter((d) => d.status === 'scheduled').map((d) => d.date)
  const groupLine = [event.title, registration.optionLabel, live.length ? eventDateRange(live[0], live.at(-1)!) : null].filter(Boolean).join(' · ')
  const pending = await maybeOne(db, `SELECT 1 FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'`, [id])
  const refunded = await maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE registration_id = $1`, [id])
  const owed = registrationOwed(reg)
  const pair = await maybeOne<{ eventId: string; optionId: string; partnerInviteCode: string | null; partnerRegistrationId: string | null; status: string; partnerName: string | null; lookingForPartner: boolean }>(db,
    `SELECT r.event_id AS "eventId", r.option_id AS "optionId", r.partner_invite_code AS "partnerInviteCode", r.partner_registration_id AS "partnerRegistrationId",
       r.status, p.player_name AS "partnerName", r.looking_for_partner AS "lookingForPartner"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN event_registrations p ON p.id = r.partner_registration_id
     WHERE r.id = $1 AND o.format = 'doubles'`, [id])
  const takesCards = await maybeOne<{ ok: boolean }>(db, `SELECT charges_enabled AND stripe_account_id IS NOT NULL AS ok FROM providers WHERE id = $1`, [event.creatorProviderId])
  const refunds = access === 'owner' ? await refundsFor(db, { registrationId: id }, { playerName: reg.playerName, payeeName: event.creatorName, timeZone: event.timezone }) : { refundDirect: null, refundSent: null }
  const paid = await maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS n FROM payments WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')`, [id])
  const together = access === 'owner' && owed > 0 && !reg.sentAt ? await registrationOrderOwed(db, id) : null
  const owedNow = together?.cents ?? owed
  const canPayBalance = owed > 0 && Boolean(takesCards?.ok) && event.methods.includes('card') && access === 'owner' && !sentClaimOf(reg)
  return {
    order: await orderSummary(db, (await maybeOne<{ orderId: string | null }>(db, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [id]))?.orderId),
    registration, event: await toEventView(db, event), hosts: await publicHosts(db, event.id), days, photoConsent: reg.photoConsent, access,
    orderStatus: await orderStatusFor(db, actor, { kind: 'registration', id }, access === 'owner' ? 'pay' : 'receive'),
    hold: access === 'owner' && reg.status === 'held'
      ? await heldFor(db, 'registration_id', id, (await maybeOne<{ until: Date | null }>(db, `SELECT hold_expires_at AS until FROM event_registrations WHERE id = $1`, [id]))?.until ?? null, event.timezone,
        (await maybeOne<{ self: boolean }>(db, `SELECT p.user_id IS NOT NULL AND p.user_id = r.booked_by_user_id AS self FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.id = $1`, [id]))?.self ? null : reg.playerName.trim().split(/\s+/)[0], businessNow().getTime()) : null,
    pendingPayment: Boolean(pending), refundedCents: refunded?.n ?? 0, balanceDueCents: unclaimed(owed, sentClaimOf(reg)), canPayBalance,
    ...refunds, paidCents: paid?.n ?? 0, payByCard: canPayBalance ? cardQuote(owedNow) : null,
    howToPay: access === 'owner' ? await registrationHowToPay(db, event, together ? { ...reg, playerName: together.players } : reg, together?.cents) : null,
    cancelTerms: access === 'owner' ? cancelTermsFor(reg, event, span?.firstStartsAt ?? null) : null, movedTo: reg.status === 'cancelled' ? await movedTo(db, id) : null, headline: headlineFor(registration, event.creatorName, paid?.n ?? 0, owed > 0 && !sentClaimOf(reg) && span?.firstStartsAt ? payWhenText(reg.payMethod, reg.paymentStatus === 'failed', owed, span.firstStartsAt, event) : null), groupLine,
    claimState: access === 'owner' ? await claimStateFor(db, { registrationId: id }) : null,
    calendarUrl: CLOSED_STATUSES.includes(reg.status) || !days.some((d) => d.status === 'scheduled' && new Date(d.endsAt).getTime() > businessNow().getTime()) ? null : `/api/registrations/${id}/calendar`, notice: null,
    partnerLink: access === 'owner' && pair ? partnerLinkFor(pair) : null, partnerName: pair?.partnerName ?? null, lookingForPartner: pair?.lookingForPartner ?? false,
    playerPhotoUrl: await registrationPlayerPhoto(db, actor.userId, event.creatorProviderId, id, access),
    partnerPhotoUrl: await registrationPartnerPhoto(db, actor.userId, event.creatorProviderId, id, access),
  }
}

export async function myRegistrations(db: Db, actor: Actor, scope: 'upcoming' | 'past') {
  const rows = await db.query<RegistrationView & { lastEndsAt: Date }>(
    `SELECT ${REGISTRATION_COLUMNS}, (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = r.event_id) AS "lastEndsAt"
     ${REGISTRATION_FROM} LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status <> 'expired'
     ORDER BY r.created_at DESC, r.id DESC LIMIT 100`, [actor.userId])
  const now = businessNow().getTime()
  return rows.filter((r) => {
    const upcoming = new Date(r.lastEndsAt).getTime() > now && ['held', 'confirmed', 'waitlisted', 'offered'].includes(r.status)
    return scope === 'upcoming' ? upcoming : !upcoming
  })
}

export interface OwedRegistration { markPaidLabel: string; registrationId: string; eventId: string; playerName: string; whoText: string; markPaidConfirm: string; payMethod: PayMethod | null; methodText: string | null; markPaidMethods: OutsideMethod[]; markPaidMethod: OutsideMethod | null; eventTitle: string; firstDay: string; amountCents: number; lastRemindedAt: Date | null; remindedText: string | null; remindersSent: number; canRemind: boolean; sentClaim: SentClaim | null; actions: { markPaid: boolean } }

export async function listOwedRegistrations(db: Db, providerId: string): Promise<OwedRegistration[]> {
  const rows = await db.query<Omit<OwedRegistration, 'canRemind' | 'sentClaim' | 'actions' | 'remindedText' | 'whoText' | 'markPaidConfirm' | 'methodText' | 'markPaidMethods' | 'markPaidMethod'> & ClaimColumns & { paymentStatus: string; timezone: string; payerName: string | null; methods: string[] }>(
    `SELECT r.id AS "registrationId", r.event_id AS "eventId", r.player_name AS "playerName", e.title AS "eventTitle", e.timezone, e.pay_methods AS methods, ${claimColumns('r')},
       r.pay_method AS "payMethod", r.payment_status AS "paymentStatus", CASE WHEN pl.guardian_user_id IS NOT NULL THEN ub.display_name END AS "payerName",
       (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id) AS "firstDay", COALESCE(r.balance_due_cents, r.price_cents) AS "amountCents",
       (SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped) AS "lastRemindedAt",
       (SELECT count(*) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped)::int AS "remindersSent"
     FROM event_registrations r JOIN events e ON e.id = r.event_id
       LEFT JOIN players pl ON pl.id = r.player_id JOIN users ub ON ub.id = r.booked_by_user_id
     WHERE r.provider_id = $1 AND ${owedSql} ORDER BY "firstDay" DESC, r.id DESC LIMIT 100`, [providerId])
  return rows.map(({ sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt, timezone, payerName, methods, paymentStatus, ...r }) => {
    const claim = { sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt }
    const sentClaim = sentClaimOf(claim)
    return {
      ...r, amountCents: unclaimed(r.amountCents, sentClaim), remindedText: remindedText(r.lastRemindedAt, timezone), whoText: whoText(r.playerName, payerName), markPaidConfirm: markPaidConfirm(r.playerName, unclaimed(r.amountCents, sentClaim) || r.amountCents, r.eventTitle), canRemind: !r.lastRemindedAt || Date.now() - new Date(r.lastRemindedAt).getTime() >= MANUAL_GAP_MS,
      sentClaim, markPaidLabel: sentClaim ? MARK_PAID_COPY.gotIt : MARK_PAID_COPY.button, actions: { markPaid: true }, methodText: r.payMethod ? PAY_METHOD_LABELS[r.payMethod] : null, markPaidMethods: markPaidWaysFor(methods, paymentStatus === 'failed'), markPaidMethod: markPaidWaysFor(methods, paymentStatus === 'failed').find((m) => m === (sentMethod ?? r.payMethod)) ?? null,
    }
  })
}

interface OwedForReminder { sentAt: Date | null; registrationId: string; bookedByUserId: string; playerName: string; title: string; firstStartsAt: Date; lastEndsAt: Date; timezone: string; organizer: string; amountCents: number; canPayByCard: boolean; lastRemindedAt: Date | null; eventKind: string; orderId: string | null }

const LAST_ENDS_SQL = `COALESCE((SELECT max(ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled'), (SELECT max(ends_at) FROM event_days d WHERE d.event_id = e.id))`

const OWED_REMINDER_SELECT = `
  SELECT r.id AS "registrationId", e.kind AS "eventKind", r.order_id AS "orderId", r.sent_at AS "sentAt", r.booked_by_user_id AS "bookedByUserId", r.player_name AS "playerName", e.title, e.timezone, u.display_name AS organizer,
    (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id) AS "firstStartsAt",
    ${LAST_ENDS_SQL} AS "lastEndsAt",
    COALESCE(r.balance_due_cents, r.price_cents) AS "amountCents", (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(e.pay_methods)) AS "canPayByCard",
    (SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped) AS "lastRemindedAt"
  FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id`

function reminderText(o: OwedForReminder) {
  const when = formatDateTime(o.firstStartsAt, o.timezone, { hour: undefined, minute: undefined })
  const how = o.sentAt ? PAYMENT_REMINDER_COPY.checkPayment.replace('{coach}', o.organizer) : o.canPayByCard ? `Pay by card here, or pay ${o.organizer} another way.` : `Please pay ${o.organizer}.`
  return { title: PAYMENT_REMINDER_COPY.title.replace('{title}', o.title).replace('{date}', formatDateTime(o.firstStartsAt, o.timezone)), body: `${o.playerName} · ${when} · ${formatMoney(o.amountCents)}. ${how}` }
}

export async function remindRegistration(db: Db, providerId: string, registrationId: string, byUserId: string): Promise<{ remindedAt: Date; nextAllowedAt: Date }> {
  const reg = await getRegistration(db, registrationId)
  if (!reg || reg.providerId !== providerId) throw fail.notFound('Sign-up')
  const o = await maybeOne<OwedForReminder>(db, `${OWED_REMINDER_SELECT} WHERE r.id = $1 AND ${owedSql}`, [registrationId])
  if (!o) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  if (o.lastRemindedAt && Date.now() - new Date(o.lastRemindedAt).getTime() < MANUAL_GAP_MS) throw remindedTodayError(o.lastRemindedAt, o.timezone)
  const id = newId('prm')
  const [{ sentAt }] = await db.query<{ sentAt: Date }>(`INSERT INTO payment_reminders (id, registration_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3) RETURNING sent_at AS "sentAt"`, [id, registrationId, byUserId])
  await enqueue(db, { userId: o.bookedByUserId, kind: 'payment.reminder', ...reminderText(o), link: registrationPath(registrationId), dedupeKey: `unpaid-manual:${id}` })
  if (o.eventKind === 'camp' && o.orderId === null) await postRegistrationReminderLine(db, { providerId, payerUserId: o.bookedByUserId, registrationId, reminderId: id, title: o.title, amountCents: o.amountCents })
  return { remindedAt: sentAt, nextAllowedAt: new Date(new Date(sentAt).getTime() + MANUAL_GAP_MS) }
}

export async function enqueueRegistrationReminders(db: Db, now = businessNow()): Promise<number> {
  const candidates = await db.query<OwedForReminder>(
    `${OWED_REMINDER_SELECT} WHERE ${owedSql} AND ${LAST_ENDS_SQL} < $1::timestamptz AND ${LAST_ENDS_SQL} > $1::timestamptz - interval '9 days'`, [now])
  const at = (o: OwedForReminder, n: number) => zonedToUtc(addDays(zonedParts(new Date(o.lastEndsAt), o.timezone).date, n), '09:00', o.timezone)
  let sent = 0
  for (const o of candidates) {
    const steps = [1, 3, 7]
    const index = steps.findIndex((n, i) => now >= at(o, n) && now < (i + 1 < steps.length ? at(o, steps[i + 1]) : new Date(at(o, n).getTime() + 86_400_000)))
    if (index < 0) continue
    const step = index + 1
    if (o.sentAt) continue
    if (await maybeOne(db, `SELECT 1 FROM payment_reminders WHERE registration_id = $1 AND kind = 'auto' AND step = $2`, [o.registrationId, step])) continue
    const recentManual = await maybeOne(db, `SELECT 1 FROM payment_reminders WHERE registration_id = $1 AND kind = 'manual' AND sent_at > $2`, [o.registrationId, new Date(now.getTime() - MANUAL_GAP_MS)])
    const inserted = await db.query(`INSERT INTO payment_reminders (id, registration_id, kind, step, skipped) VALUES ($1, $2, 'auto', $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
      [newId('prm'), o.registrationId, step, Boolean(recentManual)])
    if (!inserted.length || recentManual) continue
    await enqueue(db, { userId: o.bookedByUserId, kind: 'payment.reminder', ...reminderText(o), link: registrationPath(o.registrationId), dedupeKey: `unpaid:${o.registrationId}:${step}` })
    sent++
  }
  return sent
}

export async function enqueueEventStartingReminders(db: Db): Promise<number> {
  const rows = await db.query<{ id: string; userId: string; title: string; playerName: string; startsAt: Date; timezone: string; location: string | null }>(
    `SELECT r.id, r.booked_by_user_id AS "userId", e.title, r.player_name AS "playerName", d.starts_at AS "startsAt", e.timezone, COALESCE(c.name, e.location_name) AS location
     FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN courts c ON c.id = e.court_id
     JOIN LATERAL (SELECT starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' ORDER BY starts_at LIMIT 1) d ON true
     WHERE r.status = 'confirmed' AND e.status = 'published' AND d.starts_at > $1::timestamptz AND d.starts_at <= $1::timestamptz + interval '24 hours'`, [businessNow()])
  for (const r of rows) {
    await enqueue(db, { userId: r.userId, kind: 'event.starting', title: `${startsDayWord(r.startsAt, r.timezone)}: ${r.title}`,
      body: `${r.playerName} · ${formatDateTime(r.startsAt, r.timezone)}${r.location ? ` at ${r.location}` : ''}.`, link: registrationPath(r.id), dedupeKey: `event.starting:${r.id}` })
  }
  return rows.length
}


async function registrationOrderOwed(db: Db, id: string): Promise<{ cents: number; players: string } | null> {
  const siblings = await db.query<{ id: string }>(
    `SELECT s.id FROM event_registrations r JOIN event_registrations s ON s.order_id = r.order_id WHERE r.id = $1 ORDER BY s.order_position, s.created_at, s.id`, [id])
  const owing: { cents: number; name: string }[] = []
  for (const sib of siblings) {
    const row = await getRegistration(db, sib.id)
    const cents = row ? registrationOwed(row) : 0
    if (row && cents > 0 && !row.sentAt) owing.push({ cents, name: row.playerName })
  }
  return owing.length > 1 ? { cents: owing.reduce((n, o) => n + o.cents, 0), players: playersText(owing.map((o) => o.name)) } : null
}
