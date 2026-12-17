import { defaultPaymentMethod } from '../payments/core'
import { claimColumns, claimPreviewText, sentClaimOf, type ClaimColumns, type SentClaim } from '../payments/direct'
import { BOOKING_COPY, cardWithFee, INVITE_COPY, PAY_METHOD_LABELS, formatMoney, windowText } from '@/lib/format'
import { datesList, formatDateTime } from '@/lib/time'
import type { PayMethod } from '@/lib/pay-methods'
import type { Db } from '../../db'
import { payOptionsFor, type PayOption } from '../payments/payhow'
import { allCancelledText, seriesLine, spanText } from './series-span'
import type { SessionView } from '../schedule/sessions'
import { BOOKING_COLUMNS, cancellationTerms, isWeekly, payable, type Booking, bookingCard } from './engine'
import { businessNow } from '../../business-clock'
import { getSession } from '../schedule/sessions'
import { collectionOf } from '@/lib/pay-methods'
import { processingFeeCents } from '@/lib/fees'
import { bookingToken } from './links'

const first = (name: string) => name.trim().split(/\s+/)[0] || name

const dayLabel = (session: SessionView) => formatDateTime(session.startsAt, session.timezone, { weekday: undefined, hour: undefined, minute: undefined })

async function seriesSessions(db: Db, booking: Booking, status: 'invited' | 'confirmed'): Promise<{ id: string; startsAt: Date; priceCents: number }[]> {
  if (!booking.offeringId || !booking.playerId) return []
  return db.query<{ id: string; startsAt: Date; priceCents: number }>(
    `SELECT b.id, s.starts_at AS "startsAt", COALESCE(b.price_cents, s.price_cents, 0)::int AS "priceCents" FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = $3 AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz ORDER BY s.starts_at, s.created_at, s.id`,
    [booking.offeringId, booking.playerId, status, businessNow()])
}

const CHOSEN = `b.status NOT IN ('invited','offered','held','requested','waitlisted','expired','declined')`

export async function suggestedMethod(db: Db, who: { userId: string; providerId: string; offeringId?: string; playerId?: string | null; exceptId?: string }, methods: readonly PayMethod[]): Promise<PayMethod | null> {
  if (methods.length === 1) return methods[0]
  if (who.offeringId && who.playerId) {
    const series = await db.query<{ method: PayMethod }>(
      `SELECT b.pay_method AS method FROM bookings b WHERE b.offering_id = $1 AND b.player_id = $2 AND b.pay_method IS NOT NULL AND b.id IS DISTINCT FROM $3 AND ${CHOSEN}
       ORDER BY b.updated_at DESC, b.id DESC LIMIT 5`, [who.offeringId, who.playerId, who.exceptId ?? null])
    const fromSeries = series.map((r) => r.method).find((m) => methods.includes(m))
    if (fromSeries) return fromSeries
  }
  const rows = await db.query<{ method: PayMethod }>(
    `SELECT b.pay_method AS method FROM bookings b WHERE b.booked_by_user_id = $1 AND b.provider_id = $2 AND b.pay_method IS NOT NULL AND b.id IS DISTINCT FROM $3 AND ${CHOSEN}
     ORDER BY b.updated_at DESC, b.id DESC LIMIT 5`, [who.userId, who.providerId, who.exceptId ?? null])
  return rows.map((r) => r.method).find((m) => methods.includes(m)) ?? null
}

const lastMethod = (db: Db, booking: Booking, options: PayOption[]) => suggestedMethod(db,
  { userId: booking.bookedByUserId, providerId: booking.providerId, offeringId: booking.offeringId, playerId: booking.playerId, exceptId: booking.id }, options.map((o) => o.method))

export interface InvitePicker {
  payOptions: (PayOption & { timingText?: string })[]
  preferredMethod: PayMethod | null
  payTitle: string
  seriesText: string | null
  saveCard: { allLabel: string; oneLabel: string } | null
}

export interface ConfirmAll {
  count: number
  allLabel: string
  oneLabel: string
  // Build 82 (#13): exact money for the "Total for N lessons" block.
  // Series confirm-all charges each session separately, so the card fee is
  // treated per session (processingFeeCents of each session price) under the
  // preferred method; non-card methods carry no fee.
  subtotalCents: number
  feeCents: number
  totalCents: number
  method: PayMethod | null
  // Even pricing carries the per-lesson total (price + its fee); uneven
  // series leave unitCents null so the client never guesses an average.
  even: boolean
  unitCents: number | null
  // Per-method series totals (same order as invite.payOptions): switching
  // methods swaps to that entry's total/fee — never the preferred snapshot
  // above. even is shared (prices don't vary by method).
  series: ConfirmAllSeries[]
}

