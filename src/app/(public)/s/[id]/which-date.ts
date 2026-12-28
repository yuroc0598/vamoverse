import type { JoinQuote as JoinQuoteResponse, SeriesSession } from '@/api/types.gen'
import type { AskDateStatus } from '@/components/ask-to-join'
import type { JoinQuote } from '@/lib/waitlist-types'
import { BOOKING_COPY, KIND_LABELS, cancelSpan, formatMoney } from '@/lib/format'
import { formatDateTime, formatTime, timeRangeBetween, timeRangeLabel, todayIn, zonedParts } from '@/lib/time'

export type DateLike = Pick<SeriesSession, 'id' | 'startsAt' | 'endsAt' | 'capacity' | 'priceCents' | 'providerName' | 'kind' | 'seatsTaken'>

function dateLabel(instant: string | Date, timeZone: string): string {
  return `${formatDateTime(instant, timeZone, { hour: undefined, minute: undefined })} · ${formatTime(instant, timeZone)}`
}

function localDateOf(instant: string | Date, timeZone: string): string {
  return todayIn(timeZone, new Date(instant))
}

export function resolveDateTarget(sessions: DateLike[], queryDate: string | undefined, currentId: string, timeZone: string): string {
  if (queryDate) {
    const match = sessions.find((s) => localDateOf(s.startsAt, timeZone) === queryDate)
    if (match) return match.id
    if (sessions.length) return sessions[0].id
  }
  return currentId
}

export function repeatUntilDate(sessions: DateLike[], currentId: string, timeZone: string): string | null {
  const from = sessions.find((s) => s.id === currentId)
  if (!from) return null
  const rest = sessions.filter((s) => s.startsAt >= from.startsAt)
  if (!rest.length) return null
  return localDateOf(rest[rest.length - 1].startsAt, timeZone)
}

export type WeeklyPlanRow = {
  id: string
  startsAt: string | Date
  label: string
  amountText: string
}

export function weeklyPlanRows(sessions: DateLike[], currentId: string, timeZone: string): WeeklyPlanRow[] {
  const from = sessions.find((s) => s.id === currentId)
  if (!from) return []
  const day = localDateOf(from.startsAt, timeZone)
  return sessions
    .filter((s) => localDateOf(s.startsAt, timeZone) >= day)
    .map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      label: dateLabel(s.startsAt, timeZone),
      amountText: formatMoney(s.priceCents),
    }))
}

function longDay(instant: string | Date, timeZone: string): string {
  return formatDateTime(instant, timeZone, { hour: undefined, minute: undefined })
}

export function shortDay(instant: string | Date, timeZone: string): string {
  return formatDateTime(instant, timeZone, { weekday: undefined, hour: undefined, minute: undefined })
}

export function compactTime(instant: string | Date, timeZone: string): string {
  return formatTime(instant, timeZone).replace(':00 ', ' ')
}

export function dateNeedsTime(sessions: DateLike[], id: string, timeZone: string): boolean {
  const self = sessions.find((s) => s.id === id)
  if (!self) return false
  const day = localDateOf(self.startsAt, timeZone)
  return sessions.some((s) => s.id !== id && localDateOf(s.startsAt, timeZone) === day)
}

export function dateButtonLabel(session: DateLike, timeZone: string, showTime: boolean): string {
  const day = longDay(session.startsAt, timeZone)
  return showTime ? `${day} · ${compactTime(session.startsAt, timeZone)}` : day
}

export function justLine(session: DateLike, timeZone: string): string {
  return `Just ${longDay(session.startsAt, timeZone)} · ${timeRangeBetween(session.startsAt, session.endsAt, timeZone)}.`
}

export type ClassHeader = {
  kindLine: string
  priceLine: string
  coachLine: string
}

const SERIES_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function classHeader(session: DateLike, timeZone: string, weekly: boolean, pattern?: { weekday: number; startTime: string } | null): ClassHeader {
  const day = new Date(session.startsAt)
  const seriesDay = pattern && pattern.weekday >= 0 && pattern.weekday < 7 && /^\d{1,2}:\d{2}$/.test(pattern.startTime)
    ? SERIES_WEEKDAYS[pattern.weekday]
    : null
  const zoned = seriesDay ?? new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(day)
  const range = seriesDay && pattern
    ? timeRangeLabel(pattern.startTime, Math.round((new Date(session.endsAt).getTime() - day.getTime()) / 60000))
    : timeRangeBetween(session.startsAt, session.endsAt, timeZone)
  return {
    kindLine: `${KIND_LABELS[session.kind]}${weekly ? ' · weekly' : ''} · ${session.capacity === 1 ? '1 player' : `up to ${session.capacity} players`}`,
    priceLine: `${formatMoney(session.priceCents)} per player`,
    coachLine: weekly ? `${session.providerName} · ${zoned}s ${range}` : `${session.providerName} · ${longDay(session.startsAt, timeZone)} ${range}`,
  }
}

export function weeklySentence(sessions: DateLike[], currentId: string, timeZone: string): string {
  const rows = weeklyPlanRows(sessions, currentId, timeZone)
  const groups = new Map<string, DateLike[]>()
  for (const row of rows) {
    const session = sessions.find((s) => s.id === row.id)
    if (!session) continue
    const day = localDateOf(session.startsAt, timeZone)
    groups.set(day, [...(groups.get(day) ?? []), session])
  }
  const parts = [...groups.values()].map((daySessions) => {
    const head = shortDay(daySessions[0].startsAt, timeZone)
    if (daySessions.length === 1) return head
    return `${head} at ${daySessions.map((s) => compactTime(s.startsAt, timeZone)).join(' and ')}`
  })
  const body = parts.length <= 2 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
  return `You book ${body}.`
}

