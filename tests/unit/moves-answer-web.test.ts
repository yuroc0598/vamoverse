import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MoveCard } from '@/lib/moves-api'
import { MOVE_REQUEST_COPY, answerOutcome, answerTitle, atText, backText, cancelDoneLine, cancelQuestion, dateRuleLine, deadlineLine, declineDateMoneyLine, declinedToldLine, declineExplainer, declineQuestionLines, declineTitle, familyPending, keptLine, moveClashLine, movedLine, movedWithoutLine, moveSpanLine, paidBookedLine, shortText, spanText, stayedLine, termsLine, timeRangeText, waitingLine } from '@/lib/move-format'

const section8 = {
  changeId: 'chg_1', version: 'v_a1', kind: 'class',
  askedBy: 'coach', askedByName: 'Alex Rivera', state: 'open',
  appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
  reason: { key: 'court_availability', label: 'Court availability' }, note: null,
  ifDeclined: null, answerBy: '2026-12-05T22:00:00.000Z', coachAnswer: null,
  dates: [{
    sessionId: 'ses_1', title: 'Group lesson', timezone: 'America/Los_Angeles',
    kind: 'group', changes: ['time'], state: 'open',
    old: { startsAt: '2026-12-05T22:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-05T23:00:00.000Z', endsAt: '2026-12-06T00:00:00.000Z', place: 'Fremont Tennis Center' },
    bookings: [
      { bookingId: 'bkg_noah', playerId: 'ply_noah', state: 'booked',
        ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
        back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] },
        clashes: [] },
      { bookingId: 'bkg_leo', playerId: 'ply_leo', state: 'booked',
        ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
        back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] },
        clashes: [] }] }],
  players: [
    { playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'pending', allowed: ['answer'] },
    { playerId: 'ply_leo', name: 'Leo Kim', family: null, answer: 'pending', allowed: ['answer'] }],
  counts: { accepted: 0, declined: 0, pending: 2, total: 2 },
  allowed: ['answer'],
} as unknown as MoveCard

const form = readFileSync('src/app/(public)/moves/[changeId]/answers/answers-form.tsx', 'utf8')
const answersPage = readFileSync('src/app/(public)/moves/[changeId]/answers/page.tsx', 'utf8')
const box = readFileSync('src/app/(public)/b/[id]/move-request.tsx', 'utf8')
const bookingPage = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
const bits = readFileSync('src/components/move-change.tsx', 'utf8')
const pure = readFileSync('src/lib/move-format.ts', 'utf8')

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const { MoveRequestBox } = await import('@/app/(public)/b/[id]/move-request')