export interface ConfirmAllSeries {
  method: PayMethod
  totalCents: number
  feeCents: number
  unitCents: number | null
  // Mirrored per entry (same value for every method): uneven series carry
  // no unified each anywhere, so the client never substitutes an average.
  even: boolean
}

export function confirmAllTotals(prices: number[], method: PayMethod | null): Pick<ConfirmAll, 'subtotalCents' | 'feeCents' | 'totalCents' | 'even' | 'unitCents'> {
  const subtotalCents = prices.reduce((a, b) => a + b, 0)
  const feeCents = method === 'card' ? prices.reduce((a, p) => a + processingFeeCents(p), 0) : 0
  const even = prices.length > 0 && prices.every((p) => p === prices[0])
  return { subtotalCents, feeCents, totalCents: subtotalCents + feeCents, even, unitCents: even ? prices[0] + (method === 'card' ? processingFeeCents(prices[0]) : 0) : null }
}

export async function inviteTexts(db: Db, booking: Booking, session: SessionView, labels: { all: string; one: string }): Promise<{ invite: InvitePicker; confirmAll: ConfirmAll | null }> {
  const weekly = await isWeekly(db, booking.offeringId)
  const invited = await seriesSessions(db, booking, 'invited')
  const n = invited.length
  const date = dayLabel(session)
  const windowMs = session.cancelWindowHours * 3_600_000
  const soon = invited.find((i) => new Date(i.startsAt).getTime() - businessNow().getTime() <= windowMs)
  const single = n <= 1
  const soonOne = single && new Date(session.startsAt).getTime() - businessNow().getTime() <= windowMs
  const timingFor = (o: PayOption) => (soon && !single
    ? INVITE_COPY.cardNowRest.replace('{date}', formatDateTime(soon.startsAt, session.timezone, { weekday: undefined, hour: undefined, minute: undefined })).replace('{amount}', formatMoney(o.totalCents)).replace('{window}', windowText(session.cancelWindowHours))
    : soonOne ? INVITE_COPY.pickerNow
      : (single ? INVITE_COPY.pickerDayBeforeOne : INVITE_COPY.pickerDayBefore).replace('{window}', windowText(session.cancelWindowHours)))
  const payOptions = payOptionsFor(payable(session)).map((o) => (weekly && o.method === 'card' && o.cardTiming === 'at_booking' ? { ...o, cardTiming: 'day_before' as const, timingText: timingFor(o) } : o))
  const hasCard = Boolean(await defaultPaymentMethod(db, booking.bookedByUserId))
  const cardOption = payOptions.some((o) => o.method === 'card' && o.cardTiming !== 'at_booking')
  const preferred = await lastMethod(db, booking, payOptions)
  const prices = invited.map((i) => i.priceCents)
  const totals = confirmAllTotals(prices, preferred)
  const series: ConfirmAllSeries[] = payOptions.map((o) => {
    const t = confirmAllTotals(prices, o.method)
    return { method: o.method, totalCents: t.totalCents, feeCents: t.feeCents, unitCents: t.unitCents, even: t.even }
  })
  return {
    invite: {
      payOptions, preferredMethod: preferred, payTitle: INVITE_COPY.howPay,
      seriesText: n > 1 ? seriesLine(invited, session.timezone, booking.priceCents) : null,
      saveCard: cardOption && !hasCard ? { allLabel: INVITE_COPY.saveConfirmAll.replace('{n}', String(Math.max(n, 1))), oneLabel: INVITE_COPY.saveConfirmOne.replace('{date}', date) } : null,
    },
    confirmAll: n > 1 ? { count: n, allLabel: labels.all.replace('{n}', String(n)), oneLabel: labels.one.replace('{date}', date), ...totals, method: preferred, series } : null,
  }
}

export interface SeriesWaiting { text: string; nextBookingId: string; nextToken: string; nextLabel: string }