export function weeklyPriceLine(priceCents: number, count: number): string {
  return `${formatMoney(priceCents)} per lesson × ${count}`
}

export type BookingSnapshot = {
  startsAt: string
  endsAt: string
  place: string | null
  priceCents: number
  windowHours: number
  lateFeePct: number
  noShowFeePct: number
  methods: string[]
  freeEndsAt: string
  openedAt: number
  timezone: string
}

type SnapshotSource = {
  startsAt: string | Date
  endsAt: string | Date
  locationName: string | null
  priceCents: number
  cancelWindowHours: number
  lateCancelFeePct: number
  noShowFeePct: number
  methods: string[]
  timezone: string
}

export function bookingSnapshotOf(session: SnapshotSource): BookingSnapshot {
  return {
    startsAt: new Date(session.startsAt).toISOString(),
    endsAt: new Date(session.endsAt).toISOString(),
    place: session.locationName,
    priceCents: session.priceCents,
    windowHours: session.cancelWindowHours,
    lateFeePct: session.lateCancelFeePct,
    noShowFeePct: session.noShowFeePct,
    methods: [...session.methods].sort(),
    freeEndsAt: freeEndsAt(session.startsAt, session.cancelWindowHours),
    openedAt: Date.now(),
    timezone: session.timezone,
  }
}

export function snapshotDiff(before: BookingSnapshot, after: BookingSnapshot, nowMs: number = Date.now()): string[] {
  const changed: string[] = []
  if (before.windowHours !== after.windowHours) changed.push('termsHours')
  if (before.lateFeePct !== after.lateFeePct) changed.push('lateFee')
  if (before.startsAt !== after.startsAt || before.endsAt !== after.endsAt) {
    const zone = after.timezone || before.timezone
    const dayBefore = zonedParts(new Date(before.startsAt), zone).date
    const dayAfter = zonedParts(new Date(after.startsAt), zone).date
    changed.push(dayBefore === dayAfter ? 'time' : 'date')
  }
  if (before.place !== after.place) changed.push('place')
  if (before.priceCents !== after.priceCents) changed.push('price')
  if (before.noShowFeePct !== after.noShowFeePct || before.methods.join() !== after.methods.join()) changed.push('details')
  if (Date.parse(before.freeEndsAt) > before.openedAt && Date.parse(after.freeEndsAt) < nowMs) changed.push('freeEnded')
  return changed
}

export function atDateTime(instant: string | Date, timeZone: string): string {
  return `${formatDateTime(instant, timeZone, { hour: undefined, minute: undefined })} at ${compactTime(instant, timeZone)}`
}

export type CardSentenceInput = {
  windowHours: number
  startsAt: string | Date
  timeZone: string
  priceCents: number
  lateFeePct: number
  cardFeeCents: number
  totalCents: number
  timing: 'at_booking' | 'after_session' | 'day_before'
  childFirstName: string | null
}

export function freeEndsAt(startsAt: string | Date, windowHours: number): string {
  return new Date(new Date(startsAt).getTime() - windowHours * 3600000).toISOString()
}

function freeUntil(windowHours: number, startsAt: string | Date, timeZone: string): string {
  if (windowHours <= 0) return 'any time before it starts'
  if (windowHours < 48) return `${windowHours} hours before`
  return atDateTime(freeEndsAt(startsAt, windowHours), timeZone)
}

export function cardChargeSentence(input: CardSentenceInput): string {
  const lateFee = Math.round((input.priceCents * input.lateFeePct) / 100)
  const child = input.childFirstName ? ` ${input.childFirstName} has no login. Only you can change or cancel this booking.` : ''
  if (input.timing === 'after_session') return `Nothing is charged now. ${formatMoney(input.totalCents)} is charged after the lesson.${child}`
  if (input.timing === 'day_before') {
    const late =
      input.lateFeePct <= 0
        ? 'If you cancel later, nothing else is charged.'
        : `If you cancel later, the late fee is ${formatMoney(lateFee)}${input.lateFeePct === 100 ? ', the full price' : ''}.`
    const kept = input.cardFeeCents > 0 ? ` The ${formatMoney(input.cardFeeCents)} card fee isn’t given back.` : ''
    return (
      `Free to cancel until ${freeUntil(input.windowHours, input.startsAt, input.timeZone)}. ` +
      `Your card is charged ${atDateTime(freeEndsAt(input.startsAt, input.windowHours), input.timeZone)}, when free cancelling ends. ` +
      `${late}${kept}${child}`
    )
  }
  const late =
    input.lateFeePct <= 0
      ? ''
      : ` If you cancel later, the late fee is ${formatMoney(lateFee)}${input.lateFeePct === 100 ? ', the full price' : ''}.`
  const kept = input.cardFeeCents > 0 ? ` The ${formatMoney(input.cardFeeCents)} card fee isn’t given back.` : ''
  return `Your card is charged now. Free to cancel until ${freeUntil(input.windowHours, input.startsAt, input.timeZone)}.${late}${kept}${child}`
}

export type SinglePayMethod = 'card' | 'venmo' | 'zelle' | 'cash' | 'prepaid'

export interface SinglePayInput {
  method: SinglePayMethod
  priceCents: number
  windowHours: number
  feePct: number
  startsAt: string | Date
  nowMs: number
  cardTiming: 'at_booking' | 'after_session' | 'day_before' | null
  coachFirst: string
  timeZone: string
  kind: string | null
  cardFeeCents: number
  childFirstName: string | null
}