describe('271 answer page from format section 8', () => {
  const placeOnly = { ...section8, dates: [{ ...section8.dates[0], changes: ['place'], new: { ...section8.dates[0].new, place: 'Central Park Courts' } }] } as unknown as MoveCard
  const both = { ...section8, dates: [{ ...section8.dates[0], changes: ['time', 'place'], new: { ...section8.dates[0].new, place: 'Central Park Courts' } }] } as unknown as MoveCard
  it('names the place when only it changes, both with · when both do', () => {    expect(answerTitle(placeOnly)).toBe('Who can make Central Park Courts?')
    expect(answerTitle(both)).toBe('Who can make Sat, Dec 5 · 3–4 PM · Central Park Courts?')
    expect(declineTitle(placeOnly.dates[0])).toBe('Can’t make Central Park Courts?')
    expect(declineExplainer({ ...section8, players: [section8.players[0]] }, placeOnly.dates[0])).toBe('If you decline and the class moves, Noah comes off this date only, at no charge. If it stays at Fremont Tennis Center, Noah keeps the spot.')
    expect(deadlineLine(placeOnly)).toBe('If any reply is missing by Sat, Dec 5 at 2 PM, the class stays at its current place.')
    expect(movedLine({ ...placeOnly, state: 'applied' })).toBe('Moved to Central Park Courts. Alex is told.')
    expect(movedLine({ ...both, state: 'applied' })).toBe('Moved to Sat, Dec 5 · 3–4 PM · Central Park Courts. Alex is told.')
    expect(stayedLine({ ...placeOnly, state: 'ended' })).toBe('The class stays at Fremont Tennis Center. Alex is told.')
  })
  it('tells a decliner the class moved without them, and a waiter that the coach was told', () => {
    expect(movedWithoutLine(['Noah'])).toBe('Declined. The class moved without Noah.')
    expect(movedWithoutLine(['Noah', 'Leo'])).toBe('Declined. The class moved without Noah and Leo.')
    expect(declinedToldLine('Alex')).toBe('Declined. Alex was told.')
    expect(answerOutcome({ ...section8, state: 'applied' }, ['Noah']).lines).toEqual(['Declined. The class moved without Noah.'])
    expect(answerOutcome({ ...section8, state: 'applied' }, []).lines).toEqual(['Moved to Sat, Dec 5 · 3–4 PM. Alex is told.'])
    expect(answerOutcome(section8, ['Noah']).lines).toEqual(['Declined. Alex was told.'])
  })
  it('says booked after paying, with the group chat for a class', () => {
    expect(paidBookedLine(['Ken'], true, 'Sam', false)).toBe('You’re booked. Sam was told.')
    expect(paidBookedLine(['Noah'], false, 'Alex', false)).toBe('Noah’s booked. Alex was told.')
    expect(paidBookedLine(['Noah', 'Leo'], false, 'Alex', false)).toBe('Noah and Leo are booked. Alex was told.')
    expect(paidBookedLine(['Ken'], true, 'Sam', true)).toBe('You’re booked. Sam was told. You’re in its group chat.')
    expect(paidBookedLine(['Noah'], false, 'Alex', true)).toBe('Noah’s booked. Alex was told. Noah is in its group chat.')
  })
  it('titles the sheet with the new time', () => {
    expect(answerTitle(section8)).toBe('Who can make Sat, Dec 5 · 3–4 PM?')
  })
  it('names the card charge the server plans, in its own words', () => {
    const said = { short: 'short', long: 'If the class moves: free to cancel until Fri, Dec 4 at 3 PM. $62.11 is charged to your card then.' }
    const booking = { ...section8.dates[0].bookings[0], ifAccepts: said, ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: '2026-12-04T23:00:00.000Z', chargedAtOnce: false } }
    const line = (askedBy: 'coach' | 'player', one = booking) => termsLine({ ...section8, askedBy }, '2026-12-04T23:00:00.000Z', 'America/Los_Angeles', null, one)
    expect(line('coach')).toBe(said.long)
    expect(line('player')).toBe('If the class moves: free to cancel until Fri 3 PM.')
    expect(line('coach', { ...booking, ifMoves: { ...booking.ifMoves, chargeAt: null as never } })).toBe('If the class moves: free to cancel until Fri 3 PM.')
  })
  it('names the free time if the class moves', () => {
    expect(termsLine(section8, '2026-12-04T23:00:00.000Z', 'America/Los_Angeles')).toBe('If the class moves: free to cancel until Fri 3 PM.')
  })
  it('explains one answer per child', () => {
    expect(declineExplainer(section8, section8.dates[0])).toBe('Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at Sat, Dec 5 · 2–3 PM, that child keeps the spot.')
    expect(declineExplainer({ ...section8, players: [section8.players[0]] }, section8.dates[0])).toBe('If you decline and the class moves, Noah comes off this date only, at no charge. If it stays at Sat, Dec 5 · 2–3 PM, Noah keeps the spot.')
  })
  it('asks the decline question with the refund before posting', () => {
    const date = section8.dates[0]
    expect(declineTitle(date)).toBe('Can’t make Sat, Dec 5 · 3–4 PM?')
    expect(declineQuestionLines('class', date, 'Noah Kim', 'ply_noah')).toEqual([
      'If the class moves, Noah comes off this date only, at no charge. $56.80 goes back to your card ($55 + $1.80 card fee).',
      'If it stays at Sat, Dec 5 · 2–3 PM, Noah keeps the spot.',
    ])
  })
  it('the chat card and the booking box share that question', () => {
    const card = readFileSync('src/components/chat/move-card.tsx', 'utf8')
    expect(card).toContain('declineQuestionLines(shown.kind, declineDate, declinePlayer.name, declinePlayer.playerId)')
    expect(card).toContain('declineTitle(declineDate)')
  })
  it('names the deadline for missing replies', () => {
    expect(deadlineLine(section8)).toBe('If any reply is missing by Sat, Dec 5 at 2 PM, the class stays at its current time.')
  })
  it('tells the family the class moved', () => {
    expect(movedLine({ ...section8, state: 'applied' })).toBe('Moved to Sat, Dec 5 · 3–4 PM. Alex is told.')
  })
  it('counts only the dates that moved', () => {
    const date = section8.dates[0]
    const moved = { ...date, state: 'moved' as const }
    const cancelled = { ...date, state: 'cancelled' as const }
    expect(movedLine({ ...section8, state: 'applied', dates: [moved, moved, moved, moved] })).toBe('Moved 4 dates. Alex is told.')
    expect(movedLine({ ...section8, state: 'applied', dates: [moved, moved, moved, cancelled] })).toBe('Moved 3 dates. Alex is told.')
    expect(movedLine({ ...section8, state: 'applied', dates: [cancelled, moved] })).toBe('Moved to Sat, Dec 5 · 3–4 PM. Alex is told.')
  })
  it('tells the family others still have to answer', () => {
    expect(waitingLine(section8)).toBe('Alex is told. Waiting for others.')
  })
  it('tells the family the class stays when everyone said no', () => {
    expect(stayedLine(section8)).toBe('The class stays at Sat, Dec 5 · 2–3 PM. Alex is told.')
  })
  it('tells the family the coach kept the time', () => {
    expect(keptLine(section8)).toBe('Alex kept Sat, Dec 5 · 2–3 PM.')
  })
  it('names the refund with price and card fee', () => {
    expect(backText(section8.dates[0].bookings[0].back, 'went')).toBe('$56.80 went back to your card ($55 + $1.80 card fee).')
    expect(backText(section8.dates[0].bookings[0].back, 'goes')).toBe('$56.80 goes back to your card ($55 + $1.80 card fee).')
  })
  it('formats times in the date timezone', () => {
    expect(atText('2026-12-05T23:00:00.000Z', 'America/Los_Angeles')).toBe('Sat, Dec 5 at 3 PM')
    expect(shortText('2026-12-04T23:00:00.000Z', 'America/Los_Angeles')).toBe('Fri 3 PM')
    expect(spanText('2026-12-05T23:00:00.000Z', '2026-12-06T00:00:00.000Z', 'America/Los_Angeles')).toBe('Sat, Dec 5 · 3–4 PM')
  })
  it('sees the family still has to answer', () => {
    expect(familyPending(section8)).toBe(true)
    expect(familyPending({ ...section8, state: 'applied' })).toBe(false)
  })
  it('maps applied, waiting and ended cards to their outcome', () => {
    expect(answerOutcome({ ...section8, state: 'applied' }).lines).toEqual(['Moved to Sat, Dec 5 · 3–4 PM. Alex is told.'])
    expect(answerOutcome(section8).lines).toEqual(['Alex is told. Waiting for others.'])
    expect(answerOutcome({ ...section8, state: 'ended', endReason: 'declined' }).lines).toEqual(['The class stays at Sat, Dec 5 · 2–3 PM. Alex is told.'])
    expect(answerOutcome({ ...section8, state: 'ended', endReason: 'kept' }).lines).toEqual(['Alex kept Sat, Dec 5 · 2–3 PM.'])
  })
})

