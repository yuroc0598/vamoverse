import { DEFAULT_TIME_ZONE, formatOccurrence, formatTime, todayIn } from '@/lib/time'
import { chargeOnAccept, lessonNoun } from '@/lib/move-format'
import { TO_PAY_COPY } from '@/lib/format'
import { moveCoachAnswer, moveFirstName, movePendingPlayers, type MoveCard, type MoveDate } from '@/lib/move-card'

export type MoveBandTone = 'waiting' | 'changed' | 'stays' | 'replaced'
export type MoveAnswerTone = 'waiting' | 'yes' | 'no' | 'off'

export interface MoveBand {
  tone: MoveBandTone
  icon: 'clock' | 'pin'
  text: string
}

export interface MoveAnswerLine {
  tone: MoveAnswerTone
  title: string
  detail: string | null
}

export type MoveButtonKey = 'accept' | 'decline' | 'answerEach' | 'reviewDates' | 'ok' | 'cantMakeIt' | 'viewLesson' | 'viewClass'

export interface MoveButton {
  key: MoveButtonKey
  label: string
  primary: boolean
}

export interface MoveDateView {
  title: string
  kind: MoveDate['kind']
  sameDay: boolean
  dayText: string | null
  oldText: string | null
  newText: string | null
  plainText: string
  oldDayText: string | null
  newDayText: string | null
  plainTime: string | null
  timeChanged: boolean
  oldPlace: string
  newPlace: string
  placeChanged: boolean
  stayed: boolean
  moved: boolean
  cancelled: boolean
}

export interface MoveCardView {
  band: MoveBand
  title: string
  dates: MoveDateView[]
  sameChangeLine: string | null
  answers: MoveAnswerLine[]
  note: string | null
  buttons: MoveButton[]
  showTerms: boolean
}

export interface MoveViewer {
  isCoach: boolean
  timeZone?: string
}

export interface MoveCardCtx {
  group?: boolean
  peerName?: string | null
  peerUserId?: string | null
}

const KIND_WORD: Record<MoveDate['kind'], string> = { lesson: 'private lesson', group: 'group lesson', hitting: 'paid hitting', camp: 'camp', tournament: 'tournament' }

export function moveMomentAt(value: string): Date {
  return new Date(value)
}

const civilDay = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

const dayShort = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(at)

const timeOnly = (at: Date, timeZone: string): string => formatTime(at, timeZone).replace(':00 ', ' ')

function timeRange(from: Date, to: Date, timeZone: string): string {
  const start = timeOnly(from, timeZone)
  const end = timeOnly(to, timeZone)
  const [startHead, startTail] = start.split(' ')
  const endTail = end.split(' ')[1]
  if (startTail && startTail === endTail) return `${startHead}–${end}`
  return `${start}–${end}`
}

export function moveDateHeadline(day: MoveDate, which: 'old' | 'new'): string | null {
  const moment = which === 'old' ? day.old : day.new
  const time = formatOccurrence(moveMomentAt(moment.startsAt), moveMomentAt(moment.endsAt), day.timezone)
  const placeOnly = day.changes.length === 1 && day.changes[0] === 'place'
  const both = day.changes.includes('time') && day.changes.includes('place')
  const place = (which === 'old' ? day.oldPlace : day.newPlace) || moment.place
  if (placeOnly) return place || time
  if (both && place) return time ? `${time} · ${place}` : place
  return time
}