export function singlePaySentence(input: SinglePayInput): string {
  const startMs = new Date(input.startsAt).getTime()
  const freeUntilMs = startMs - Math.max(input.windowHours, 0) * 3600000
  const late = freeUntilMs < input.nowMs
  const fee = Math.round((input.priceCents * input.feePct) / 100)
  const back = input.priceCents - fee
  const share = input.feePct === 100 ? ', the full price' : input.feePct === 50 ? ', half the price' : ''
  const hours = input.windowHours === 1 ? '1 hour' : `${input.windowHours} hours`
  const feeLine = input.cardFeeCents > 0 ? ` The ${formatMoney(input.cardFeeCents)} card fee isn’t given back.` : ''
  const total = formatMoney(input.priceCents + input.cardFeeCents)
  const chargeAt = input.cardTiming === 'day_before' && !late ? new Date(freeUntilMs).toISOString() : null
  const noun = input.kind === 'hitting' ? 'session' : 'lesson'
  const child = input.method === 'card' && input.childFirstName ? ` ${input.childFirstName} has no login. Only you can change or cancel this booking.` : ''
  const dayAt = (iso: string) => atDateTime(iso, input.timeZone)
  if (input.feePct <= 0) {
    const base = 'Free to cancel until it starts.'
    if (input.method === 'card') {
      if (input.cardTiming === 'after_session') return `${base} Nothing is charged now. ${total} is charged after the lesson.${child}`
      if (chargeAt !== null) return `${base} Your card is charged ${dayAt(chargeAt)}.${child}`
      return `${base} Your card is charged now.${child}`
    }
    if (input.method === 'venmo' || input.method === 'zelle') return `${base} Cancel by then and ${input.coachFirst} pays you back.`
    if (input.method === 'cash') return base
    return `${base} Cancel by then and you get the prepaid ${noun} back.`
  }
  const freeLead = input.windowHours <= 0 ? 'Free to cancel until it starts.' : `Free to cancel until ${hours} before.`
  const lateLead = `It’s less than ${hours} away, so it can’t be cancelled for free.`
  if (input.method === 'card') {
    if (input.cardTiming === 'after_session') return `${late ? `${lateLead} ` : ''}Nothing is charged now. ${total} is charged after the lesson.${child}`
    if (late) {
      const backPart = back > 0 ? `${formatMoney(back)} back` : 'nothing back'
      return `${lateLead} Your card is charged now. If you cancel: ${formatMoney(fee)} late fee, ${backPart}.${feeLine}${child}`
    }
    if (chargeAt !== null) {
      return `${freeLead} Your card is charged ${dayAt(chargeAt)}, when free cancelling ends. If you cancel later, the late fee is ${formatMoney(fee)}${share}.${feeLine}${child}`
    }
    return `${freeLead} Your card is charged now. If you cancel later, the late fee is ${formatMoney(fee)}${share}.${feeLine}${child}`
  }
  if (input.method === 'venmo' || input.method === 'zelle') {
    if (late) {
      const backPart = back > 0 ? `${input.coachFirst} sends ${formatMoney(back)} back` : 'nothing back'
      return `${lateLead} If you cancel: ${formatMoney(fee)} late fee, ${backPart}.`
    }
    return `${freeLead} Cancel by then and ${input.coachFirst} pays you back. If you cancel later, the late fee is ${formatMoney(fee)}${share}.`
  }
  if (input.method === 'cash') {
    if (late) return `${lateLead} If you cancel, you still owe ${formatMoney(fee)}.`
    return `${freeLead} If you cancel later, you still owe ${formatMoney(fee)}${share}.`
  }
  if (late) return `${lateLead} It uses one prepaid ${noun} now. If you cancel, it isn’t given back.`
  return `${freeLead} Cancel by then and you get the prepaid ${noun} back. If you cancel later, it’s used up.`
}

function hoursText(windowHours: number): string {
  if (windowHours <= 0) return 'at start time'
  return `${windowHours} hours before`
}

function feeQualifier(pct: number): string {
  if (pct === 100) return 'the full price'
  if (pct === 50) return 'half'
  return `${pct}%`
}

export function changeLines(
  before: BookingSnapshot,
  after: BookingSnapshot,
  changed: string[],
  coach: string,
  timeZone: string,
  subject: string = 'It',
): string[] {
  const lines: string[] = []
  if (changed.includes('termsHours')) {
    lines.push(`${coach} changed the cancellation terms: free cancelling now ends ${hoursText(after.windowHours)}, not ${hoursText(before.windowHours)}.`)
  }
  if (changed.includes('lateFee')) {
    const next = Math.round((after.priceCents * after.lateFeePct) / 100)
    const prev = Math.round((before.priceCents * before.lateFeePct) / 100)
    const body = `late fee is now ${formatMoney(next)} (${feeQualifier(after.lateFeePct)}), not ${formatMoney(prev)} (${feeQualifier(before.lateFeePct)}).`
    lines.push(changed.includes('termsHours') ? `The ${body}` : `${coach} changed the cancellation terms: the ${body}`)
  }
  if (changed.includes('date')) {
    lines.push(`${subject} moved to ${longDay(after.startsAt, timeZone)} · ${timeRangeBetween(after.startsAt, after.endsAt, timeZone)}.`)
  }
  if (changed.includes('time')) {
    lines.push(`${subject} is now ${timeRangeBetween(after.startsAt, after.endsAt, timeZone)}.`)
  }
  if (changed.includes('place')) {
    if (after.place) lines.push(`${subject} is now at ${after.place}.`)
    else if (!changed.includes('details')) lines.push('The booking details changed.')
  }
  if (changed.includes('price')) {
    lines.push(`${subject} now costs ${formatMoney(after.priceCents)}, not ${formatMoney(before.priceCents)}.`)
  }
  if (changed.includes('details')) {
    lines.push('The booking details changed.')
  }
  if (changed.includes('freeEnded')) {
    lines.push('It’s too late to cancel for free now.')
  }
  return lines
}


