import { joinNames } from './cancel-question'
import { formatMoney } from './format'
import type { CancelMoney, MoveCard, MoveDate, MovePreview, MovePreviewDate } from '@/lib/moves-api'

export const MOVE_REQUEST_COPY = {
  missingAnswers: 'Answer for each child.',
  changed: 'The request changed. Check it again.',
  sendAnswers: 'Send answers',
  answerForEach: 'Answer for each child',
  acceptChange: 'Accept change',
  decline: 'Decline',
  goBack: 'Go back',
  close: 'Close',
  reviewDates: 'Review {count} dates',
  oneAnswerCovers: 'One answer covers all {count} dates.',
  cancelTitle: 'Cancel {kid}’s {noun}?',
  cancelChose: '{coach} chose to cancel if the new {what} doesn’t work.',
  cancelIfDecline: 'If you decline, the {noun} on {when} is cancelled.',
  cancelConfirm: 'Decline and cancel {noun}',
  cancelDone: 'Declined. The {noun} is cancelled. {coach} is told.',
  cancelManyTitle: 'Decline and cancel {many}?',
  cancelManyIfDecline: 'Declining cancels {count}:',
  cancelManyDone: 'Declined. {many} are cancelled. {coach} is told.',
} as const

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function zoned(instant: string, timeZone: string): { weekday: string; month: string; day: number; hour: number; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return { weekday: p.weekday, month: MONTHS[Number(p.month) - 1], day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute) }
}

function timePart(hour: number, minute: number): string {
  const meridiem = hour < 12 ? 'AM' : 'PM'
  const h = hour % 12 === 0 ? 12 : hour % 12
  return minute === 0 ? `${h} ${meridiem}` : `${h}:${String(minute).padStart(2, '0')} ${meridiem}`
}

export function startText(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone)
  return timePart(z.hour, z.minute)
}

export function atText(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone)
  return `${z.weekday}, ${z.month} ${z.day} at ${timePart(z.hour, z.minute)}`
}

export function shortText(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone)
  return `${z.weekday} ${timePart(z.hour, z.minute)}`
}

export function ruleDayUntil(instant: string, timeZone: string, businessDay: string | null, camp: boolean): string {
  if (camp || !businessDay) return camp ? atText(instant, timeZone) : shortText(instant, timeZone)
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  const day = `${p.year}-${p.month}-${p.day}`
  const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${businessDay}T00:00:00Z`)) / 86400000)
  if (diff === 0) {
    const z = zoned(instant, timeZone)
    return `today ${timePart(z.hour, z.minute)}`
  }
  if (diff >= 1 && diff <= 6) return shortText(instant, timeZone)
  return atText(instant, timeZone)
}

export function moveClashLine(title: string, startsAt: string, endsAt: string, timeZone: string): string {
  return `${dayText(startsAt, timeZone)}: ${title}, ${timeRangeText(startsAt, endsAt, timeZone)}.`
}

export function freePast(instant: string, timeZone: string, businessDay: string): boolean {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}` < businessDay
}

export function timeRangeText(startsAt: string, endsAt: string, timeZone: string): string {
  const a = zoned(startsAt, timeZone)
  const b = zoned(endsAt, timeZone)
  const sameMeridiem = (a.hour < 12) === (b.hour < 12)
  const lead = sameMeridiem ? timePart(a.hour, a.minute).replace(/ [AP]M$/, '') : timePart(a.hour, a.minute)
  return `${lead}–${timePart(b.hour, b.minute)}`
}

export function moveSpanLine(date: MoveDate): string {
  const old = spanText(date.old.startsAt, date.old.endsAt, date.timezone)
  const a = zoned(date.old.startsAt, date.timezone)
  const c = zoned(date.new.startsAt, date.timezone)
  return a.day === c.day && a.month === c.month
    ? `${old} → ${timeRangeText(date.new.startsAt, date.new.endsAt, date.timezone)}`
    : `${old} → ${spanText(date.new.startsAt, date.new.endsAt, date.timezone)}`
}

export function dateRuleLine(freeUntil: string | null, timeZone: string, businessDay: string | null): string | null {
  if (!freeUntil) return null
  if (businessDay && freePast(freeUntil, timeZone, businessDay)) return 'Too late to cancel for free.'
  return `Free to cancel until ${atText(freeUntil, timeZone)}.`
}

export function spanText(startsAt: string, endsAt: string, timeZone: string): string {
  const a = zoned(startsAt, timeZone)
  const b = zoned(endsAt, timeZone)
  const head = `${a.weekday}, ${a.month} ${a.day}`
  if (a.day === b.day && a.month === b.month) {
    const sameMeridiem = (a.hour < 12) === (b.hour < 12)
    const lead = sameMeridiem ? timePart(a.hour, a.minute).replace(/ [AP]M$/, '') : timePart(a.hour, a.minute)
    return `${head} · ${lead}–${timePart(b.hour, b.minute)}`
  }
  return `${head} · ${timePart(a.hour, a.minute)} – ${b.weekday}, ${b.month} ${b.day} · ${timePart(b.hour, b.minute)}`
}

export function dayText(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone)
  return `${z.weekday}, ${z.month} ${z.day}`
}

export function monthDay(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone)
  return `${z.month} ${z.day}`
}

export function rangePart(startsAt: string, endsAt: string, timeZone: string): string {
  const a = zoned(startsAt, timeZone)
  const b = zoned(endsAt, timeZone)
  const sameMeridiem = (a.hour < 12) === (b.hour < 12)
  const lead = sameMeridiem ? timePart(a.hour, a.minute).replace(/ [AP]M$/, '') : timePart(a.hour, a.minute)
  return `${lead}–${timePart(b.hour, b.minute)}`
}

export function whatWhen(sessionTitle: string, kind: string, startsAt: string, endsAt: string, timeZone: string): string {
  if (kind === 'group' || kind === 'semi_private' || kind === 'camp' || kind === 'tournament') return `${sessionTitle} · ${dayText(startsAt, timeZone)} · ${rangePart(startsAt, endsAt, timeZone)}`
  return spanText(startsAt, endsAt, timeZone)
}

export function whatText(date: { changes: readonly string[] }): string {
  const time = date.changes.includes('time')
  const place = date.changes.includes('place')
  if (time && place) return 'time and place'
  if (place) return 'place'
  return 'time'
}

export interface NewOne { changes: readonly string[]; timezone: string; new: { startsAt: string; endsAt: string; place: string } }

export function newOneText(date: NewOne): string {
  const parts = [
    date.changes.includes('time') ? spanText(date.new.startsAt, date.new.endsAt, date.timezone) : null,
    date.changes.includes('place') ? date.new.place : null,
  ].filter((p): p is string => p !== null)
  return parts.length ? parts.join(' · ') : spanText(date.new.startsAt, date.new.endsAt, date.timezone)
}

export function oldOneText(date: { changes: readonly string[]; timezone: string; old: { startsAt: string; endsAt: string; place: string } }): string {
  return date.changes.includes('time') ? spanText(date.old.startsAt, date.old.endsAt, date.timezone) : date.old.place
}

export function lessonNoun(date: { kind: string }): string {
  return date.kind === 'hitting' ? 'session' : 'lesson'
}

export function answerTitle(card: MoveCard): string {
  const first = card.dates[0]
  if (card.dates.length > 1 || !first) return `Who can make the new ${first ? whatText(first) : 'time'}?`
  return `Who can make ${newOneText(first)}?`
}