export function moveDateView(day: MoveDate, stayed: boolean): MoveDateView {
  const timeChanged = day.changes.includes('time')
  const placeChanged = day.changes.includes('place')
  const oldStart = moveMomentAt(day.old.startsAt)
  const newStart = moveMomentAt(day.new.startsAt)
  const sameDay = civilDay(oldStart, day.timezone) === civilDay(newStart, day.timezone) && civilDay(oldStart, day.timezone) === civilDay(moveMomentAt(day.old.endsAt), day.timezone)
  const shown = stayed ? day.old : day.new
  const other = stayed ? day.new : day.old
  const shownStart = moveMomentAt(shown.startsAt)
  const shownEnd = moveMomentAt(shown.endsAt)
  const otherStart = moveMomentAt(other.startsAt)
  const otherEnd = moveMomentAt(other.endsAt)
  return {
    title: day.title,
    kind: day.kind,
    sameDay,
    dayText: sameDay ? dayShort(shownStart, day.timezone) : null,
    oldText: sameDay
      ? timeRange(otherStart, otherEnd, day.timezone)
      : formatOccurrence(otherStart, otherEnd, day.timezone),
    newText: sameDay
      ? timeRange(shownStart, shownEnd, day.timezone)
      : formatOccurrence(shownStart, shownEnd, day.timezone),
    plainText: sameDay
      ? `${dayShort(shownStart, day.timezone)} · ${timeRange(shownStart, shownEnd, day.timezone)}`
      : (formatOccurrence(shownStart, shownEnd, day.timezone) ?? ''),
    oldDayText: sameDay ? null : dayShort(otherStart, day.timezone),
    newDayText: sameDay ? null : dayShort(shownStart, day.timezone),
    plainTime: sameDay ? null : timeRange(shownStart, shownEnd, day.timezone),
    timeChanged,
    oldPlace: day.oldPlace || day.old.place,
    newPlace: day.newPlace || day.new.place,
    placeChanged,
    stayed,
    moved: day.state === 'moved',
    cancelled: day.state === 'cancelled',
  }
}

function dayLabelOf(day: MoveDate): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: day.timezone, month: 'short', day: 'numeric' }).format(moveMomentAt(day.new.startsAt))
}

export function moveSameLine(dates: readonly MoveDate[]): string | null {
  if (dates.length < 2) return null
  return `Same change on ${joinNames(dates.slice(1).map(dayLabelOf))}`
}

export function moveClassNoun(card: MoveCard): 'class' | 'camp day' | 'tournament' {
  const kind = card.dates[0]?.kind
  return kind === 'camp' ? 'camp day' : kind === 'tournament' ? 'tournament' : 'class'
}

export function moveTermsLine(card: MoveCard, timeZone: string, now = new Date()): string | null {
  if (card.dates.length > 0 && card.dates.every((d) => d.changes.length === 1 && d.changes[0] === 'place')) return null
  const booking = card.dates.flatMap((d) => d.bookings)[0]
  const charged = card.dates.length === 1 ? chargeOnAccept(card.askedBy, booking, 'short') : null
  if (charged) return charged
  const until = booking?.ifMoves.freeCancelUntil
  if (!until) return null
  const at = new Date(until)
  const time = timeOnly(at, timeZone)
  const thatDay = todayIn(timeZone, at)
  const today = todayIn(timeZone, now)
  const tomorrow = todayIn(timeZone, new Date(now.getTime() + 24 * 3600 * 1000))
  const dated = Date.parse(thatDay) - Date.parse(today) > 6 * 86_400_000
  const day = thatDay === today ? 'today' : thatDay === tomorrow ? 'tomorrow'
    : new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', ...(dated ? { month: 'short', day: 'numeric' } as const : {}) }).format(at)
  const head = card.kind === 'class' ? `If the ${moveClassNoun(card)} moves` : 'If you accept'
  if (at.getTime() <= now.getTime()) return `${head}: too late to cancel for free.`
  return `${head}: free to cancel until ${day}${dated ? ' at' : ''} ${time}.`
}

export function moveTermsShort(card: MoveCard, timeZone: string, now = new Date()): string | null {
  const full = moveTermsLine(card, timeZone, now)
  if (!full) return null
  return full.replace(/^If the (?:class|camp day|tournament) moves: /, '').replace(/^If you accept: /, '').replace(/^free/, 'Free')
}