export function keepsSpot(bookings: { sessionId: string; status: string }[], sessionId: string): boolean {
  return bookings.some((b) => b.sessionId === sessionId && (b.status === 'invited' || b.status === 'offered' || b.status === 'confirmed'))
}

export function checkingBookingOf<T extends { id: string; pendingPayment?: boolean }>(bookings: T[]): T | undefined {
  return bookings.find((b) => b.pendingPayment === true)
}

export function levelLabel(levelSystem: string | null, levelMin: number | null, levelMax: number | null): string | null {
  if (!levelSystem) return null
  const sys = levelSystem.toUpperCase()
  const fmt = (n: number) => (levelSystem === 'ntrp' ? n.toFixed(1) : String(n))
  if (levelMin != null && levelMax != null) return `${sys} ${fmt(levelMin)}–${fmt(levelMax)}`
  if (levelMin != null) return `${sys} ${fmt(levelMin)}+`
  if (levelMax != null) return `${sys} up to ${fmt(levelMax)}`
  return sys
}

export function askStatusOf(status: string): AskDateStatus {
  if (status === 'requested') return 'asked'
  if (status === 'waitlisted') return 'waiting'
  if (status === 'offered') return 'offered'
  if (status === 'invited') return 'invited'
  if (status === 'held' || status === 'confirmed' || status === 'attended') return 'booked'
  return 'free'
}

export function askQuoteOf(quote: JoinQuoteResponse): JoinQuote {
  return {
    version: quote.version,
    sessionId: quote.sessionId,
    startsAt: quote.startsAt instanceof Date ? quote.startsAt.toISOString() : String(quote.startsAt),
    endsAt: quote.endsAt instanceof Date ? quote.endsAt.toISOString() : String(quote.endsAt),
    place: quote.place ?? '',
    priceCents: quote.priceCents,
    spotsLeft: quote.spotsLeft,
    capacity: quote.capacity,
    levelNote: (quote.levelNote ?? '').replace(/\s*If [^.]*? accepts, you owe [^.]*?\./, ''),
    owesIfAcceptedCents: quote.owesIfAcceptedCents,
    freeCancelUntil: quote.freeCancelUntil instanceof Date ? quote.freeCancelUntil.toISOString() : null,
    lateCancelCents: quote.lateCancelCents,
    cancelState: quote.cancelState,
    cancelWindowHours: quote.cancelWindowHours,
  }
}

export function askedDoneLine(coachFirst: string, subject: 'you' | 'they' | string): string {
  const clause = subject === 'you' ? 'you’re in' : subject === 'they' ? 'they’re in' : `${subject} is in`
  return `Sent. ${coachFirst} answers first. Nothing is charged until ${clause}.`
}

export function bookingDoneLine(outcome: { booked: number; waitlisted: number; requested: number; message: string; position: number | null; askedSubject: 'you' | 'they' | string; title: string; who: string[] }, coachFirst: string): string {
  if (outcome.waitlisted > 0 && outcome.booked === 0 && outcome.requested === 0) {
    return waitlistDoneLine(outcome.title, outcome.who)
  }
  if (outcome.booked > 0 && outcome.waitlisted === 0 && outcome.requested === 0) {
    return `You’re booked. ${coachFirst} was told.`
  }
  if (outcome.requested > 0 && outcome.booked === 0 && outcome.waitlisted === 0) {
    return askedDoneLine(coachFirst, outcome.askedSubject)
  }
  return outcome.message
}

export type SheetFamilyMember = {
  id: string
  name: string
  junior: boolean
  needsRatingOrTier: boolean
  needsApproval: boolean
  blocked: string | null
  note: string | null
}

export function sheetFamilyOf(
  family: { id: string; displayName: string; guardianUserId: string | null; needsRatingOrTier: boolean; eligibility: { eligible: boolean; needsApproval: boolean; reason: string | null; message: string | null } }[],
  openPlayerIds: string[],
  hitting: boolean,
  invitedNote?: Record<string, string>,
): SheetFamilyMember[] {
  const booked = new Set(openPlayerIds)
  return (hitting ? family.filter((p) => !booked.has(p.id)) : family).map((p) => {
    const ok = p.eligibility.eligible || p.eligibility.reason === 'rating_or_tier_missing'
    return {
      id: p.id,
      name: p.displayName,
      junior: Boolean(p.guardianUserId),
      needsRatingOrTier: p.needsRatingOrTier,
      needsApproval: p.eligibility.needsApproval,
      blocked: invitedNote?.[p.id] ?? (booked.has(p.id) ? BOOKING_COPY.alreadyBooked : ok ? null : p.eligibility.message),
      note: p.eligibility.eligible ? p.eligibility.message : null,
    }
  })
}

export type QuoteOnceIn = {
  playerIds: (string | null)[]
  lines: { label: string; amountText: string }[]
  totalCents: number
  totalText: string
}

export function onceInOf(quote: unknown): QuoteOnceIn | null {
  const once = (quote as { onceIn?: QuoteOnceIn | null } | null)?.onceIn
  return once != null && typeof once.totalCents === 'number' ? once : null
}

export function onceFallbackCents(priceCents: number, lessons: number, count: number): number {
  return priceCents * lessons * count
}