export function chargeOnAccept(askedBy: string, booking: { ifMoves: { chargeAt: string | null; chargedAtOnce: boolean }; ifAccepts?: { short: string; long: string } | null } | undefined, form: 'short' | 'long'): string | null {
  if (askedBy !== 'coach' || !booking || (!booking.ifMoves.chargeAt && !booking.ifMoves.chargedAtOnce)) return null
  return booking.ifAccepts?.[form] || null
}

export function termsLine(card: MoveCard, freeUntil: string, timeZone: string, businessDay: string | null = null, booking?: MoveCard['dates'][number]['bookings'][number]): string {
  const charged = chargeOnAccept(card.askedBy, booking, 'long')
  if (charged) return charged
  const first = card.dates[0]
  const until = ruleDayUntil(freeUntil, timeZone, businessDay, first?.kind === 'camp' || first?.kind === 'tournament')
  const tail = businessDay && freePast(freeUntil, timeZone, businessDay) ? 'too late to cancel for free.' : `free to cancel until ${until}.`
  if (card.kind === 'one_on_one') return `If you accept: ${tail}`
  if (first?.kind === 'camp') return `If the camp day moves: ${tail}`
  return `If the class moves: ${tail}`
}

export function declineExplainer(card: MoveCard, date: MoveDate): string {
  const stays = oldOneText(date)
  if (card.kind === 'one_on_one') {
    if (card.ifDeclined === 'cancel') {
      const what = card.dates.length > 1 ? `all ${card.dates.length} ${lessonNoun(date)}s are` : `the ${lessonNoun(date)} is`
      return `If you decline, ${what} cancelled. You won’t be charged. Anything already paid is refunded.`
    }
    if (card.dates.length > 1) {
      return `If you decline, all ${card.dates.length} ${lessonNoun(date)}s stay as they are.`
    }
    return `If you decline, the ${lessonNoun(date)} stays at ${stays}.`
  }
  if (card.players.length > 1) return `Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at ${stays}, that child keeps the spot.`
  const who = firstName(card.players[0]?.name ?? '')
  return `If you decline and the class moves, ${who} comes off this date only, at no charge. If it stays at ${stays}, ${who} keeps the spot.`
}

export function deadlineLine(card: MoveCard): string {
  const timeZone = card.dates[0]?.timezone ?? 'America/Los_Angeles'
  const by = atText(card.answerBy, timeZone)
  const word = card.dates[0] && !card.dates[0].changes.includes('time') ? 'place' : 'time'
  if (card.kind === 'one_on_one') {
    const noun = card.dates[0] ? lessonNoun(card.dates[0]) : 'lesson'
    if (card.dates.length > 1) return `No answer by ${by}? All ${card.dates.length} ${noun}s keep their current ${word}.`
    return `No answer by ${by}? The ${noun} stays at its current ${word}.`
  }
  if (card.dates[0]?.kind === 'camp') return `If any reply is missing by ${by}, the camp day stays at its current ${word}.`
  return `If any reply is missing by ${by}, the class stays at its current ${word}.`
}

export function movedLine(card: MoveCard): string {
  const asker = firstName(card.askedByName)
  const moved = card.dates.filter((d) => d.state === 'moved')
  const dates = moved.length ? moved : card.dates
  if (dates.length > 1) return `Moved ${dates.length} dates. ${asker} is told.`
  const first = dates[0]
  if (!first) return `Moved. ${asker} is told.`
  return `Moved to ${newOneText(first)}. ${asker} is told.`
}

export function paidBookedLine(kidFirsts: string[], isSelf: boolean, coachFirst: string, isClass: boolean): string {
  const self = isSelf || kidFirsts.length === 0
  const who = kidFirsts.length > 2 ? `${kidFirsts.slice(0, -1).join(', ')} and ${kidFirsts[kidFirsts.length - 1]}` : kidFirsts.join(' and ')
  const head = self ? `You’re booked. ${coachFirst} was told.` : kidFirsts.length > 1 ? `${who} are booked. ${coachFirst} was told.` : `${who}’s booked. ${coachFirst} was told.`
  if (!isClass) return head
  return self ? `${head} You’re in its group chat.` : kidFirsts.length > 1 ? `${head} ${who} are in its group chat.` : `${head} ${who} is in its group chat.`
}

export function movedWithoutLine(names: string[]): string {
  const who = names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and ')
  return `Declined. The class moved without ${who}.`
}

export function declinedToldLine(coachFirst: string): string {
  return `Declined. ${coachFirst} was told.`
}

export function waitingLine(card: MoveCard): string {
  return `${firstName(card.askedByName)} is told. Waiting for others.`
}

export function answeredLine(card: MoveCard): string | null {
  const firsts = (answer: string) => card.players.filter((p) => p.answer === answer).map((p) => firstName(p.name))
  const [yes, no] = [firsts('yes'), firsts('no')]
  if (yes.length && no.length) return `You accepted for ${joinNames(yes)} and declined for ${joinNames(no)}. Waiting for others.`
  if (no.length) return declinedToldLine(firstName(card.askedByName))
  return yes.length ? `You accepted. ${waitingLine(card)}` : null
}

export function stayedLine(card: MoveCard): string {
  const asker = firstName(card.askedByName)
  const first = card.dates[0]
  if (!first) return `It stays as it is. ${asker} is told.`
  if (card.kind === 'one_on_one') return `Declined. It stays at ${oldOneText(first)}. ${asker} is told.`
  return `The class stays at ${oldOneText(first)}. ${asker} is told.`
}

export function keptLine(card: MoveCard): string {
  const asker = firstName(card.askedByName)
  const first = card.dates[0]
  if (!first) return `${asker} kept the current time.`
  return `${asker} kept ${oldOneText(first)}.`
}

export interface BackLike {
  totalCents: number
  lines: { way: string; method: string | null; priceCents: number; cardFeeCents: number; lessons: number }[]
}

export function backText(back: BackLike, tense: 'goes' | 'went'): string {
  const verb = tense === 'goes' ? 'goes' : 'went'
  const total = formatMoney(back.totalCents)
  if (back.lines.length > 1 && back.lines.every((line) => line.way === 'card')) return `${total} ${verb} back to your card.`
  if (back.lines.length > 1 && back.lines.every((line) => line.way === 'nothing')) return 'Nothing comes back.'
  if (back.lines.length > 1) {
    const seen = new Set<string>()
    const parts: string[] = []
    for (const line of back.lines) {
      const key = `${line.way}:${line.method ?? ''}`
      if (line.way === 'nothing' || seen.has(key)) continue
      seen.add(key)
      const same = back.lines.filter((l) => `${l.way}:${l.method ?? ''}` === key)
      const amounts = same.map((l) => l.cardFeeCents > 0 ? `${formatMoney(l.priceCents)} + ${formatMoney(l.cardFeeCents)} card fee` : formatMoney(l.priceCents)).join(' + ')
      if (line.way === 'card') parts.push(`${amounts} ${verb} back to your card.`)
      else if (line.way === 'coach_sends') parts.push(line.method ? `${amounts} is sent back by ${methodLabel(line.method)}.` : `${amounts} is sent back by the coach.`)
      else if (line.way === 'if_arrived') parts.push(`${amounts} comes back, if it arrived.`)
      else if (line.way === 'prepaid') parts.push(line.lessons === 1 ? 'One prepaid lesson goes back to your pack.' : `${line.lessons} prepaid lessons go back to your pack.`)
      else if (line.way === 'off_bill') parts.push(`${amounts} comes off your bill.`)
      else if (line.way === 'not_charged') parts.push(`The ${amounts} card charge is dropped.`)
    }
    if (parts.length) return parts.join(' ')
  }
  return back.lines.map((line) => {
    if (line.way === 'card') {
      const detail = line.cardFeeCents > 0
        ? `(${formatMoney(line.priceCents)} + ${formatMoney(line.cardFeeCents)} card fee)`
        : `(${formatMoney(line.priceCents)})`
      return `${total} ${verb} back to your card ${detail}.`
    }
    if (line.way === 'coach_sends') return line.method ? `${total} is sent back by ${methodLabel(line.method)}.` : `${total} is sent back by the coach.`
    if (line.way === 'if_arrived') return `${total} comes back, if it arrived.`
    if (line.way === 'prepaid') return line.lessons === 1 ? 'One prepaid lesson goes back to your pack.' : `${line.lessons} prepaid lessons go back to your pack.`
    if (line.way === 'off_bill') return `${total} comes off your bill.`
    if (line.way === 'not_charged') return `The ${total} card charge is dropped.`
    return 'Nothing comes back.'
  }).join(' ')
}