export function moveAnswerByLine(answerBy: string, timeZone: string, now = new Date(), style: 'card' | 'todo' = 'card'): { text: string; urgent: boolean } {
  const at = new Date(answerBy)
  const due = at.getTime() - now.getTime()
  const urgent = due >= 0 && due <= 24 * 3600 * 1000
  const time = timeOnly(at, timeZone)
  const thatDay = todayIn(timeZone, at)
  const today = todayIn(timeZone, now)
  const tomorrow = todayIn(timeZone, new Date(now.getTime() + 24 * 3600 * 1000))
  if (thatDay === today) return { text: `Answer by today, ${time}`, urgent }
  if (thatDay === tomorrow) return { text: `Answer by tomorrow, ${time}`, urgent }
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(at)
  return style === 'todo' ? { text: `Answer by ${day}, ${time}`, urgent } : { text: `Answer by ${day} at ${time}`, urgent }
}

export function movePayByLine(dueAt: string, timeZone: string, now = new Date()): { text: string; urgent: boolean } {
  const at = new Date(dueAt)
  const due = at.getTime() - now.getTime()
  const urgent = due >= 0 && due <= 24 * 3600 * 1000
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(at)
  return due < 0 ? { text: TO_PAY_COPY.wasDue.replace('{when}', day), urgent } : { text: TO_PAY_COPY.payBy.replace('{when}', day), urgent }
}

export function moveHeldByLine(dueAt: string, timeZone: string, now = new Date(), spot = false): { text: string; urgent: boolean } {
  const at = new Date(dueAt)
  const due = at.getTime() - now.getTime()
  const urgent = due >= 0 && due <= 24 * 3600 * 1000
  const verb = spot ? 'Spot held until' : 'Held until'
  if (spot) return { text: `${verb} ${timeOnly(at, timeZone)}`, urgent }
  const time = timeOnly(at, timeZone)
  const thatDay = todayIn(timeZone, at)
  const today = todayIn(timeZone, now)
  const tomorrow = todayIn(timeZone, new Date(now.getTime() + 24 * 3600 * 1000))
  if (thatDay === today) return { text: `${verb} today, ${time}`, urgent }
  if (thatDay === tomorrow) return { text: `${verb} tomorrow, ${time}`, urgent }
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(at)
  return { text: `${verb} ${day}, ${time}`, urgent }
}

export function trimStop(text: string): string {
  return text.endsWith('.') ? text.slice(0, -1) : text
}

export function joinNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

const possessed = (names: string[], word: string): string => `${joinNames(names)}’s ${word}`

function cardTitle(card: MoveCard, names: string[], bare: boolean): string {
  const day = card.dates[0]
  if (card.kind === 'one_on_one') {
    if (bare || names.length === 0) return day?.kind === 'hitting' ? 'Paid hitting' : 'Private lesson'
    return possessed(names, KIND_WORD[day?.kind ?? 'lesson'])
  }
  const raw = day?.title ?? KIND_WORD.group
  const word = raw.toLowerCase() === KIND_WORD[day?.kind ?? 'group'] ? KIND_WORD[day?.kind ?? 'group'] : raw
  if (bare || names.length === 0) return raw
  return possessed(names, word)
}

function saidBefore(card: MoveCard, yesNames: string[], noNames: string[]): string | null {
  if (card.players.length > 0 && card.players.every((p) => p.answer === 'cant')) return 'You cancelled'
  if (yesNames.length === 0 || yesNames.length + noNames.length < card.players.length) return null
  return noNames.length ? `You accepted for ${joinNames(yesNames)} and declined for ${joinNames(noNames)}` : 'You accepted'
}