describe('271 answer page sends and conflicts', () => {
  it('sends back the version the parent saw, once per tap', () => {
    expect(form).toContain('version: card.version')
    expect(form).toContain('newId()')
    expect(box).toContain('version: card.version')
    expect(box).toContain('newId()')
  })
  it('asks for each child before sending', () => {
    expect(form).toContain('MOVE_REQUEST_COPY.missingAnswers')
    expect(MOVE_REQUEST_COPY.missingAnswers).toBe('Answer for each child.')
  })
  it('shows the fresh card on a 409 and keeps what was picked', () => {
    expect(form).toContain("error.code === 'conflict'")
    expect(form).toContain('setCard(fresh)')
    expect(form).not.toContain('setAnswers({})')
    expect(form).toContain('MOVE_REQUEST_COPY.changed')
    expect(MOVE_REQUEST_COPY.changed).toBe('The request changed. Check it again.')
    expect(box).toContain("error.code === 'conflict'")
  })
  it('scrolls until the whole Send answers button shows', () => {
    expect(form).toContain('scrollIntoView')
    expect(form).toContain('MOVE_REQUEST_COPY.sendAnswers')
  })
  it('reads the card with the link token when one is given', () => {
    expect(answersPage).toContain('getMoveRequest')
    expect(answersPage).toContain("'X-Link-Token': token ?? null")
  })
  it('presets one answer from a card entry', () => {
    expect(answersPage).toContain('choice')
    expect(answersPage).toContain('preset')
    expect(form).toContain('preset')
  })
})