export function declineTitle(date: NewOne): string {
  return `Can’t make ${newOneText(date)}?`
}

export interface CancelQuestionCard {
  kind: string
  ifDeclined: string | null
  askedByName: string
  dates: { kind: string; timezone: string; changes: string[]; old: { startsAt: string; endsAt: string } }[]
}

export function cancelQuestion(card: CancelQuestionCard, kids: string[]): { title: string; text: string; confirm: string } | null {
  const first = card.dates[0]
  if (card.kind !== 'one_on_one' || card.ifDeclined !== 'cancel' || !first || kids.length === 0) return null
  const changes = first.changes
  const what = changes.includes('time') && changes.includes('place') ? 'time and place' : changes.length === 1 && changes[0] === 'place' ? 'place' : 'time'
  const coach = firstName(card.askedByName)
  const chose = MOVE_REQUEST_COPY.cancelChose.replace('{coach}', coach).replace('{what}', what)
  if (card.dates.length > 1) {
    const many = `${card.dates.length} ${lessonNoun(first)}s`
    return {
      title: MOVE_REQUEST_COPY.cancelManyTitle.replace('{many}', many),
      text: `${chose} ${MOVE_REQUEST_COPY.cancelManyIfDecline.replace('{count}', card.dates.length === 2 ? 'both' : `all ${card.dates.length}`)}`,
      confirm: MOVE_REQUEST_COPY.cancelConfirm.replace('{noun}', many),
    }
  }
  const noun = lessonNoun(first)
  const when = spanText(first.old.startsAt, first.old.endsAt, first.timezone)
  const kid = kids.map(firstName).join(' and ')
  return {
    title: MOVE_REQUEST_COPY.cancelTitle.replace('{kid}', kid).replace('{noun}', noun),
    text: `${chose} ${MOVE_REQUEST_COPY.cancelIfDecline.replace('{noun}', noun).replace('{when}', when)}`,
    confirm: MOVE_REQUEST_COPY.cancelConfirm.replace('{noun}', noun),
  }
}

export function cancelDoneLine(card: CancelQuestionCard): string | null {
  const first = card.dates[0]
  if (card.kind !== 'one_on_one' || card.ifDeclined !== 'cancel' || !first) return null
  const coach = firstName(card.askedByName)
  if (card.dates.length > 1) return MOVE_REQUEST_COPY.cancelManyDone.replace('{many}', `${card.dates.length} ${lessonNoun(first)}s`).replace('{coach}', coach)
  return MOVE_REQUEST_COPY.cancelDone.replace('{noun}', lessonNoun(first)).replace('{coach}', coach)
}

export interface DeclineQuestionDate {
  timezone: string
  changes: ('time' | 'place')[]
  old: { startsAt: string; endsAt: string; place: string }
  bookings: { playerId: string; back: BackLike }[]
}

export function declineDateMoneyLine(back: BackLike, coachFirst: string): string {
  if (back.lines.length === 1) {
    const line = back.lines[0]
    if (line.way === 'prepaid') return line.lessons === 1 ? '1 prepaid lesson goes back.' : `${line.lessons} prepaid lessons go back.`
    if (line.way === 'coach_sends') return coachSendsLine(coachFirst, back.totalCents, line.method)
  }
  return backText(back, 'goes')
}

export function declineQuestionLines(kind: string, date: DeclineQuestionDate, playerName: string, playerId: string): string[] {
  const name = firstName(playerName)
  const back = date.bookings.find((b) => b.playerId === playerId)?.back ?? date.bookings[0]?.back
  if (kind === 'one_on_one') return back ? [backText(back, 'goes')] : []
  const stays = date.changes.includes('time') ? spanText(date.old.startsAt, date.old.endsAt, date.timezone) : date.old.place
  const off = back
    ? `If the class moves, ${name} comes off this date only, at no charge. ${backText(back, 'goes')}`
    : `If the class moves, ${name} comes off this date only, at no charge.`
  return [off, `If it stays at ${stays}, ${name} keeps the spot.`]
}

export type MoveOutcomeKind = 'moved' | 'waiting' | 'stayed' | 'kept' | 'cancelled' | 'request-ended' | 'replaced'

export function moveCancelMiddle(first: MoveDate): string {
  return `The new ${whatText(first)} didn’t work, so this ${lessonNoun(first)} was cancelled.`
}

export function answerOutcome(card: MoveCard, mineNo: string[] = []): { kind: MoveOutcomeKind; lines: string[] } {
  if (card.replacedBy) return { kind: 'replaced', lines: ['This request was replaced.'] }
  if (card.state === 'applied') {
    if (card.kind === 'class' && mineNo.length) return { kind: 'moved', lines: [movedWithoutLine(mineNo)] }
    return { kind: 'moved', lines: [movedLine(card)] }
  }
  if (card.state === 'open') {
    if (mineNo.length) return { kind: 'waiting', lines: [declinedToldLine(firstName(card.askedByName))] }
    return { kind: 'waiting', lines: [waitingLine(card)] }
  }
  if (card.endReason === 'kept') return { kind: 'kept', lines: [keptLine(card)] }
  if (card.endReason === 'expired') return { kind: 'stayed', lines: [expiredBoxLine(card)] }
  if (card.endReason === 'declined') {
    const first = card.dates[0]
    if (card.kind === 'one_on_one' && card.ifDeclined === 'cancel' && first) {
      if (card.dates.length > 1) {
        return { kind: 'cancelled', lines: [cancelDoneLine(card) ?? 'Cancelled. Everyone involved was told.'] }
      }
      return { kind: 'cancelled', lines: [cancelDoneLine(card) ?? 'Cancelled. Everyone involved was told.', moveCancelMiddle(first)] }
    }
    if (card.kind === 'one_on_one' && card.ifDeclined !== 'cancel' && card.dates.length > 1 && first) {
      const noun = lessonNoun(first)
      return { kind: 'stayed', lines: [`Declined. ${card.dates.length} ${noun}s stay as they are. ${firstName(card.askedByName)} is told.`] }
    }
    return { kind: 'stayed', lines: [stayedLine(card)] }
  }
  if (card.endReason === 'cancelled') return { kind: 'request-ended', lines: ['This booking was cancelled. Nothing changed.'] }
  return { kind: 'request-ended', lines: ['The request ended.'] }
}