export function moveCardView(cardIn: MoveCard, viewer: MoveViewer, now = new Date(), ctx: MoveCardCtx = {}): MoveCardView {
  const scoped = viewer.isCoach && ctx.peerUserId && cardIn.kind === 'class'
    ? cardIn.players.filter((p) => p.family?.userId === ctx.peerUserId)
    : null
  const card = scoped?.length ? { ...cardIn, players: scoped } : cardIn
  const timeZone = viewer.timeZone ?? DEFAULT_TIME_ZONE
  const youAsked = (card.askedBy === 'coach') === viewer.isCoach
  const first = card.dates[0]
  const multiDate = card.dates.length > 1
  const placeOnly = card.dates.length > 0 && card.dates.every((d) => d.changes.length === 1 && d.changes[0] === 'place')
  const bothChange = card.dates.some((d) => d.changes.includes('time') && d.changes.includes('place'))
  const what = bothChange ? 'time and place' : placeOnly ? 'place' : 'time'
  const bandIcon = placeOnly ? 'pin' : 'clock'
  const askerFirst = moveFirstName(card.askedByName)
  const noun = moveClassNoun(card)
  const viewLesson: MoveButton = { key: card.kind === 'class' ? 'viewClass' : 'viewLesson', label: card.kind === 'class' ? `View ${noun}` : first?.kind === 'hitting' ? 'View session' : 'View lesson', primary: true }
  const showNames = !(viewer.isCoach && ctx.group)
  const named = card.state === 'applied'
    ? card.players.filter((p) => p.answer === 'yes' || p.answer === 'told' || p.answer === 'seen')
    : card.players
  const ownFirsts = named.map((p) => moveFirstName(p.name))
  const title = cardTitle(card, ownFirsts, !showNames || (card.state === 'applied' && named.length === 0))
  const termsVisible = (actionable: boolean): boolean => card.state === 'open' && actionable

  if (card.state === 'replaced') {
    return {
      band: { tone: 'replaced', icon: bandIcon, text: 'Replaced by a newer change' },
      title,
      dates: [],
      sameChangeLine: null,
      answers: [{ tone: 'off', title: 'Replaced by a newer request', detail: null }],
      note: null,
      buttons: [],
      showTerms: false,
    }
  }

  if (card.state === 'ended') {
    const dates = card.dates.map((d) => moveDateView(d, true))
    const cancelled = card.dates.some((d) => d.state === 'cancelled')
    const oldHeadline = first ? moveDateHeadline(first, 'old') : null
    if (card.endReason === 'kept' && card.endedBy) {
      const who = card.endedBy.isYou ? 'You' : moveFirstName(card.endedBy.name)
      return {
        band: { tone: 'stays', icon: bandIcon, text: `The ${what} stays the same` },
        title,
        dates,
        sameChangeLine: null,
        answers: [{ tone: 'off', title: oldHeadline ? `${who} kept ${oldHeadline}` : `${who} kept the current time`, detail: null }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    if (card.endReason === 'expired') {
      return {
        band: { tone: 'stays', icon: bandIcon, text: `The ${what} stays the same` },
        title,
        dates,
        sameChangeLine: null,
        answers: [{ tone: 'off', title: 'No answer in time', detail: oldHeadline ? `It stays at ${oldHeadline}.` : null }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    if (card.endReason === 'declined') {
      const who = card.endedBy ? (card.endedBy.isYou ? 'You' : moveFirstName(card.endedBy.name)) : 'You'
      const lessonCancelled = cancelled && card.kind === 'one_on_one'
      const noun = lessonNoun(first ?? { kind: 'lesson' })
      const detail = cancelled
        ? (card.kind === 'one_on_one' ? `The ${noun} is cancelled.` : `The ${first?.title ?? 'class'} was cancelled.`)
        : (oldHeadline ? `It stays at ${oldHeadline}.` : null)
      return {
        band: { tone: 'stays', icon: bandIcon, text: lessonCancelled ? `The ${noun} is cancelled` : `The ${what} stays the same` },
        title,
        dates,
        sameChangeLine: null,
        answers: [{ tone: 'no', title: `${who} declined`, detail }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    if (card.endReason === 'cancelled') {
      return {
        band: { tone: 'stays', icon: bandIcon, text: `The ${what} stays the same` },
        title,
        dates,
        sameChangeLine: null,
        answers: [{ tone: 'off', title: card.kind === 'one_on_one' ? `This ${lessonNoun(first ?? { kind: 'lesson' })} was cancelled` : `The ${first?.title ?? 'class'} was cancelled`, detail: 'Nothing changed.' }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    return {
      band: { tone: 'stays', icon: bandIcon, text: `The ${what} stays the same` },
      title,
      dates,
      sameChangeLine: null,
      answers: [{ tone: 'off', title: 'This request ended', detail: oldHeadline ? `It stays at ${oldHeadline}.` : null }],
      note: null,
      buttons: [viewLesson],
      showTerms: false,
    }
  }

  if (card.state === 'applied') {
    const movedNow = card.appliedBy === 'move_now'
    const okPlayers = card.players.filter((p) => (p.answer === 'told' || p.answer === 'pending') && p.allowed.includes('ok'))
    if (movedNow && okPlayers.length > 0) {
      const keepers = okPlayers.map((p) => moveFirstName(p.name))
      const who = keepers.length ? joinNames(keepers) : 'You'
      return {
        band: { tone: 'changed', icon: bandIcon, text: youAsked ? `You changed the ${what}` : `${askerFirst} changed the ${what}` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: null,
        answers: [],
        note: `${who} ${keepers.length === 1 ? 'keeps' : 'keep'} the ${keepers.length === 1 && card.dates.length < 2 ? 'spot' : 'spots'}. If the new ${what} doesn’t work, cancelling is free until it starts.`,
        buttons: [{ key: 'ok', label: 'OK', primary: true }, { key: 'cantMakeIt', label: 'Can’t make it', primary: false }],
        showTerms: false,
      }
    }
    if (youAsked) {
      const moved = first ? moveDateHeadline(first, 'old') : null
      if (movedNow) {
        return {
          band: { tone: 'changed', icon: bandIcon, text: `You changed the ${what}` },
          title,
          dates: card.dates.map((d) => moveDateView(d, false)),
          sameChangeLine: null,
          answers: [
            { tone: 'yes', title: moved ? `Moved from ${moved}` : 'Moved', detail: 'Everyone was told.' },
          ],
          note: null,
          buttons: [viewLesson],
          showTerms: false,
        }
      }
      const nowHeadline = first ? moveDateHeadline(first, 'new') : null
      const offNames = card.players.filter((p) => p.answer === 'no').map((p) => moveFirstName(p.name))
      const acceptedName = ctx.peerName ? moveFirstName(ctx.peerName) : joinNames(card.players.filter((p) => p.answer === 'yes').map((p) => moveFirstName(p.name)))
      const acceptedTitle = card.kind === 'class' && ctx.group
        ? (nowHeadline ? `Now ${nowHeadline}` : `The ${noun} moved`)
        : `${acceptedName} accepted`
      const acceptedDetail = card.kind === 'class' && ctx.group
        ? (offNames.length ? `${joinNames(offNames)} came off.` : null)
        : (nowHeadline ? `Now ${nowHeadline}.` : null)
      return {
        band: { tone: 'changed', icon: bandIcon, text: `The ${what} changed` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: null,
        answers: [{ tone: 'yes', title: acceptedTitle, detail: acceptedDetail }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    const yesNames = card.players.filter((p) => p.answer === 'yes').map((p) => moveFirstName(p.name))
    const noNames = card.players.filter((p) => p.answer === 'no').map((p) => moveFirstName(p.name))
    const newHeadline = first ? moveDateHeadline(first, 'new') : null
    if (movedNow && (noNames.length === 0 || noNames.length < card.players.length)) {
      const movedFrom = first ? moveDateHeadline(first, 'old') : null
      const moved = movedFrom ? `${askerFirst} moved this ${noun} from ${movedFrom}` : `${askerFirst} moved this ${noun}`
      const said = saidBefore(card, yesNames, noNames)
      return {
        band: { tone: 'changed', icon: bandIcon, text: `${askerFirst} changed the ${what}` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: null,
        answers: [said ? { tone: yesNames.length ? 'yes' : 'off', title: said, detail: `${moved}.` } : { tone: 'yes', title: moved, detail: null }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    if (card.askedBy === 'player') {
      const coach = viewer.isCoach ? 'You' : (ctx.peerName ? moveFirstName(ctx.peerName) : 'The coach')
      return {
        band: { tone: 'changed', icon: bandIcon, text: `The ${what} changed` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: null,
        answers: [{ tone: 'yes', title: `${coach} accepted`, detail: newHeadline ? `Now ${newHeadline}.` : null }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    if (noNames.length > 0 && yesNames.length === 0) {
      const off = card.kind === 'class' ? `${joinNames(noNames)} ${noNames.length === 1 ? 'is' : 'are'} off this ${noun}.` : null
      return {
        band: { tone: 'changed', icon: bandIcon, text: `The ${what} changed` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: null,
        answers: [{ tone: 'no', title: 'You declined', detail: off }],
        note: null,
        buttons: [viewLesson],
        showTerms: false,
      }
    }
    return {
      band: { tone: 'changed', icon: bandIcon, text: `The ${what} changed` },
      title,
      dates: card.dates.map((d) => moveDateView(d, false)),
      sameChangeLine: null,
      answers: [{ tone: 'yes', title: 'You accepted', detail: card.kind === 'class' && newHeadline ? `The ${noun} is now ${newHeadline}.` : newHeadline ? `Now ${newHeadline}.` : null }],
      note: null,
      buttons: [viewLesson],
      showTerms: false,
    }
  }

  const pending = movePendingPlayers(card).filter((p) => p.allowed.includes('answer'))
  const decided = card.players.filter((p) => p.answer === 'yes' || p.answer === 'no')
  const decidedYesNames = decided.filter((p) => p.answer === 'yes').map((p) => moveFirstName(p.name))
  const decidedNoNames = decided.filter((p) => p.answer === 'no').map((p) => moveFirstName(p.name))
  const decidedAnswers: MoveAnswerLine[] = !decided.length ? [] : decidedYesNames.length && decidedNoNames.length
    ? [{ tone: 'yes', title: `You accepted for ${joinNames(decidedYesNames)} and declined for ${joinNames(decidedNoNames)}`, detail: 'Waiting for others.' }]
    : decidedYesNames.length
      ? [{ tone: 'yes', title: 'You accepted', detail: 'Waiting for others.' }]
      : [{ tone: 'no', title: 'You declined', detail: 'Waiting for others.' }]
  if (moveCoachAnswer(card, viewer)) {
    return {
      band: { tone: 'waiting', icon: bandIcon, text: `${askerFirst} asks to change the ${what}` },
      title,
      dates: card.dates.map((d) => moveDateView(d, false)),
      sameChangeLine: multiDate ? moveSameLine(card.dates) : null,
      answers: [],
      note: null,
      buttons: [{ key: 'accept', label: 'Accept change', primary: true }, { key: 'decline', label: 'Decline', primary: false }],
      showTerms: termsVisible(true),
    }
  }
  const decidedYes = card.players.filter((p) => p.answer === 'yes')
  const decidedNo = card.players.filter((p) => p.answer === 'no')
  const decidedFamilies = [...new Set([...decidedYes, ...decidedNo].map((p) => (p.family ? moveFirstName(p.family.name) : null)).filter((n): n is string => n !== null))]
  const familyName = decidedFamilies.length ? joinNames(decidedFamilies) : (ctx.peerName ? moveFirstName(ctx.peerName) : joinNames(card.players.map((p) => moveFirstName(p.name))))
  if (youAsked) {
    const due = moveAnswerByLine(card.answerBy, timeZone, now)
    if (!ctx.group && (decidedYes.length > 0 || decidedNo.length > 0)) {
      const lines: MoveAnswerLine[] = []
      if (decidedYes.length > 0) {
        lines.push({ tone: 'yes', title: `${familyName} accepted`, detail: card.kind === 'class' ? `The ${noun} moves once everyone has answered.` : null })
      }
      if (decidedNo.length > 0) {
        const names = decidedNo.map((p) => moveFirstName(p.name))
        lines.push({ tone: 'no', title: `${familyName} declined`, detail: card.kind === 'class' ? `If the ${noun} moves, ${joinNames(names)} ${names.length === 1 ? 'comes' : 'come'} off.` : null })
      }
      return {
        band: { tone: 'waiting', icon: bandIcon, text: `You asked to change the ${what}` },
        title,
        dates: card.dates.map((d) => moveDateView(d, false)),
        sameChangeLine: multiDate ? moveSameLine(card.dates) : null,
        answers: lines,
        note: null,
        buttons: [viewLesson],
        showTerms: termsVisible(false),
      }
    }
    const countsLine = card.kind === 'class' && ctx.group
      ? `${card.counts.accepted} of ${card.counts.total} accepted`
      : `Waiting for ${ctx.peerName ? moveFirstName(ctx.peerName) : joinNames(pending.map((p) => moveFirstName(p.name)))}`
    const tail = card.kind === 'class' && ctx.group
      ? `${card.counts.declined > 0 ? `${card.counts.declined} declined · ` : ''}${card.counts.pending} to answer`
      : `${due.text}.`
    return {
      band: { tone: 'waiting', icon: bandIcon, text: `You asked to change the ${what}` },
      title,
      dates: card.dates.map((d) => moveDateView(d, false)),
      sameChangeLine: multiDate ? moveSameLine(card.dates) : null,
      answers: [{ tone: 'waiting', title: countsLine, detail: tail }],
      note: null,
      buttons: [viewLesson],
      showTerms: termsVisible(false),
    }
  }
  if (multiDate) {
    return {
      band: { tone: 'waiting', icon: bandIcon, text: `${askerFirst} asks to change the ${what}` },
      title,
      dates: card.dates[0] ? [moveDateView(card.dates[0], false)] : [],
      sameChangeLine: moveSameLine(card.dates),
      answers: [],
      note: null,
      buttons: [{ key: 'reviewDates', label: `Review ${card.dates.length} dates`, primary: true }],
      showTerms: termsVisible(pending.length > 0),
    }
  }
  if (pending.length >= 2) {
    return {
      band: { tone: 'waiting', icon: bandIcon, text: `${askerFirst} asks to change the ${what}` },
      title,
      dates: card.dates.map((d) => moveDateView(d, false)),
      sameChangeLine: null,
      answers: [],
      note: null,
      buttons: [{ key: 'answerEach', label: 'Answer for each child', primary: true }],
      showTerms: termsVisible(true),
    }
  }
  if (pending.length === 1) {
    return {
      band: { tone: 'waiting', icon: bandIcon, text: `${askerFirst} asks to change the ${what}` },
      title,
      dates: card.dates.map((d) => moveDateView(d, false)),
      sameChangeLine: null,
      answers: decidedAnswers,
      note: null,
      buttons: [{ key: 'accept', label: 'Accept change', primary: true }, { key: 'decline', label: 'Decline', primary: false }],
      showTerms: termsVisible(true),
    }
  }
  return {
    band: { tone: 'waiting', icon: bandIcon, text: `${askerFirst} asks to change the ${what}` },
    title,
    dates: card.dates.map((d) => moveDateView(d, false)),
    sameChangeLine: null,
    answers: decidedAnswers,
    note: null,
    buttons: [viewLesson],
    showTerms: termsVisible(false),
  }
}