export function splitPicked(
  family: { id: string; needsApproval: boolean }[],
  playerIds: string[],
): { bookableIds: string[]; needyIds: string[] } {
  const needy = new Set(family.filter((p) => p.needsApproval).map((p) => p.id))
  return { bookableIds: playerIds.filter((id) => !needy.has(id)), needyIds: playerIds.filter((id) => needy.has(id)) }
}

export function reportsSent(input: { creditPays: boolean; free: boolean; full: boolean; allWait: boolean; method: string | null }): boolean {
  return !input.creditPays && !input.free && !input.full && !input.allWait && (input.method === 'venmo' || input.method === 'zelle')
}

export function startsNear(startsAt: string | null, windowHours: number, nowMs: number): boolean {
  if (startsAt == null) return false
  return new Date(startsAt).getTime() - Math.max(windowHours, 0) * 3600000 < nowMs
}

export function firstBookedStartsAt(players: WeeklyPayPlayer[], pickedIds: string[]): string | null {
  const firsts = players.flatMap((p) => p.playerId != null && pickedIds.includes(p.playerId) ? p.dates.filter((d) => d.status === 'book' && d.startsAt) : [])
  if (!firsts.length) return null
  return firsts.sort((a, b) => (a.startsAt! < b.startsAt! ? -1 : 1))[0].startsAt
}

const ASK_STATUS_FIRST: AskDateStatus[] = ['booked', 'offered', 'waiting', 'invited', 'asked', 'free']

export function askDateStatusOf(
  sessionId: string,
  bookings: { sessionId: string; playerId: string | null; status: string; position: number | null; offerExpiresAt: Date | null; holdExpiresAt: Date | null }[],
  askerIds: Set<string>,
): { status: AskDateStatus; position: number | null; heldUntil: string | null } {
  const mine = bookings.filter((b) => b.playerId != null && askerIds.has(b.playerId) && b.sessionId === sessionId)
  const ranked = ASK_STATUS_FIRST.find((s) => mine.some((b) => askStatusOf(b.status) === s)) ?? 'free'
  const hit = mine.find((b) => askStatusOf(b.status) === ranked)
  const held = hit?.offerExpiresAt ?? hit?.holdExpiresAt ?? null
  return { status: ranked, position: hit?.position ?? null, heldUntil: held instanceof Date ? held.toISOString() : held }
}

export function pastSessionKept(booking: { status: string; session: { endsAt: Date | string } }, now: Date): boolean {
  if (booking.status === 'cancelled' || booking.status === 'late_cancelled') return false
  return new Date(booking.session.endsAt).getTime() <= now.getTime()
}

export type YourDateState = 'booked' | 'waitlist' | 'opened' | 'asked' | 'invited'

export function yourDateStateOf(status: string): YourDateState | null {
  if (status === 'confirmed' || status === 'held' || status === 'attended') return 'booked'
  if (status === 'waitlisted') return 'waitlist'
  if (status === 'offered') return 'opened'
  if (status === 'requested') return 'asked'
  if (status === 'invited') return 'invited'
  return null
}

export function yourDateRight(state: YourDateState, coachFirst: string, position: number | null, heldUntil: string | null = null): string {
  if (state === 'booked') return 'Already booked'
  if (state === 'waitlist') return position != null ? `On the waitlist · #${position}` : 'On the waitlist'
  if (state === 'opened') return heldUntil ? `A spot opened · held until ${heldUntil}` : 'A spot opened'
  if (state === 'asked') return `Asked · waiting for ${coachFirst}`
  return 'Invited'
}

const DATE_BLOCKING = new Set(['confirmed', 'held', 'attended', 'requested', 'waitlisted', 'offered'])

export function seriesFirstPickable(
  dates: { id: string }[],
  bookings: { sessionId: string; playerId: string | null; status: string }[],
  memberIds: string[],
): string | null {
  for (const d of dates) {
    const blocked = new Set(bookings.filter((b) => b.sessionId === d.id && b.playerId != null && DATE_BLOCKING.has(b.status)).map((b) => b.playerId as string))
    if (memberIds.some((id) => !blocked.has(id))) return d.id
  }
  return null
}

export function dateNoteOf(
  sessionId: string,
  bookings: { sessionId: string; playerId: string | null; status: string; position: number | null }[],
  memberIds: string[],
  coachFirst: string,
): { grey: boolean; note: string | null } {
  const mine = bookings.filter((b) => b.sessionId === sessionId && b.playerId != null && memberIds.includes(b.playerId))
  if (!mine.some((b) => DATE_BLOCKING.has(b.status))) return { grey: false, note: null }
  if (!memberIds.every((id) => mine.some((b) => b.playerId === id && DATE_BLOCKING.has(b.status)))) return { grey: false, note: null }
  const rank: YourDateState[] = ['booked', 'opened', 'waitlist', 'invited', 'asked']
  const states = mine.map((b) => yourDateStateOf(b.status)).filter((s): s is YourDateState => s != null)
  const first = rank.find((s) => states.includes(s))
  if (!first) return { grey: false, note: null }
  const hit = mine.find((b) => yourDateStateOf(b.status) === first)
  return { grey: true, note: yourDateRight(first, coachFirst, hit?.position ?? null) }
}

export function waitlistDoneLine(title: string, names: string[]): string {
  if (names.length === 1) {
    return names[0] === 'Me' ? `You’re on the waitlist for ${title}.` : `${names[0]} is on the waitlist for ${title}.`
  }
  const display = names.map((n) => (n === 'Me' ? 'You' : n))
  const joined = display.length === 2 ? `${display[0]} and ${display[1]}` : `${display.slice(0, -1).join(', ')} and ${display[display.length - 1]}`
  return `${joined} are on the waitlist for ${title}.`
}