export function familyPending(card: MoveCard): boolean {  return card.state === 'open' && card.players.some((p) => p.answer === 'pending' && p.allowed.includes('answer'))
}

export const MOVE_CANCEL_COPY = {
  whoIsntComing: 'Who isn’t coming?',
  both: 'Both',
  back: 'Back',
  cancel: 'Cancel',
  cancelSpot: 'Cancel spot',
  cancelSpots: 'Cancel spots',
  cancelWithNoRefund: 'Cancel with no refund',
  chooseReason: 'Choose a reason first.',
  requestEndsToo: 'Your request ends too.',
  reason: 'Reason',
  addNote: 'Add a note (optional)',
  cancelled: 'Cancelled',
  requestEnded: 'This request already ended.',
} as const

export const MOVE_REASON_LABELS: Record<string, string> = {
  court_availability: 'Court availability',
  weather: 'Weather',
  sick: 'Sick',
  injury: 'Injury',
  work_school: 'Work or school',
  other: 'Other',
  new_time_doesnt_work: 'New time doesn’t work',
  new_place_doesnt_work: 'New place doesn’t work',
}

export const MOVE_REASON_ORDER = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other', 'new_time_doesnt_work', 'new_place_doesnt_work']

const GENERIC_TITLES: Record<string, string> = {
  'Group lesson': 'the group lesson',
  'Private lesson': 'the private lesson',
  'Paid hitting': 'paid hitting',
}

export function sessionPhrase(title: string): string {
  return GENERIC_TITLES[title] ?? title
}

export function cancelSpotTitle(first: string, sessionTitle: string): string {
  return `Cancel ${first}’s spot in ${sessionPhrase(sessionTitle)}?`
}

export function cancelOwnSpotTitle(sessionTitle: string): string {
  return `Cancel your spot in ${sessionTitle}?`
}

export function cancelKindTitle(kind: string): string {
  if (kind === 'hitting') return 'Cancel this paid hitting session?'
  if (kind === 'camp') return 'Cancel this camp day?'
  return 'Cancel this lesson?'
}

export function cancelKindButton(kind: string): string {
  if (kind === 'hitting') return 'Cancel session'
  if (kind === 'camp') return 'Cancel day'
  if (kind === 'group' || kind === 'semi_private' || kind === 'tournament') return 'Cancel spot'
  return 'Cancel lesson'
}

export function cancelBothTitle(firsts: string[], sessionTitle: string): string {
  return `Cancel ${firsts.join(' and ')}’s spots in ${sessionPhrase(sessionTitle)}?`
}

export function cancelCampDayFor(first: string): string {
  return `Cancel this camp day for ${first}?`
}

export function freeTermsLine(freeUntil: string, timeZone: string, back: string, businessDay: string | null = null, camp = false): string {
  return `Free to cancel until ${ruleDayUntil(freeUntil, timeZone, businessDay, camp)}. ${back}`
}

export function movedRuleLine(coachFirst: string): string {
  return `${coachFirst} moved this, so cancelling is free until it starts.`
}

export function movedTermsLine(coachFirst: string, back: string): string {
  return `${movedRuleLine(coachFirst)} ${back}`
}

export function lateRuleLine(windowHours: number | null, kind = 'private', freeUntil: string | null = null, timeZone: string | null = null): string {
  if ((kind === 'camp' || kind === 'tournament') && freeUntil && timeZone) return `Free cancelling ended ${atText(freeUntil, timeZone)}.`
  return `It’s less than ${windowHours ?? 24} hours away.`
}

export function latePrepaidLine(windowHours: number | null, kind = 'private'): string {
  const noun = kind === 'hitting' ? 'session' : 'lesson'
  return `It’s less than ${windowHours ?? 24} hours away, so cancelling now uses up this prepaid ${noun}. Nothing else is charged.`
}

export function menuRuleLine(money: CancelMoney, coachFirst: string, timeZone: string, kind: string, nowDay: string | null): string | null {
  if (money.started) return startedLine(coachFirst)
  if (money.freeBecause === 'coach_moved') return movedRuleLine(coachFirst)
  if (money.freeBecause) {
    if (!money.freeUntil) return 'Free to cancel until it starts.'
    return `Free to cancel until ${ruleDayUntil(money.freeUntil, timeZone, nowDay, kind === 'camp' || kind === 'tournament')}.`
  }
  if (money.prepaidUsed) return `It’s less than ${money.windowHours ?? 24} hours away, so cancelling now uses up this prepaid ${kind === 'hitting' ? 'session' : 'lesson'}.`
  const rule = lateRuleLine(money.windowHours, kind, money.freeUntil, timeZone)
  return money.lateFeeCents > 0 ? `${rule} ${coachFirst} charges ${formatMoney(money.lateFeeCents)} to cancel now.` : rule
}

export function notChargedLine(freeUntil: string, timeZone: string): string {
  return `Nothing was paid, and the card charge on ${atText(freeUntil, timeZone)} won’t happen.`
}

export function notChargedNoDayLine(): string {
  return 'Nothing was paid, and the card won’t be charged.'
}

export function coachSendsLine(coachFirst: string, totalCents: number, method: string | null): string {
  const total = formatMoney(totalCents)
  if (method === 'cash') return `${coachFirst} sends ${total} back in cash.`
  return `${coachFirst} sends ${total} back by ${method ? methodLabel(method) : 'Venmo'}.`
}

export function freeCancelSentence(money: CancelMoney, coachFirst: string, kind: string, timeZone: string): string {
  const line = money.back.lines[0]
  const ways = new Set(money.back.lines.map((l) => l.way))
  const way = ways.size === 1 ? line?.way : null
  if (way === 'not_charged') return money.freeBecause === 'rule' && money.freeUntil ? notChargedLine(money.freeUntil, timeZone) : notChargedNoDayLine()
  if (way === 'card') {
    if (money.back.lines.length === 1 && line && line.cardFeeCents > 0) return `${formatMoney(money.back.totalCents)} goes back to your card (${formatMoney(line.priceCents)} + ${formatMoney(line.cardFeeCents)} card fee).`
    return `${formatMoney(money.back.totalCents)} goes back to your card.`
  }
  if (way === 'coach_sends' && money.paidCents > 0) return coachSendsLine(coachFirst, money.back.totalCents, line?.method ?? null)
  if (way === 'coach_sends' && line?.method === 'cash') return 'Nothing to pay.'
  if (way === 'coach_sends') return 'You haven’t paid, so there’s nothing to refund.'
  if (way === 'prepaid') return `You get the prepaid ${kind === 'hitting' ? 'session' : 'lesson'} back.`
  if (way === 'if_arrived') return `If ${coachFirst} already has the ${formatMoney(money.reportedCents ?? line?.priceCents ?? money.paidCents)}, it comes back.`
  if (way === 'nothing') return 'You haven’t paid, so there’s nothing to refund.'
  if (way === 'off_bill' && campKind(kind)) return `${backText(money.back, 'goes')} ${leftToPayLine(money.remainingBillCents ?? 0)}`
  return backText(money.back, 'goes')
}