describe('271 booking page box', () => {
  it('opens the answers page for each child and answers inline for one', () => {
    expect(box).toContain('/moves/${card.changeId}/answers')
    expect(box).toContain('MOVE_REQUEST_COPY.answerForEach')
    expect(box).toContain('MOVE_REQUEST_COPY.acceptChange')
    expect(box).toContain('MOVE_REQUEST_COPY.decline')
    expect(bookingPage).toContain('<MoveRequestBox card={moveRequest}')
  })
  it('keeps Cancel available while the family has not answered', () => {
    expect(bookingPage).not.toContain('!movePending')
    expect(bookingPage).toContain('openRequest={moveRequest}')
  })
  it('says the open request ends too on the cancel question', () => {
    expect(readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')).toContain('requestEndsToo')
    expect(readFileSync('src/app/(public)/b/[id]/cancel-with-quote.tsx', 'utf8')).toContain('requestAskedBy')
  })
})

describe('271 reasons and money rules', () => {
  it('maps every reason key to its icon', () => {
    for (const key of ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other', 'new_time_doesnt_work', 'new_place_doesnt_work']) {
      expect(bits).toContain(key)
    }
    for (const icon of ['MapPinOff', 'CloudRain', 'Thermometer', 'Bandage', 'Briefcase', 'Ellipsis', 'CalendarClock', 'MapPinX']) {
      expect(bits).toContain(icon)
    }
  })
  it('never calculates money, only formats server cents', () => {
    expect(pure).toContain('formatMoney(')
    expect(pure).not.toContain('Cents +')
    expect(pure).not.toContain('Cents -')
    expect(pure).not.toContain('Cents *')
  })
  it('shows what goes back each way as the server counted it', () => {
    const page = readFileSync('src/app/(public)/b/[id]/cancel-with-quote.tsx', 'utf8')
    for (const sum of ['Cents +', 'Cents -', 'Cents *', '.reduce(']) expect(page).not.toContain(sum)
    expect(pure).toContain('money.backByWay')
    expect(page).toContain('cancelAndGetBack(money.comesBackCents)')
  })
})

describe('family UX round: answers and booking box', () => {
  const form = readFileSync('src/app/(public)/moves/[changeId]/answers/answers-form.tsx', 'utf8')
  const box = readFileSync('src/app/(public)/b/[id]/move-request.tsx', 'utf8')
  it('returns with a notice after Send, keeping the page for old links', () => {
    expect(form).toContain('router.push(returnTo)')
    expect(form).toContain('toast.success(answerOutcome(res.card, res.card.players.filter((p) => p.answer === \'no\').map((p) => firstName(p.name))).lines[0])')
    expect(form).toContain('MoveOutcome card={done}')
    expect(form).not.toContain('deadlineLine(')
  })
  it('names children and the coach by first name', () => {
    expect(form).toContain('{firstName(p.name)}')
    expect(box).toContain('firstName(card.askedByName)} wants to move')
  })
  it('answers for each child from a green button under the explainer', () => {
    expect(box).toContain('bg-green-700')
    expect(box).toContain('{declineExplainer(card, first)}')
  })
})

const date272a = {
  sessionId: 'ses_nov30', title: 'Private lesson', timezone: 'America/Los_Angeles',
  kind: 'private', changes: ['time'], state: 'open',
  old: { startsAt: '2026-11-30T17:00:00-08:00', endsAt: '2026-11-30T18:00:00-08:00', place: 'Fremont Tennis Center' },
  new: { startsAt: '2026-11-30T18:00:00-08:00', endsAt: '2026-11-30T19:00:00-08:00', place: 'Fremont Tennis Center' },
  bookings: [{ bookingId: 'bkg_1', playerId: 'ply_noah', state: 'booked',
    ifMoves: { freeCancelUntil: '2026-11-29T18:00:00-08:00', chargeAt: null, chargedAtOnce: false },
    back: { totalCents: 9000, lines: [{ way: 'coach_sends', method: 'venmo', priceCents: 9000, cardFeeCents: 0, lessons: 0 }] },
    clashes: [] }],
}
const date272b = {
  sessionId: 'ses_dec7', title: 'Private lesson', timezone: 'America/Los_Angeles',
  kind: 'private', changes: ['time'], state: 'open',
  old: { startsAt: '2026-12-07T17:00:00-08:00', endsAt: '2026-12-07T18:00:00-08:00', place: 'Fremont Tennis Center' },
  new: { startsAt: '2026-12-07T18:00:00-08:00', endsAt: '2026-12-07T19:00:00-08:00', place: 'Fremont Tennis Center' },
  bookings: [{ bookingId: 'bkg_2', playerId: 'ply_noah', state: 'booked',
    ifMoves: { freeCancelUntil: '2026-12-06T18:00:00-08:00', chargeAt: null, chargedAtOnce: false },
    back: { totalCents: 9300, lines: [{ way: 'card', method: null, priceCents: 9000, cardFeeCents: 300, lessons: 0 }] },
    clashes: [] }],
}
const card272 = {
  ...section8, kind: 'one_on_one', ifDeclined: 'cancel', answerBy: '2026-12-01T01:00:00.000Z',
  dates: [date272a, date272b],
  players: [{ playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'pending', allowed: ['answer'] }],
  counts: { accepted: 0, declined: 0, pending: 1, total: 1 },
} as unknown as MoveCard

describe('272 several dates in one request', () => {
  it('spans each date old to new with its own rule', () => {
    expect(moveSpanLine(date272a as never)).toBe('Mon, Nov 30 · 5–6 PM → 6–7 PM')
    expect(timeRangeText('2026-11-30T18:00:00-08:00', '2026-11-30T19:00:00-08:00', 'America/Los_Angeles')).toBe('6–7 PM')
    expect(dateRuleLine('2026-11-29T18:00:00-08:00', 'America/Los_Angeles', '2026-11-30')).toBe('Too late to cancel for free.')
    expect(dateRuleLine('2026-12-06T18:00:00-08:00', 'America/Los_Angeles', '2026-11-30')).toBe('Free to cancel until Sun, Dec 6 at 6 PM.')
  })
  it('says too late in the single-date rule once the time is over', () => {
    expect(termsLine({ ...card272, dates: [date272a] } as unknown as MoveCard, '2026-11-29T18:00:00-08:00', 'America/Los_Angeles', '2026-11-30')).toBe('If you accept: too late to cancel for free.')
    expect(termsLine({ ...card272, dates: [date272b] } as unknown as MoveCard, '2026-12-06T18:00:00-08:00', 'America/Los_Angeles', '2026-11-30')).toBe('If you accept: free to cancel until Sun 6 PM.')
  })
  it('covers all dates with one answer, one deadline and one decline', () => {
    expect(deadlineLine(card272)).toBe('No answer by Mon, Nov 30 at 5 PM? All 2 lessons keep their current time.')
    expect(declineExplainer(card272, date272a as never)).toBe('If you decline, all 2 lessons are cancelled. You won’t be charged. Anything already paid is refunded.')
    expect(declineExplainer({ ...card272, ifDeclined: 'keep' } as unknown as MoveCard, date272a as never)).toBe('If you decline, all 2 lessons stay as they are.')
    expect(cancelQuestion(card272, ['Noah Kim'])?.text).toBe('Alex chose to cancel if the new time doesn’t work. Declining cancels both:')
    expect(cancelQuestion({ ...card272, dates: [date272a, date272b].map((date) => ({ ...date, changes: ['place'] })) } as unknown as MoveCard, ['Noah Kim'])?.text).toBe('Alex chose to cancel if the new place doesn’t work. Declining cancels both:')
    expect(answerOutcome({ ...card272, state: 'ended', endReason: 'declined' } as unknown as MoveCard).lines).toEqual(['Declined. 2 lessons are cancelled. Alex is told.'])
    expect(answerOutcome({ ...card272, state: 'ended', endReason: 'declined', ifDeclined: 'keep' } as unknown as MoveCard).lines).toEqual(['Declined. 2 lessons stay as they are. Alex is told.'])
  })
  it('ends a stale answers page with the kept or timed-out line (196)', () => {
    expect(answerOutcome({ ...card272, state: 'ended', endReason: 'expired' } as unknown as MoveCard).lines).toEqual(['No answer in time. It stays as it is.'])
    expect(answerOutcome({ ...card272, state: 'ended', endReason: 'kept' } as unknown as MoveCard).lines).toEqual(['Alex kept Mon, Nov 30 · 5–6 PM.'])
    expect(moveClashLine('Private lesson · 1 player · Sarah Patel', '2026-12-04T10:00:00-08:00', '2026-12-04T11:00:00-08:00', 'America/Los_Angeles')).toBe('Fri, Dec 4: Private lesson · 1 player · Sarah Patel, 10–11 AM.')
  })
  it('names each date its money back in the decline question', () => {
    expect(declineDateMoneyLine({ totalCents: 0, lines: [{ way: 'prepaid', method: null, priceCents: 0, cardFeeCents: 0, lessons: 1 }] } as never, 'Alex')).toBe('1 prepaid lesson goes back.')
    expect(declineDateMoneyLine({ totalCents: 9000, lines: [{ way: 'coach_sends', method: 'venmo', priceCents: 9000, cardFeeCents: 0, lessons: 0 }] } as never, 'Alex')).toBe('Alex sends $90 back by Venmo.')
    expect(declineDateMoneyLine({ totalCents: 9300, lines: [{ way: 'card', method: null, priceCents: 9000, cardFeeCents: 300, lessons: 0 }] } as never, 'Alex')).toBe('$93 goes back to your card ($90 + $3 card fee).')
  })
  it('composes the multi box and asks the decline in the middle', () => {
    expect(box).toContain('wants to move these ')
    expect(box).toContain('One answer covers all ')
    expect(box).toContain('moveSpanLine(date)')
    expect(box).toContain('dateRuleLine(')
    expect(box).toContain('cancelQuestion(card, [single.name])?.text')
    expect(box).toContain('declineDateMoneyLine(back, firstName(card.askedByName))')
    expect(box).toContain('<QuestionDialog')
  })
  it('says what the family answered while others still have to', () => {
    const said = (answers: ('yes' | 'no')[]) => {
      const names = ['Leo Kim', 'Mia Kim']
      const players = answers.map((answer, n) => ({ ...section8.players[0], playerId: `ply_${n}`, name: names[n], answer, allowed: [] }))
      const m = renderToStaticMarkup(createElement(MoveRequestBox, { card: { ...section8, players } as unknown as MoveCard, token: null, bookingId: 'bkg_1', timeZone: 'America/Los_Angeles', nowDay: '2026-11-30' }))
      return m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    }
    expect(said(['yes'])).toBe('You accepted. Alex is told. Waiting for others.')
    expect(said(['yes', 'yes'])).toBe('You accepted. Alex is told. Waiting for others.')
    expect(said(['no'])).toBe('Declined. Alex was told.')
    expect(said(['yes', 'no'])).toBe('You accepted for Leo and declined for Mia. Waiting for others.')
    expect(said(['no', 'yes'])).toBe('You accepted for Mia and declined for Leo. Waiting for others.')
  })
  it('renders the multi box with per-date rules', () => {
    const m = renderToStaticMarkup(createElement(MoveRequestBox, { card: card272, token: null, bookingId: 'bkg_1', timeZone: 'America/Los_Angeles', nowDay: '2026-11-30' }))
    expect(m).toContain('Alex wants to move these 2 lessons')
    expect(m).toContain('Mon, Nov 30 · 5–6 PM → 6–7 PM')
    expect(m).toContain('Too late to cancel for free.')
    expect(m).toContain('Free to cancel until Sun, Dec 6 at 6 PM.')
    expect(m).toContain('One answer covers all 2 dates.')
    expect(m).toContain('If you decline, all 2 lessons are cancelled.')
    expect(m).toContain('All 2 lessons keep their current time.')
  })
  it('renders the decline line on the single-date box too', () => {
    const m = renderToStaticMarkup(createElement(MoveRequestBox, { card: { ...card272, dates: [date272b] } as unknown as MoveCard, token: null, bookingId: 'bkg_2', timeZone: 'America/Los_Angeles', nowDay: '2026-11-30' }))
    expect(m).toContain('If you decline, the lesson is cancelled.')
  })
  it('keeps each lesson on its own page after a decline', () => {
    const declined = { ...card272, state: 'ended', endReason: 'declined', ifDeclined: 'keep', players: [{ playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'no', allowed: [] }] }
    const m = renderToStaticMarkup(createElement(MoveRequestBox, { card: declined as unknown as MoveCard, token: null, bookingId: 'bkg_2', timeZone: 'America/Los_Angeles', nowDay: '2026-11-30', youPlayerId: 'ply_noah', sessionId: 'ses_dec7' }))
    expect(m).toContain('You declined. It stays at Mon, Dec 7 at 5 PM.')
  })
})

describe('shared decline-cancel question', () => {
  const card = {
    kind: 'one_on_one',
    ifDeclined: 'cancel',
    askedByName: 'Alex Rivera',
    dates: [{
      kind: 'lesson',
      timezone: 'America/Los_Angeles',
      changes: ['time'],
      old: { startsAt: '2026-12-05T22:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z' },
    }],
  }
  it('asks with the lesson, the choice and the old slot', () => {
    expect(cancelQuestion(card, ['Leo Kim'])).toEqual({
      title: 'Cancel Leo’s lesson?',
      text: 'Alex chose to cancel if the new time doesn’t work. If you decline, the lesson on Sat, Dec 5 · 2–3 PM is cancelled.',
      confirm: 'Decline and cancel lesson',
    })
  })
  it('says place when only the place moves, both when both do', () => {
    const place = { ...card, dates: [{ ...card.dates[0], changes: ['place'] }] }
    expect(cancelQuestion(place, ['Leo Kim'])?.text).toBe('Alex chose to cancel if the new place doesn’t work. If you decline, the lesson on Sat, Dec 5 · 2–3 PM is cancelled.')
    const both = { ...card, dates: [{ ...card.dates[0], changes: ['time', 'place'] }] }
    expect(cancelQuestion(both, ['Leo Kim'])?.text).toContain('the new time and place doesn’t work')
  })
  it('joins kids for one date, and counts the lessons over several', () => {
    expect(cancelQuestion(card, ['Leo Kim', 'Noah Kim'])?.title).toBe('Cancel Leo and Noah’s lesson?')
    const two = { ...card, dates: [card.dates[0], card.dates[0]] }
    expect(cancelQuestion(two, ['Leo Kim'])).toEqual({
      title: 'Decline and cancel 2 lessons?',
      text: 'Alex chose to cancel if the new time doesn’t work. Declining cancels both:',
      confirm: 'Decline and cancel 2 lessons',
    })
    const three = { ...card, dates: [card.dates[0], card.dates[0], card.dates[0]].map((date) => ({ ...date, kind: 'hitting' })) }
    expect(cancelQuestion(three, ['Leo Kim'])?.text).toBe('Alex chose to cancel if the new time doesn’t work. Declining cancels all 3:')
    expect(cancelDoneLine(three)).toBe('Declined. 3 sessions are cancelled. Alex is told.')
  })
  it('stays quiet unless one-on-one plus cancel plus a kid', () => {
    expect(cancelQuestion({ ...card, kind: 'class' }, ['Leo'])).toBeNull()
    expect(cancelQuestion({ ...card, ifDeclined: 'keep' }, ['Leo'])).toBeNull()
    expect(cancelQuestion(card, [])).toBeNull()
    expect(cancelQuestion({ ...card, dates: [] }, ['Leo'])).toBeNull()
    expect(cancelDoneLine(card)).toBe('Declined. The lesson is cancelled. Alex is told.')
    expect(cancelDoneLine({ ...card, ifDeclined: 'keep' })).toBeNull()
  })
  it('the chat sheet asks through the shared helper and toasts its line', () => {
    const view = readFileSync('src/components/chat/move-card.tsx', 'utf8')
    expect(view).toContain('cancelQuestion(shown, [declinePlayer.name])')
    expect(view).toContain('declineCancel ? declineCancel.title : declineTitle(declineDate)')
    expect(view).toContain('declineCancel ? declineCancel.confirm :')
    expect(view).toContain('cancelDoneLine(shown)')
    expect(view).toContain('declineCancel && shown.dates.length > 1')
    expect(view).toContain('declineDateMoneyLine(back, moveFormatFirstName(shown.askedByName))')
  })
})

describe('declining when the asker chose cancel', () => {
  const cancel = { ...section8, kind: 'one_on_one', ifDeclined: 'cancel', dates: [{ ...section8.dates[0], kind: 'lesson' }] } as unknown as MoveCard
  it('asks with the lesson, the choice and the old time', () => {
    expect(cancelQuestion(cancel, ['Leo'])).toEqual({
      title: 'Cancel Leo’s lesson?',
      text: 'Alex chose to cancel if the new time doesn’t work. If you decline, the lesson on Sat, Dec 5 · 2–3 PM is cancelled.',
      confirm: 'Decline and cancel lesson',
    })
  })
  it('names the place when only it changes', () => {
    const place = { ...cancel, dates: [{ ...cancel.dates[0], changes: ['place'] }] } as unknown as MoveCard
    expect(cancelQuestion(place, ['Leo'])?.text).toBe('Alex chose to cancel if the new place doesn’t work. If you decline, the lesson on Sat, Dec 5 · 2–3 PM is cancelled.')
  })
  it('names time and place when both change', () => {
    const both = { ...cancel, dates: [{ ...cancel.dates[0], changes: ['time', 'place'] }] } as unknown as MoveCard
    expect(cancelQuestion(both, ['Leo'])?.text).toBe('Alex chose to cancel if the new time and place doesn’t work. If you decline, the lesson on Sat, Dec 5 · 2–3 PM is cancelled.')
  })
  it('asks nothing with keep or in a class', () => {
    expect(cancelQuestion({ ...cancel, ifDeclined: 'keep' }, ['Leo'])).toBeNull()
    expect(cancelQuestion(section8, ['Leo'])).toBeNull()
    expect(cancelDoneLine({ ...cancel, ifDeclined: 'keep' })).toBeNull()
  })
  it('tells who is told after the cancel', () => {
    expect(answerOutcome({ ...cancel, state: 'ended', endReason: 'declined' }).lines[0]).toBe('Declined. The lesson is cancelled. Alex is told.')
    expect(form).toContain('cancelQuestion(card,')
  })
})