export async function bookedTexts(db: Db, booking: Booking, session: SessionView): Promise<{ summaryText: string | null; seriesWaiting: SeriesWaiting | null; headerText?: string | null }> {
  if (booking.status === 'cancelled' && (await db.query<{ w: boolean }>(`SELECT invite_withdrawn AS w FROM bookings WHERE id = $1`, [booking.id]))[0]?.w) {
    return { summaryText: BOOKING_COPY.inviteWithdrawn.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName), seriesWaiting: null }
  }
  if ((booking.status === 'cancelled' || booking.status === 'late_cancelled') && booking.offeringId && booking.playerId) {
    const together = await db.query<{ startsAt: Date }>(
      `SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status IN ('cancelled','late_cancelled') AND b.updated_at = (SELECT updated_at FROM bookings WHERE id = $3) ORDER BY s.starts_at`,
      [booking.offeringId, booking.playerId, booking.id])
    return { summaryText: together.length > 1 ? allCancelledText(together, session.timezone) : null, seriesWaiting: null }
  }
  if (booking.status !== 'confirmed') return { summaryText: null, seriesWaiting: null }
  const waiting = await seriesSessions(db, booking, 'invited')
  const confirmed = await seriesSessions(db, booking, 'confirmed')
  let summaryText: string | null = null
  if (confirmed.length > 1) {
    const { days, range } = spanText(confirmed, session.timezone)
    const coach = first(session.providerName)
    const how = booking.payMethod === 'cash' ? 'in cash' : booking.payMethod && booking.payMethod !== 'card' ? `by ${PAY_METHOD_LABELS[booking.payMethod]}` : null
    const pay = booking.paymentStatus === 'due' && how ? ` ${INVITE_COPY.payBefore.replace('{coach}', coach).replace('{how}', how)}`
      : booking.payMethod === 'card' && booking.cardTiming === 'day_before' ? ` ${await dayBeforeLine(db, booking, session, confirmed)}` : booking.payMethod === 'card' && booking.cardTiming === 'after_session' ? ` ${INVITE_COPY.cardAfter}` : ''
    const gone = await db.query<{ startsAt: Date }>(
      `SELECT DISTINCT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.offering_id = $1 AND b.player_id = $2 AND (b.status IN ('cancelled','late_cancelled') OR s.status = 'cancelled') AND s.starts_at > $3 AND s.starts_at < $4
         AND NOT EXISTS (SELECT 1 FROM bookings x JOIN sessions y ON y.id = x.session_id WHERE x.offering_id = b.offering_id AND x.player_id = b.player_id AND x.status = 'confirmed' AND y.status = 'scheduled' AND (y.starts_at AT TIME ZONE $5)::date = (s.starts_at AT TIME ZONE $5)::date)
       ORDER BY 1`, [booking.offeringId, booking.playerId, confirmed[0].startsAt, confirmed.at(-1)!.startsAt, session.timezone])
    const withGone = gone.length ? `${range} ${INVITE_COPY.bookedCancelled.replace('{dates}', datesList(gone.map((g) => g.startsAt), session.timezone))}` : range
    summaryText = `${INVITE_COPY.booked.replace('{n}', String(confirmed.length)).replace('{days}', days).replace('{range}', withGone).replace('{price}', formatMoney(booking.priceCents))}${pay}`
  }
  return {
    summaryText,
    headerText: confirmed.length > 1 && booking.payMethod === 'card' && booking.cardTiming === 'day_before' ? INVITE_COPY.bookedHeader.replace('{n}', String(confirmed.length)) : null,
    seriesWaiting: waiting.length ? {
      text: waiting.length === 1 ? INVITE_COPY.waitingOne : INVITE_COPY.waitingMany.replace('{n}', String(waiting.length)),
      nextBookingId: waiting[0].id, nextToken: bookingToken(waiting[0].id), nextLabel: INVITE_COPY.openNext,
    } : null,
  }
}

export interface CancelAll { label: string; count: number; confirm: string }