export function backRows(money: Pick<CancelMoney, 'backByWay'>, coachFirst: string): { way: string; label: string; cents: number }[] {
  const labels: Record<string, string> = { card: 'Back to your card', coach_sends: `${coachFirst} sends back`, if_arrived: `${coachFirst} sends back, if it arrived`, off_bill: 'Comes off your bill' }
  return money.backByWay.flatMap((part) => labels[part.way] ? [{ ...part, label: labels[part.way] }] : [])
}

export function severalWays(money: Pick<CancelMoney, 'backByWay'>): boolean {
  return (money.backByWay?.length ?? 0) > 1
}

export function campKind(kind: string): boolean {
  return kind === 'camp' || kind === 'tournament'
}

export function offBillCents(money: Pick<CancelMoney, 'back'>): number {
  return money.back.lines.filter((line) => line.way === 'off_bill').reduce((sum, line) => sum + line.priceCents, 0)
}

export function leftToPayLine(cents: number): string {
  return cents > 0 ? `${formatMoney(cents)} is left to pay.` : 'Nothing is left to pay.'
}

export function methodLabel(method: string): string {
  if (method === 'venmo') return 'Venmo'
  if (method === 'zelle') return 'Zelle'
  return 'Cash'
}

export function cancelWithFeeButton(lateFeeCents: number): string {
  return `Cancel with a ${formatMoney(lateFeeCents)} late fee`
}

export function cancelAndStillPay(lateFeeCents: number): string {
  return `Cancel and still pay ${formatMoney(lateFeeCents)}`
}

export function perChildLine(name: string, money: Pick<CancelMoney, 'back' | 'freeBecause' | 'freeUntil'>, timeZone: string, form: 'short' | 'long', businessDay: string | null = null): string {
  const free = Boolean(money.freeBecause)
  const amount = formatMoney(money.back.totalCents)
  const offBill = money.back.lines.length > 0 && money.back.lines.every((l) => l.way === 'off_bill')
  const waiting = money.back.lines.some((l) => l.way === 'if_arrived')
  const tail = offBill ? `${amount} comes off your bill.` : waiting ? `${amount} comes back, if it arrived.` : `${amount} back.`
  if (!money.freeUntil || money.freeBecause === 'coach_moved') return `${name}: ${free ? 'free until it starts' : 'free cancelling ended'} · ${tail}`
  const when = form === 'short' ? ruleDayUntil(money.freeUntil, timeZone, businessDay, false) : atText(money.freeUntil, timeZone)
  return `${name}: ${free ? `free until ${when}` : `free cancelling ended ${when}`} · ${tail}`
}

export function freeEndedLine(shownFreeUntil: string | null, freshTotalCents: number, freshPaidCents: number, timeZone: string, freshLateFeeCents = 0): string {
  const base = shownFreeUntil ? `Free cancelling ended ${atText(shownFreeUntil, timeZone)}. Nothing was cancelled.` : 'Free cancelling ended. Nothing was cancelled.'
  if (freshPaidCents > 0) return `${base} The refund is now ${formatMoney(freshTotalCents)}.`
  if (freshLateFeeCents > 0) return `${base} The late fee is now ${formatMoney(freshLateFeeCents)}.`
  return base
}

export function campBillRule(coachFirst: string, freeUntil: string, timeZone: string, feePercent: number | null, whole = false): string {
  const keeps = feePercent === 100 ? 'all' : feePercent === null || feePercent === 50 ? 'half' : `${feePercent}%`
  return `Free cancelling ended ${atText(freeUntil, timeZone)}. ${coachFirst} keeps ${keeps} of ${whole ? 'the' : 'this day’s'} price.`
}

export function whatChangedLine(freshTotalCents: number | null, shownTotalCents: number | null, started?: { noun: string; startsAt: string | null; timeZone: string } | null): string {
  const base = !started ? 'This booking changed in the meantime. Nothing was cancelled.' : started.startsAt ? `The ${started.noun} started ${atText(started.startsAt, started.timeZone)}. Nothing was cancelled.` : `The ${started.noun} has started. Nothing was cancelled.`
  if (freshTotalCents === null || shownTotalCents === null || freshTotalCents === shownTotalCents) return base
  return `${base} The refund is now ${formatMoney(freshTotalCents)}.`
}

export function afterCancelSentence(money: CancelMoney, coachFirst: string, kind: string, timeZone: string): string {
  const line = money.back.lines[0]
  const ways = new Set(money.back.lines.map((l) => l.way))
  const singleWay = ways.size === 1 ? line?.way : null
  if (money.freeBecause) {
    if (singleWay === 'card') {
      if (money.back.lines.length === 1 && line && line.cardFeeCents > 0) return `${formatMoney(money.back.totalCents)} went back to your card (${formatMoney(line.priceCents)} + ${formatMoney(line.cardFeeCents)} card fee).`
      return `${formatMoney(money.back.totalCents)} went back to your card.`
    }
    return freeCancelSentence(money, coachFirst, kind, timeZone)
  }
  if (severalWays(money)) return `Late fee ${formatMoney(money.lateFeeCents)}. ${backText(money.back, 'went')}`
  if (money.prepaidUsed) return kind === 'hitting' ? 'The prepaid session was used. Nothing else is charged.' : 'The prepaid lesson was used. Nothing else is charged.'
  if (singleWay === 'if_arrived' && line?.method) {
    const head = `Late fee ${formatMoney(money.lateFeeCents)}. If ${coachFirst} got the ${formatMoney(money.reportedCents ?? line.priceCents)},`
    return money.back.totalCents > 0 ? `${head} ${formatMoney(money.back.totalCents)} comes back by ${methodLabel(line.method)}.` : `${head} nothing comes back.`
  }
  if (money.paidCents === 0 && money.lateFeeCents > 0 && !(campKind(kind) && line?.way === 'off_bill')) return `Late fee ${formatMoney(money.lateFeeCents)}. Pay it from Money.`
  if (line?.way === 'off_bill') return `Late fee ${formatMoney(money.lateFeeCents)}. ${formatMoney(money.back.totalCents)} came off your bill.`
  if (money.back.totalCents > 0 && line?.way === 'card') {
    const head = `Late fee ${formatMoney(money.lateFeeCents)}. ${formatMoney(money.back.totalCents)} went back to your card.`
    return money.cardFeeKeptCents > 0 ? `${head} The ${formatMoney(money.cardFeeKeptCents)} card fee isn’t given back.` : head
  }
  if (money.back.totalCents > 0 && line?.way === 'coach_sends') return `Late fee ${formatMoney(money.lateFeeCents)}. ${coachSendsLine(coachFirst, money.back.totalCents, line.method)}`
  if (money.back.totalCents > 0) return `Late fee ${formatMoney(money.lateFeeCents)}. ${backText(money.back, 'went')}`
  const head = `Late fee ${formatMoney(money.lateFeeCents)}. Nothing comes back.`
  return money.cardFeeKeptCents > 0 ? `${head} The ${formatMoney(money.cardFeeKeptCents)} card fee isn’t given back.` : head
}