export interface WeeklyQuoteDate {
  sessionId: string | null
  startsAt: string | null
  priceCents: number
  status: string
}

export interface WeeklyQuotePlayer {
  playerId: string | null
  dates: WeeklyQuoteDate[]
}

export function shortMonthDay(startsAt: string | null, timeZone: string): string {
  if (!startsAt) return ''
  return formatDateTime(startsAt, timeZone, { weekday: undefined, hour: undefined, minute: undefined })
}

export function joinDateLabels(labels: string[]): string {
  if (labels.length <= 2) return labels.join(' and ')
  if (labels.some((l) => l.includes(' and '))) return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

export function dayPartsOf(dates: { startsAt: string | null }[], timeZone: string, sharedDays?: Set<string>): string[] {
  const groups = new Map<string, { startsAt: string | null }[]>()
  for (const d of dates) {
    const day = d.startsAt ? localDateOf(d.startsAt, timeZone) : ''
    groups.set(day, [...(groups.get(day) ?? []), d])
  }
  return [...groups.values()].map((dayDates) => {
    const head = shortMonthDay(dayDates[0].startsAt, timeZone)
    const day = dayDates[0].startsAt ? localDateOf(dayDates[0].startsAt, timeZone) : ''
    if (dayDates.length === 1 && !sharedDays?.has(day)) return head
    const times = dayDates.map((d) => d.startsAt ? compactTime(d.startsAt, timeZone) : '').filter(Boolean)
    if (!times.length) return head
    return `${head} at ${joinDateLabels(times)}`
  })
}

export interface WeeklyBookedDate {
  label: string
  priceCents: number
  startsAt: string | null
  spots: number
  who: string | null
}

function bookedForWhom(booked: WeeklyBookedDate[], labelsOf: (dates: WeeklyBookedDate[]) => string): string {
  const groups = new Map<string, WeeklyBookedDate[]>()
  for (const b of [...booked].sort((x, y) => Number(x.who !== null) - Number(y.who !== null))) groups.set(b.who ?? '', [...(groups.get(b.who ?? '') ?? []), b])
  const parts = [...groups.entries()].map(([who, dates]) => (who ? `${labelsOf(dates)} for ${who}` : labelsOf(dates)))
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

export function weeklyLines(
  players: WeeklyQuotePlayer[],
  pickedIds: string[],
  timeZone: string,
  nameOf: (playerId: string) => string | null = () => null,
): { lines: string[]; bookLine: string | null; booked: WeeklyBookedDate[]; spots: number; waitCount: number; alreadyOn: { playerId: string; parts: string[] }[] } {
  const mine = players.filter((p) => p.playerId != null && pickedIds.includes(p.playerId))
  const daySessions = new Map<string, Set<string>>()
  for (const p of mine) {
    for (const d of p.dates) {
      if (!d.sessionId || !d.startsAt) continue
      const day = localDateOf(d.startsAt, timeZone)
      const set = daySessions.get(day) ?? new Set<string>()
      set.add(d.sessionId)
      daySessions.set(day, set)
    }
  }
  const sharedDays = new Set([...daySessions.entries()].filter(([, s]) => s.size > 1).map(([day]) => day))
  const dateLabel = (startsAt: string | null): string => {
    const head = shortMonthDay(startsAt, timeZone)
    if (!startsAt) return head
    const shared = (daySessions.get(localDateOf(startsAt, timeZone))?.size ?? 0) > 1
    return shared ? `${head} at ${compactTime(startsAt, timeZone)}` : head
  }
  const byDate = new Map<string, { startsAt: string | null; priceCents: number; asked: { playerId: string; status: string; priceCents: number }[] }>()
  for (const p of mine) {
    for (const d of p.dates) {
      const key = d.sessionId ?? d.startsAt ?? ''
      if (!key || !p.playerId) continue
      const row = byDate.get(key) ?? { startsAt: d.startsAt, priceCents: d.priceCents, asked: [] }
      if (d.status === 'book' || d.status === 'wait') row.asked.push({ playerId: p.playerId, status: d.status, priceCents: d.priceCents })
      byDate.set(key, row)
    }
  }
  const lines: string[] = []
  const booked: WeeklyBookedDate[] = []
  const waits: string[] = []
  for (const row of [...byDate.values()].sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''))) {
    if (!row.asked.length) continue
    const label = dateLabel(row.startsAt)
    const some = row.asked.length < pickedIds.length
    const names = some ? row.asked.flatMap((a) => nameOf(a.playerId) ?? []) : []
    if (row.asked.every((a) => a.status === 'book')) {
      booked.push({ label, priceCents: row.priceCents, startsAt: row.startsAt, spots: row.asked.length, who: names.length ? namesLine(names) : null })
    } else if (row.asked.every((a) => a.status === 'wait')) {
      waits.push(names.length ? `${label} for ${namesLine(names)}` : label)
    } else if (row.asked.length === 2) {
      lines.push(`${label} doesn’t have room for both, so you join the waitlist for that one.`)
    } else {
      waits.push(label)
    }
  }
  const bookLine = booked.length ? `You book ${bookedForWhom(booked, (dates) => joinDateLabels(dayPartsOf(dates, timeZone, sharedDays)))}.` : null
  if (bookLine) lines.unshift(bookLine)
  if (waits.length === 1) lines.push(`${waits[0]} is full, so you join the waitlist for that one.`)
  if (waits.length > 1) lines.push(`${joinDateLabels(waits)} are full, so you join the waitlist for those.`)
  const alreadyOn = mine.flatMap((pl) => {
    const has = pl.dates.filter((d) => d.status === 'booked' && d.startsAt)
    if (!pl.playerId || !has.length) return []
    return [{ playerId: pl.playerId, parts: dayPartsOf(has, timeZone, sharedDays) }]
  })
  return { lines, bookLine, booked, spots: booked.reduce((n, b) => n + b.spots, 0), waitCount: waits.length, alreadyOn }
}