export async function seriesCancelTexts(db: Db, booking: Booking, session: SessionView): Promise<{ cancelLabel: string | null; cancelAll: CancelAll | null }> {
  if (booking.status !== 'confirmed' || !booking.offeringId || !booking.playerId) return { cancelLabel: null, cancelAll: null }
  const ids = await seriesSessions(db, booking, 'confirmed')
  if (ids.length < 2) return { cancelLabel: null, cancelAll: null }
  const coach = first(session.providerName)
  const how = booking.payMethod === 'cash' ? ' in cash' : booking.payMethod === 'venmo' ? ' by Venmo' : booking.payMethod === 'zelle' ? ' by Zelle' : ''
  const groups = new Map<string, { dates: Date[]; cents: number }>()
  let claimInfo: SentClaim | null = null
  const add = (kind: string, at: Date, cents: number) => { const g = groups.get(kind) ?? { dates: [], cents: 0 }; g.dates.push(at); g.cents += cents; groups.set(kind, g) }
  for (const { id } of ids) {
    const b = (await db.query<Booking & ClaimColumns>(`SELECT ${BOOKING_COLUMNS}, ${claimColumns('b')} FROM bookings b WHERE b.id = $1`, [id]))[0]
    const s = (await getSession(db, b.sessionId))!
    const claim = sentClaimOf(b)
    const money = await bookingCard(db, b.id)
    const card = money.cardCents
    const terms = cancellationTerms(b, s, { byProvider: false, claim, ...money }, businessNow().getTime())
    const at = new Date(s.startsAt)
    if (claim) {
      add(`claim:${claim.amountCents}`, at, terms.claimBackCents)
      claimInfo = claim
      continue
    }
    if (card) add('card', at, terms.refundCents + (terms.refundCents >= card ? money.cardFeeCents : 0))
    if (b.paymentStatus === 'paid') continue
    else if (terms.outsideBackCents + terms.claimBackCents > 0) add('outside', at, terms.outsideBackCents + terms.claimBackCents)
    else if (terms.returnCredit) add('package', at, 0)
    else if ((b.paymentStatus === 'due' || b.paymentStatus === 'charging') && terms.late) {
      const fee = Math.round((b.priceCents * s.lateCancelFeePct) / 100)
      add(collectionOf(b) === 'card_after' ? 'lateCard' : 'lateAsk', at, fee)
    } else add('nothing', at, 0)
  }
  const text = (kind: string, g: { dates: Date[]; cents: number }) => kind.startsWith('claim:') && claimInfo ? claimPreviewText(session.providerName, { ...claimInfo, amountCents: claimInfo.amountCents * g.dates.length }, g.cents) : kind === 'card' ? INVITE_COPY.cancelCardBack.replace('{amount}', formatMoney(g.cents))
    : kind === 'outside' ? INVITE_COPY.cancelOutsideBack.replace('{coach}', coach).replace('{amount}', formatMoney(g.cents)).replace('{how}', how)
      : kind === 'package' ? INVITE_COPY.cancelPackageBack.replace('{n}', String(g.dates.length))
        : kind === 'lateCard' ? INVITE_COPY.cancelLateCard.replace('{amount}', formatMoney(g.cents))
          : kind === 'lateAsk' ? INVITE_COPY.cancelLateAsk.replace('{coach}', coach).replace('{amount}', formatMoney(g.cents))
            : INVITE_COPY.cancelNothing
  const money = groups.size > 1
    ? [...groups.entries()].map(([kind, g]) => `${datesList(g.dates, session.timezone)}: ${kind === 'nothing' ? INVITE_COPY.cancelNothingPlain : text(kind, g)}`)
    : [...groups.entries()].map(([kind, g]) => text(kind, g))
  const confirm = [INVITE_COPY.cancelAllConfirm.replace('{n}', String(ids.length)), ...money, INVITE_COPY.cancelTold.replace('{coach}', coach)].join(' ')
  return {
    cancelLabel: INVITE_COPY.cancelOne.replace('{date}', dayLabel(session)),
    cancelAll: { label: INVITE_COPY.cancelAll.replace('{n}', String(ids.length)), count: ids.length, confirm },
  }
}

export async function seriesBookingIds(db: Db, booking: Booking): Promise<string[]> {
  return (await seriesSessions(db, booking, 'confirmed')).map((r) => r.id)
}

async function dayBeforeLine(db: Db, booking: Booking, session: SessionView, confirmed: { id: string; startsAt: Date }[]): Promise<string> {
  const card = await defaultPaymentMethod(db, booking.bookedByUserId)
  const fee = processingFeeCents(booking.priceCents)
  const amount = cardWithFee(booking.priceCents, fee)
  const charged = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE id = ANY($1) AND payment_status IN ('charging','paid')`, [confirmed.map((c) => c.id)])
  const now = confirmed.find((c) => charged.some((x) => x.id === c.id))
  if (now) return INVITE_COPY.cardNowRest.replace('{date}', formatDateTime(now.startsAt, session.timezone, { weekday: undefined, hour: undefined, minute: undefined })).replace('{amount}', formatMoney(booking.priceCents + fee)).replace('{window}', windowText(session.cancelWindowHours))
  return INVITE_COPY.cardDayBefore.replace('{card}', card ? ` (${card.brand ? card.brand[0].toUpperCase() + card.brand.slice(1) : 'Card'} •••• ${card.last4})` : '').replace('{amount}', amount).replace('{window}', windowText(session.cancelWindowHours))
}