export function cancelledNotice(money: CancelMoney, coachFirst: string): string {
  const reported = new Set(money.back.lines.map((l) => l.way)).size === 1 && money.back.lines[0]?.way === 'if_arrived'
  if (reported) return `Cancelled. ${coachFirst} is told.`
  let middle = ''
  if (!money.freeBecause && severalWays(money)) {
    const left = money.remainingBillCents ?? 0
    middle = `${money.comesBackCents > 0 ? ` You get ${formatMoney(money.comesBackCents)} back.` : ''}${left > 0 ? ` ${leftToPayLine(left)}` : ''}`
  } else if (money.prepaidUsed) middle = ' The prepaid lesson is used.'
  else if ((money.remainingBillCents ?? 0) > 0 && (money.paidCents === 0 || offBillCents(money) > 0)) middle = ` ${leftToPayLine(money.remainingBillCents ?? 0)}`
  else if (money.paidCents === 0 && money.lateFeeCents > 0) middle = ` Still pay ${formatMoney(money.lateFeeCents)}.`
  else if (!money.freeBecause && money.back.totalCents > 0) middle = ` You get ${formatMoney(money.back.totalCents)} back.`
  else if (!money.freeBecause) middle = ' No refund.'
  return `Cancelled.${middle} ${coachFirst} is told.`
}

export interface CancelOutcome {
  late: boolean; paidCents: number; refundedCents: number; feeKeptCents: number
  method: string | null; credit: boolean; lessonsLeft: number; reportedPending: boolean; reportOpen?: boolean; kind: string
  externalPaid: boolean; priceCents: number; lateFeeCents: number
  directCents: number | null; directMethod: string | null; sentCents: number | null; sentMethod: string | null
}

export function directSendsLine(coachFirst: string, cents: number, method: string | null): string {
  return method === 'cash' || !method
    ? `${coachFirst} sends ${formatMoney(cents)} back in cash.`
    : `${coachFirst} sends ${formatMoney(cents)} back by ${methodLabel(method)}.`
}

export function directSentLine(coachFirst: string, cents: number, method: string | null): string {
  return method === 'cash' || !method
    ? `${coachFirst} sent ${formatMoney(cents)} back in cash.`
    : `${coachFirst} sent ${formatMoney(cents)} back by ${methodLabel(method)}.`
}

export function coachDirectBackLine(playerFirst: string, cents: number, method: string | null): string {
  return method === 'cash' || !method
    ? `${playerFirst} gets ${formatMoney(cents)} back in cash.`
    : `${playerFirst} gets ${formatMoney(cents)} back by ${methodLabel(method)}.`
}

export function coachReportedBackLine(reporterFirst: string, cents: number): string {
  return `If ${reporterFirst} already sent the ${formatMoney(cents)}, send it back.`
}

export function cancelOutcomeSentence(o: CancelOutcome, coachFirst: string): string | null {
  if (o.credit) return o.late
    ? o.kind === 'hitting' ? 'The prepaid session was used. Nothing else is charged.' : 'The prepaid lesson was used. Nothing else is charged.'
    : `1 prepaid lesson is back · ${o.lessonsLeft} left.`
  if (o.reportedPending && !o.late) return `If ${coachFirst} already has the payment, it comes back.`
  if (o.sentCents !== null) return directSentLine(coachFirst, o.sentCents, o.sentMethod ?? o.method)
  if (o.directCents !== null) {
    if (o.late) return null
    return directSendsLine(coachFirst, o.directCents, o.directMethod ?? o.method)
  }
  if (o.externalPaid) return 'Nothing comes back.'
  if (o.paidCents === 0) {
    if (o.reportedPending || o.late) return null
    if (o.reportOpen) return `If ${coachFirst} already has the payment, it comes back.`
    if (o.method === 'card') return notChargedNoDayLine()
    return 'Nothing is owed.'
  }
  const card = o.method === 'card'
  const method = methodLabel(o.method ?? 'cash')
  const feeLine = o.feeKeptCents > 0 ? ` The ${formatMoney(o.feeKeptCents)} card fee isn’t given back.` : ''
  if (card && o.paidCents > 0 && o.refundedCents >= o.paidCents) {
    if (o.feeKeptCents > 0) return `${formatMoney(o.refundedCents)} went back to your card (${formatMoney(o.priceCents)} + ${formatMoney(o.feeKeptCents)} card fee).`
    return `${formatMoney(o.refundedCents)} went back to your card.`
  }
  if (!o.late) {
    if (o.refundedCents === 0) return `Nothing comes back.${card ? feeLine : ''}`
    if (card) return `${formatMoney(o.refundedCents)} went back to your card.`
    return `${coachFirst} sends ${formatMoney(o.refundedCents)} back by ${method}.`
  }
  const lateHead = o.lateFeeCents > 0 ? `Late fee ${formatMoney(o.lateFeeCents)}. ` : ''
  if (o.refundedCents === 0) return `${lateHead}Nothing comes back.${card ? feeLine : ''}`
  return card ? `${lateHead}${formatMoney(o.refundedCents)} went back to your card.${feeLine}` : `${lateHead}${coachFirst} sends ${formatMoney(o.refundedCents)} back by ${method}.`
}

export function startedLine(coachFirst: string): string {
  return `It has started, so it can’t be cancelled here. Message ${coachFirst} instead.`
}

export function alreadyCancelledLine(noun: string): string {
  return `This ${noun} was already cancelled. Nothing changed.`
}

export function cancelAndGetBack(totalCents: number): string {
  return `Cancel and get ${formatMoney(totalCents)} back`
}

export function cancelledSpotsLine(cancelledFirsts: string[], remainingFirsts: string[], coachFirst: string, camp = false): string {
  if (camp && remainingFirsts.length > 0) return `${cancelledFirsts[0]}’s day cancelled.`
  if (camp) return `Both days cancelled. ${coachFirst} is told.`
  if (cancelledFirsts.length > 1 && remainingFirsts.length === 0) return `Both spots cancelled. ${coachFirst} is told.`
  const head = cancelledFirsts.length > 1 ? `${cancelledFirsts.join(' and ')}’s spots cancelled` : `${cancelledFirsts[0]}’s spot cancelled`
  if (!remainingFirsts.length) return `${head}. ${coachFirst} is told.`
  const tail = remainingFirsts.length > 1 ? `${remainingFirsts.join(' and ')} are still booked` : `${remainingFirsts[0]} is still booked`
  return `${head}. ${tail}. ${coachFirst} is told.`
}

export function staysBookedLine(first: string, you = false): string {
  return you ? 'You stay booked.' : `${first} stays booked.`
}

export function ownAcceptedLine(who: string, newSpan: string): string {
  return `${who} accepted. Now ${newSpan}.`
}

export function coachMovedFromLine(coachFirst: string, noun: string, oldSpan: string): string {
  return `${coachFirst} moved this ${noun} from ${oldSpan}.`
}

export function seesThisLine(first: string): string {
  return `${first} sees this.`
}

export function toldPlayers(card: MoveCard): string[] {
  return card.players.filter((p) => p.answer === 'told' && p.allowed.includes('ok')).map((p) => p.playerId)
}

export const MOVE_COACH_COPY = {
  move: 'Move',
  moveNow: 'Move now',
  askFirst: 'Ask first',
  updateInvite: 'Update invite',
  justDay: 'Just {day}',
  allFromThenOn: 'All from then on',
  newDay: 'New day',
  newTime: 'New time',
  where: 'Where',
  reason: 'Reason',
  addNote: 'Add a note (optional)',
  changeRequest: 'Change request',
  keepTime: 'Keep current time',
  keepPlace: 'Keep current place',
  whoAnswered: 'Who answered',
  whosBooked: 'Who’s booked',
  noAnswerYet: 'No answer yet',
  accepted: 'Accepted',
  declined: 'Declined',
  back: 'Back',
  close: 'Close',
  moveAnyway: 'Move anyway',
  askAnyway: 'Ask anyway',
  acceptChange: 'Accept change',
  decline: 'Decline',
  goBack: 'Go back',
  staleCancelled: 'This booking was cancelled. Nothing changed.',
  staleAnswered: 'This request was already answered or replaced.',
} as const