export function weeklyDoneLine(bookedLabels: string[], waitLabels: string[]): string | null {
  if (!bookedLabels.length || !waitLabels.length) return null
  return `Booked ${joinDateLabels(bookedLabels)}. On the waitlist for ${joinDateLabels(waitLabels)}, at no charge.`
}

export interface WeeklyPayDate {
  sessionId: string | null
  startsAt: string | null
  endsAt: string | null
  priceCents: number
  feeCents: number
  chargeAt: string | null | undefined
  status: string
}

export interface WeeklyPayPlayer {
  playerId: string | null
  name: string | null
  dates: WeeklyPayDate[]
}

export interface WeeklyPayRow {
  left: string
  right: string
}

function namesLine(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function weeklyPayRows(
  players: WeeklyPayPlayer[],
  pickedIds: string[],
  childFirst: (playerId: string | null) => string | null,
  card: boolean,
  windowHours: number,
  timeZone: string,
): WeeklyPayRow[] {
  const span = cancelSpan(windowHours)
  const mine = players.filter((p) => p.playerId != null && pickedIds.includes(p.playerId))
  const byDate = new Map<string, { startsAt: string | null; endsAt: string | null; book: { priceCents: number; feeCents: number; chargeAt: string | null | undefined; playerId: string | null }[]; wait: boolean }>()
  for (const p of mine) {
    for (const d of p.dates) {
      const key = d.sessionId ?? d.startsAt ?? ''
      if (!key) continue
      const row = byDate.get(key) ?? { startsAt: d.startsAt, endsAt: d.endsAt, book: [], wait: false }
      if (d.status === 'book') row.book.push({ priceCents: d.priceCents, feeCents: d.feeCents, chargeAt: d.chargeAt, playerId: p.playerId })
      else if (d.status === 'wait') row.wait = true
      byDate.set(key, row)
    }
  }
  const dayCount = new Map<string, number>()
  for (const row of byDate.values()) {
    if (!row.startsAt) continue
    const day = localDateOf(row.startsAt, timeZone)
    dayCount.set(day, (dayCount.get(day) ?? 0) + 1)
  }
  const rows: (WeeklyPayRow & { at: string })[] = []
  for (const row of byDate.values()) {
    if (!row.startsAt) continue
    let left = formatDateTime(row.startsAt, timeZone, { hour: undefined, minute: undefined })
    if ((dayCount.get(localDateOf(row.startsAt, timeZone)) ?? 0) > 1) left += ` · ${row.endsAt ? timeRangeBetween(row.startsAt, row.endsAt, timeZone) : compactTime(row.startsAt, timeZone)}`
    if (row.book.length) {
      const names = row.book.length < pickedIds.length ? namesLine(row.book.map((b) => childFirst(b.playerId)).filter((n): n is string => Boolean(n))) : ''
      const now = card && row.book.some((b) => b.chargeAt === null)
      const label = `${left}${names ? ` · ${names}` : ''}${now ? `, less than ${span} away` : ''}`
      if (card) {
        const total = row.book.reduce((n, b) => n + b.priceCents + b.feeCents, 0)
        const chargeAt = row.book.map((b) => b.chargeAt).filter((c): c is string => c != null).sort()[0] ?? null
        rows.push({ left: label, right: chargeAt ? `${formatMoney(total)} on ${atDateTime(chargeAt, timeZone)}` : `${formatMoney(total)} now`, at: row.startsAt })
      } else {
        const total = row.book.reduce((n, b) => n + b.priceCents, 0)
        rows.push({ left: label, right: formatMoney(total), at: row.startsAt })
      }
    }
    if (row.wait) rows.push({ left: 'Waitlist', right: `${shortMonthDay(row.startsAt, timeZone)} · no charge`, at: row.startsAt })
  }
  return rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.left === 'Waitlist' ? 1 : -1)).map(({ left, right }) => ({ left, right }))
}

export interface WeeklyDatePrice {
  startsAt: string
  priceCents: number
}

function lateFeeList(datePrices: WeeklyDatePrice[], lateFeePct: number, timeZone: string): string | null {
  const fees = datePrices.map((d) => ({ label: shortMonthDay(d.startsAt, timeZone), fee: Math.round((d.priceCents * lateFeePct) / 100) }))
  if (new Set(datePrices.map((d) => d.priceCents)).size < 2) return null
  const items = fees.map((f) => `${formatMoney(f.fee)} for ${f.label}`)
  const list = items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
  const kind = lateFeePct === 100 ? 'the full price' : lateFeePct === 50 ? 'half its price' : `${lateFeePct}% of its price`
  return `the late fee is ${kind}: ${list}`
}