export function previewChanges(date: MovePreviewDate): ('time' | 'place')[] {
  const out: ('time' | 'place')[] = []
  if (date.old.startsAt !== date.new.startsAt || date.old.endsAt !== date.new.endsAt) out.push('time')
  if (date.old.place !== date.new.place) out.push('place')
  return out
}

export function sameChangeLine(dates: MovePreviewDate[], timeZone: string): string {
  const days = dates.map((d) => monthDay(d.old.startsAt, timeZone))
  const list = days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}` : days[0]
  return `Same change for ${days.length} dates: ${list}`
}

export function coachBookedHeading(preview: MovePreview): string {
  if (preview.onlyInvited) return 'The invite changes at once'
  if (preview.kind === 'one_on_one') return `${firstName(preview.booked.names[0] ?? '')} has to accept first`
  if (preview.booked.countAs === 'players') {
    if (preview.booked.players === 1) return `${firstName(preview.booked.names[0] ?? '')} is booked`
    if (preview.booked.players > 1) return `${preview.booked.players} players are booked`
    return ''
  }
  if (preview.booked.families === 1) return `${firstName(preview.booked.names[0] ?? '')} is booked`
  if (preview.booked.families > 1) return `${preview.booked.families} families are booked`
  if (preview.booked.players > 0) return `${preview.booked.players} players are booked`
  return ''
}

export function coachBookedSeen(preview: MovePreview, camp: boolean): string {
  if (preview.kind === 'one_on_one' || preview.onlyInvited) return `${firstName(preview.booked.names[0] ?? '')} sees this.`
  return camp ? 'Everyone in the camp sees this.' : 'Everyone in the class sees this.'
}

export function coachAskLabel(preview: MovePreview): string {
  if (preview.kind === 'one_on_one') return `Ask ${firstName(preview.booked.names[0] ?? '')}`
  if (preview.booked.countAs === 'players') {
    if (preview.booked.players === 1) return `Ask ${firstName(preview.booked.names[0] ?? '')} first`
    return `Ask ${preview.booked.players} players first`
  }
  if (preview.booked.families === 1) return `Ask ${firstName(preview.booked.names[0] ?? '')} first`
  if (preview.booked.families > 1) return `Ask ${preview.booked.families} families first`
  return `Ask ${preview.booked.players} players first`
}

export function coachSentLine(preview: MovePreview, total: number): string {
  if (preview.kind === 'one_on_one') return `Sent. Waiting for ${firstName(preview.booked.names[0] ?? '')}.`
  if (preview.booked.countAs === 'players') {
    if (preview.booked.players === 1) return `Sent to ${firstName(preview.booked.names[0] ?? '')}. 1 player to answer for.`
    return `Sent to ${preview.booked.players} players. Waiting for answers.`
  }
  if (preview.booked.families === 1) return `Sent to ${firstName(preview.booked.names[0] ?? '')}. ${total} children to answer for.`
  if (preview.booked.families > 1) return `Sent to ${preview.booked.families} families. Waiting for answers.`
  if (preview.booked.players === 1) return `Sent to ${firstName(preview.booked.names[0] ?? '')}. 1 player to answer for.`
  return `Sent to ${preview.booked.players} players. Waiting for answers.`
}

export function coachMovedNowLine(preview: MovePreview): string {
  if (preview.booked.countAs === 'players') {
    if (preview.booked.players === 1) return `Moved. ${firstName(preview.booked.names[0] ?? '')} is told.`
    if (preview.booked.players > 1) return `Moved. ${preview.booked.players} players are told.`
    return 'Moved.'
  }
  if (preview.booked.families === 1) return `Moved. ${firstName(preview.booked.names[0] ?? '')} is told.`
  if (preview.booked.families > 1) return `Moved. ${preview.booked.families} families are told.`
  if (preview.booked.players > 0) return `Moved. ${preview.booked.players} players are told.`
  return 'Moved.'
}

export function pendingHeading(card: MoveCard): string {
  if (card.kind === 'one_on_one') return `Waiting for ${firstName(card.players[0]?.name ?? card.askedByName)}`
  const parts: string[] = []
  if (card.counts.accepted > 0) parts.push(`${card.counts.accepted} of ${card.counts.total} accepted`)
  if (card.counts.declined > 0) parts.push(`${card.counts.declined} declined`)
  if (card.counts.pending > 0) parts.push(`${card.counts.pending} to answer`)
  return parts.length ? parts.join(' · ') : 'Waiting for answers'
}

export function pendingSingleText(card: MoveCard): string {
  const first = card.dates[0]
  const noun = first && first.kind === 'hitting' ? 'session' : 'lesson'
  const name = firstName(card.players[0]?.name ?? card.askedByName)
  if (!first) return card.askedBy === 'player' ? `If you decline, the ${noun} stays as it is.` : `If ${name} declines, the ${noun} stays as it is.`
  if (card.ifDeclined === 'cancel') {
    return card.askedBy === 'player'
      ? `If you decline, the ${noun} is cancelled. ${name} won’t be charged. Anything already paid is refunded.`
      : `If ${name} declines, the ${noun} is cancelled. ${name} won’t be charged. Anything already paid is refunded.`
  }
  if (card.dates.length > 1) {
    return card.askedBy === 'player'
      ? `If you decline, all ${card.dates.length} ${noun}s stay as they are.`
      : `If ${name} declines, all ${card.dates.length} ${noun}s stay as they are.`
  }
  return card.askedBy === 'player'
    ? `If you decline, the ${noun} stays at ${oldOneText(first)}.`
    : `If ${name} declines, the ${noun} stays at ${oldOneText(first)}.`
}

export function coachKeptLine(card: MoveCard): string {
  const first = card.dates[0]
  if (!first) return 'You kept the current time.'
  return `You kept ${oldOneText(first)}.`
}

export function coachCancelButton(day: string, sessionKind: string): string {
  const noun = sessionKind === 'private' ? 'lesson' : 'session'
  return `Cancel ${day} ${noun}`
}

export const MOVE_ASK_COPY = {
  reschedule: 'Reschedule',
  sameTimePlace: 'Same time, another place',
  back: 'Back',
  close: 'Close',
} as const

export function rescheduleLead(coachFirst: string): string {
  return `Pick one of ${coachFirst}’s open times, or keep the time and ask for another place. ${coachFirst} has to accept first.`
}

export function askSheetTitle(coachFirst: string, placeOnly: boolean, hitting: boolean): string {
  const noun = hitting ? 'session' : 'lesson'
  if (placeOnly) return `Ask ${coachFirst} to change the place of this ${noun}`
  return `Ask ${coachFirst} to move this ${noun}`
}

export function plannedAskCharge(at: { chargeAt: string | Date | null; chargedAtOnce?: boolean }, chargeCents: number | null): number | null {
  return at.chargeAt || at.chargedAtOnce ? chargeCents : null
}

export function askTermsLine(coachFirst: string, freeCancelUntil: string, timeZone: string, chargeCents: number | null, chargedAtOnce: boolean, businessDay: string | null = null): string {
  const until = ruleDayUntil(freeCancelUntil, timeZone, businessDay, false)
  if (chargedAtOnce) return chargeCents === null
    ? `If ${coachFirst} accepts: too late to cancel for free.`
    : `If ${coachFirst} accepts: too late to cancel for free. ${formatMoney(chargeCents)} is charged to your card right away.`
  return chargeCents === null
    ? `If ${coachFirst} accepts: free to cancel until ${until}.`
    : `If ${coachFirst} accepts: free to cancel until ${until}. ${formatMoney(chargeCents)} is charged to your card then.`
}

export function askCurrentCounts(placeOnly: boolean): string {
  if (placeOnly) return 'Until then the current place counts.'
  return 'Until then the current time counts. Both times stay on the calendar as waiting.'
}

export function askSentLine(coachFirst: string): string {
  return `Sent. Waiting for ${coachFirst}.`
}

export function ownWaitingHeading(coachFirst: string): string {
  return `Waiting for ${coachFirst}`
}

export function ownDeclineLine(coachFirst: string, noun: string, oldAt: string, ifDeclined: 'keep' | 'cancel' | null): string {
  if (ifDeclined === 'cancel') return `If ${coachFirst} declines, the ${noun} is cancelled. You won’t be charged. Anything already paid is refunded.`
  return `If ${coachFirst} declines, the ${noun} stays at ${oldAt}.`
}

export function keptOwnLine(oldAt: string, coachFirst: string): string {
  return `Kept ${oldAt}. ${coachFirst} is told.`
}

export function changeBanner(askedFor: string): string {
  return `You asked for ${askedFor}. A new request replaces it.`
}

export function coachAcceptedLine(coachFirst: string, what: string): string {
  return `${coachFirst} accepted. Now ${what}.`
}

export function ownRequestKeptLine(coachFirst: string, oldAt: string): string {
  return `${coachFirst} declined. It stays at ${oldAt}.`
}

export function keptBoxLine(card: MoveCard): string {
  if (card.dates.length !== 1) return `You kept all ${card.dates.length} dates.`
  const date = card.dates[0]
  return `You kept ${oldOneText(date)}.`
}

export function expiredBoxLine(card: MoveCard): string {
  if (card.dates.length !== 1) return 'No answer in time. It stays as it is.'
  const date = card.dates[0]
  return `No answer in time. It stays at ${oldOneText(date)}.`
}

export function keepLabel(card: MoveCard): string {
  if (card.dates.length > 1) return `Keep all ${card.dates.length} dates`
  const first = card.dates[0]
  if (first && !first.changes.includes('time') && first.changes.includes('place')) return MOVE_COACH_COPY.keepPlace
  return MOVE_COACH_COPY.keepTime
}

export function moveNowTitle(card: MoveCard, camp: boolean): string {
  if (card.dates.length > 1) return `Move all ${card.dates.length} dates now?`
  return camp ? 'Move the camp day now?' : 'Move the class now?'
}

export function moveNowPlayerLines(card: MoveCard): string[] {
  const rank = (answer: string | null): number => (answer === 'pending' || answer === null ? 0 : 1)
  return [...card.players]
    .sort((a, b) => rank(a.answer) - rank(b.answer))
    .flatMap((p) => {
      const name = firstName(p.name)
      if (p.answer === 'pending' || p.answer === null) return [`${name} hasn’t answered. ${name} keeps the spot, and cancelling is free until it starts.`]
      if (p.answer === 'no') return [`${name} declined and comes off, at no charge.`]
      return []
    })
}

export function moveNowChangedLine(before: MoveCard, fresh: MoveCard): string {
  const newly = fresh.players.filter((p) => (p.answer === 'yes' || p.answer === 'no') && before.players.find((b) => b.playerId === p.playerId)?.answer !== p.answer)
  const declined = newly.filter((p) => p.answer === 'no').map((p) => firstName(p.name))
  const head = declined.length ? `${declined.join(' and ')} declined and will come off at no charge. ` : ''
  const kept = fresh.counts.accepted > 0 ? `${fresh.counts.accepted} keep their spots. ` : ''
  return `${head}${kept}Nothing moved yet.`
}

export function coachDeclineCancelLine(playerFirst: string, noun: string): string {
  return `Declined. The ${noun} is cancelled. ${playerFirst} is told.`
}

export function coachOutcomeLines(card: MoveCard): string[] {
  const first = card.dates[0]
  const oldSpan = first ? oldOneText(first) : ''
  const newSpan = first ? newOneText(first) : ''
  const off = card.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name))
  const offLine = off.length ? `${off.join(' and ')} came off.` : ''
  if (card.askedBy === 'player') {
    if (card.coachAnswer === 'yes' || card.state === 'applied') return [`You accepted. Now ${newSpan}.`]
    if (card.coachAnswer === 'no' || card.endReason === 'declined') {
      if (card.ifDeclined === 'cancel' && first) return ['Cancelled. Everyone involved was told.', moveCancelMiddle(first)]
      return [`You declined. It stays at ${first ? oldOneText(first) : 'its current time'}.`]
    }
  }
  if (card.state === 'applied' && card.appliedBy === 'move_now') return [`Moved from ${oldSpan}. Everyone was told.`, ...(offLine ? [offLine] : [])]
  if (card.state === 'applied') {
    if (card.kind === 'class') return [`Now ${newSpan}.`, ...(offLine ? [offLine] : [])]
    const on = card.players.filter((p) => p.answer === 'yes').map((p) => firstName(p.name))
    return [`${on.length ? `${on.join(' and ')} accepted. Now ${newSpan}.` : `Now ${newSpan}.`}`, ...(offLine ? [offLine] : [])]
  }
  if (card.endReason === 'kept') return [`You kept ${oldSpan}.`]
  if (card.endReason === 'expired') return [`No answer in time. It stays at ${oldSpan}.`]
  if (card.endReason === 'declined') {
    if (card.kind === 'class') return [`No one could make the new ${first ? whatText(first) : 'time'}. The class stays at ${oldSpan}.`]
    const name = off[0] ?? (card.players[0] ? firstName(card.players[0].name) : firstName(card.askedByName))
    if (card.ifDeclined === 'cancel') return [`${name} declined. The ${first ? lessonNoun(first) : 'lesson'} is cancelled.`]
    return [`${name} declined. It stays at ${oldSpan}.`]
  }
  return ['The request ended.']
}

export function refusalLine(refusal: MovePreview['refusal'], timeZone: string): string {
  if (!refusal) return ''
  if (refusal.reason === 'same_class_overlap' && refusal.title && refusal.startsAt && refusal.endsAt) {
    return `${refusal.title} already has a session on ${spanText(refusal.startsAt, refusal.endsAt, timeZone)}. Pick another day or time.`
  }
  if (refusal.reason === 'same_camp_overlap' && refusal.startsAt && refusal.endsAt) {
    return `The camp already has a session on ${spanText(refusal.startsAt, refusal.endsAt, timeZone)}. Pick another day or time.`
  }
  if (refusal.reason === 'time_passed') return 'That time has passed. Pick another day or time.'
  if (refusal.reason === 'ends_after_midnight') return 'It would end after midnight. Pick another day or time.'
  return 'Pick another day or time.'
}