export function weeklyCardSentence(input: { windowHours: number; priceCents: number; lateFeePct: number; firstNear: boolean; playerCount: number; datePrices?: WeeklyDatePrice[]; timeZone?: string }): string {
  if (input.windowHours <= 0 || input.lateFeePct <= 0) return 'Every lesson is free to cancel until it starts. Your card is charged once per lesson, as listed above.'
  const span = cancelSpan(input.windowHours)
  const lateFee = Math.round((input.priceCents * input.lateFeePct) / 100)
  const qual = input.lateFeePct === 100 ? ', the full price' : input.lateFeePct === 50 ? ', half the price' : ''
  const each = input.playerCount > 1 ? ', for each player' : ''
  const perDate = input.datePrices && input.timeZone ? lateFeeList(input.datePrices, input.lateFeePct, input.timeZone) : null
  const late = perDate
    ? `If you cancel a lesson later, ${perDate}. Its card fee isn’t given back.`
    : `If you cancel a lesson later, the late fee is ${formatMoney(lateFee)}${qual}${each}. Its card fee isn’t given back.`
  if (input.firstNear) {
    return `The first lesson is less than ${span} away, so it can’t be cancelled for free and is charged now. ` +
      `The others are free to cancel until ${span} before. That is when your card is charged for them. ${late}`
  }
  return `Each lesson is free to cancel until ${span} before. That is when your card is charged for it. ${late}`
}

export function weeklyOutsideSentence(input: { windowHours: number; priceCents: number; lateFeePct: number; coachFirst: string; playerCount: number; firstNear?: boolean; datePrices?: WeeklyDatePrice[]; timeZone?: string }): string {
  if (input.windowHours <= 0 || input.lateFeePct <= 0) return `Every lesson is free to cancel until it starts. Cancel by then and ${input.coachFirst} pays you back.`
  const span = cancelSpan(input.windowHours)
  const lateFee = Math.round((input.priceCents * input.lateFeePct) / 100)
  const qual = input.lateFeePct === 100 ? ', the full price' : input.lateFeePct === 50 ? ', half the price' : ''
  const each = input.playerCount > 1 ? ', for each player' : ''
  const perDate = input.datePrices && input.timeZone ? lateFeeList(input.datePrices, input.lateFeePct, input.timeZone) : null
  const late = perDate
    ? `If you cancel a lesson later, ${perDate}.`
    : `If you cancel a lesson later, the late fee is ${formatMoney(lateFee)}${qual}${each}.`
  if (input.firstNear) {
    return `The first lesson is less than ${span} away, so it can’t be cancelled for free. ` +
      `The others are free to cancel until ${span} before. Cancel by then and ${input.coachFirst} pays you back. ${late}`
  }
  return `Each lesson is free to cancel until ${span} before. Cancel by then and ${input.coachFirst} pays you back. ${late}`
}

export function weeklyCashSentence(input: { windowHours: number; priceCents: number; lateFeePct: number; playerCount: number; firstNear?: boolean; datePrices?: WeeklyDatePrice[]; timeZone?: string }): string {
  if (input.windowHours <= 0 || input.lateFeePct <= 0) return 'Every lesson is free to cancel until it starts.'
  const span = cancelSpan(input.windowHours)
  const lateFee = Math.round((input.priceCents * input.lateFeePct) / 100)
  const qual = input.lateFeePct === 100 ? ', the full price' : input.lateFeePct === 50 ? ', half the price' : ''
  const each = input.playerCount > 1 ? ', for each player' : ''
  const perDate = input.datePrices && input.timeZone ? lateFeeList(input.datePrices, input.lateFeePct, input.timeZone) : null
  const late = perDate
    ? `If you cancel a lesson later, ${perDate}.`
    : `If you cancel a lesson later, the late fee is ${formatMoney(lateFee)}${qual}${each}.`
  if (input.firstNear) {
    return `The first lesson is less than ${span} away, so it can’t be cancelled for free. ` +
      `The others are free to cancel until ${span} before. ${late}`
  }
  return `Each lesson is free to cancel until ${span} before. ${late}`
}

export function capacityNoticeOf(spotsLeft: number): string {
  if (spotsLeft <= 0) return 'The last spot was just taken. Nothing was booked or charged.'
  if (spotsLeft === 1) return 'Only 1 spot is left. Nothing was booked or charged.'
  return `Only ${spotsLeft} spots are left. Nothing was booked or charged.`
}

export function quoteShortOf(players: { status: string }[] | null | undefined): boolean {
  return (players ?? []).some((p) => p.status === 'full')
}

export function titleAges(ageMin: number | null, ageMax: number | null): string {
  if (ageMin != null && ageMax != null) return ` (${ageMin}–${ageMax})`
  if (ageMin != null) return ` (${ageMin}+)`
  if (ageMax != null) return ` (up to ${ageMax})`
  return ''
}

export function titleWithAges(title: string, ageMin: number | null, ageMax: number | null): string {
  if (/\((\d+\s*[–-]\s*\d+|\d+\+|up to \d+)\)\s*$/.test(title)) return title
  return `${title}${titleAges(ageMin, ageMax)}`
}

export function seriesPatternLine(weekdays: number[], startTime: string | null, startsAt: string | Date, endsAt: string | Date, timeZone: string): string {
  const minutes = Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000)
  const range = startTime ? timeRangeLabel(startTime, minutes) : timeRangeBetween(startsAt, endsAt, timeZone)
  const days = weekdays.filter((w) => w >= 0 && w < 7)
  if (days.length === 1) return `${SERIES_WEEKDAYS[days[0]]}s ${range}`
  if (days.length > 1) {
    const shorts = days.map((w) => SERIES_WEEKDAYS[w].slice(0, 3))
    return `${shorts.slice(0, -1).join(', ')} and ${shorts[shorts.length - 1]} ${range}`
  }
  return `${longDay(startsAt, timeZone)} ${range}`
}

export function whoInLine(firsts: string[]): string {
  if (firsts.length <= 1) return `${firsts[0] ?? ''} is in`
  const head = firsts.slice(0, -1).join(', ')
  return `${head} and ${firsts[firsts.length - 1]} are in`
}
