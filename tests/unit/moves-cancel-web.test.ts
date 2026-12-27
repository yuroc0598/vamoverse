import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { CancelMoney, CancelQuote, MoveCard, MoveDate } from '@/lib/moves-api'
import { cancelQuoteFromGenerated } from '@/lib/moves-api'
import { MOVE_CANCEL_COPY, cancelOutcomeSentence, afterCancelSentence, alreadyCancelledLine, backText, cancelAndGetBack, cancelAndStillPay, cancelBothTitle, campBillRule, cancelCampDayFor, cancelKindButton, cancelKindTitle, cancelSpotTitle, cancelWithFeeButton, cancelledNotice, cancelledSpotsLine, coachDirectBackLine, coachReportedBackLine, coachSendsLine, coachMovedFromLine, directSendsLine, directSentLine, freeCancelSentence, freeEndedLine, freeTermsLine, latePrepaidLine, lateRuleLine, methodLabel, moveCancelMiddle, movedRuleLine, movedTermsLine, ruleDayUntil, notChargedLine, notChargedNoDayLine, ownAcceptedLine, perChildLine, sessionPhrase, startedLine, termsLine, staysBookedLine, whatChangedLine, whatWhen } from '@/lib/move-format'

const quote275 = {
  version: 'v_c1',
  players: [
    { playerId: 'ply_noah', name: 'Noah Kim', bookingId: 'bkg_1', money: { freeUntil: '2026-12-04T22:00:00.000Z', freeBecause: 'rule', paidCents: 5680, lateFeeCents: 0, cardFeeKeptCents: 0, prepaidUsed: false, back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] } } },
    { playerId: 'ply_leo', name: 'Leo Kim', bookingId: 'bkg_1', money: { freeUntil: '2026-12-04T22:00:00.000Z', freeBecause: 'rule', paidCents: 5680, lateFeeCents: 0, cardFeeKeptCents: 0, prepaidUsed: false, back: { totalCents: 5680, lines: [{ way: 'card', method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 }] } } },
  ],
  together: { freeUntil: '2026-12-04T22:00:00.000Z', freeBecause: 'rule', paidCents: 11360, lateFeeCents: 0, cardFeeKeptCents: 0, prepaidUsed: false, back: { totalCents: 11360, lines: [{ way: 'card', method: null, priceCents: 11000, cardFeeCents: 360, lessons: 0 }] } },
} as unknown as CancelQuote

const told268 = {
  changeId: 'chg_told', version: 'v_t1', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera', state: 'applied', appliedBy: 'move_now',
  endReason: null, endedBy: null, replacedBy: null, reason: { key: 'weather', label: 'Weather' }, note: null, ifDeclined: null,
  answerBy: '2026-12-01T23:00:00.000Z', coachAnswer: null,
  dates: [{ sessionId: 'ses_jd', title: 'Junior Development (10–14)', timezone: 'America/Los_Angeles', kind: 'group', changes: ['time'], state: 'moved',
    old: { startsAt: '2026-12-01T23:00:00.000Z', endsAt: '2026-12-02T00:30:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-02T01:00:00.000Z', endsAt: '2026-12-02T02:30:00.000Z', place: 'Fremont Tennis Center' },
    bookings: [{ bookingId: 'bkg_noah', playerId: 'ply_noah', state: 'booked',
      ifMoves: { freeCancelUntil: '2026-12-01T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
      back: { totalCents: 3636, lines: [{ way: 'card', method: null, priceCents: 3500, cardFeeCents: 136, lessons: 0 }] }, clashes: [] }] }],
  players: [{ playerId: 'ply_noah', name: 'Noah Kim', family: null, answer: 'told', allowed: ['ok', 'cant_make_it'] }],
  counts: { accepted: 5, declined: 0, pending: 1, total: 6 }, allowed: [],
} as unknown as MoveCard

const okPanel = readFileSync('src/components/move-ok.tsx', 'utf8')
const cantForm = readFileSync('src/app/(public)/moves/[changeId]/cant-make-it/cant-make-it-form.tsx', 'utf8')
const movesApi = readFileSync('src/lib/moves-api.ts', 'utf8')
const moveCardLib = readFileSync('src/lib/move-card.ts', 'utf8')
const cancelQuote = readFileSync('src/app/(public)/b/[id]/cancel-with-quote.tsx', 'utf8')
const cantMakeIt = readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')

describe('275 cancel for one of two children', () => {
  it('asks who is not coming, then the spot question', () => {
    expect(MOVE_CANCEL_COPY.whoIsntComing).toBe('Who isn’t coming?')
    expect(cancelSpotTitle('Noah', 'Group lesson')).toBe('Cancel Noah’s spot in the group lesson?')
    expect(cancelSpotTitle('Noah', 'Junior Development (10–14)')).toBe('Cancel Noah’s spot in Junior Development (10–14)?')
    expect(cancelBothTitle(['Noah', 'Leo'], 'Group lesson')).toBe('Cancel Noah and Leo’s spots in the group lesson?')
    expect(sessionPhrase('Private lesson')).toBe('the private lesson')
  })
  it('names the free time and the refund', () => {
    expect(freeTermsLine('2026-12-04T22:00:00.000Z', 'America/Los_Angeles', backText(quote275.players[0].money.back, 'goes'))).toBe('Free to cancel until Fri 2 PM. $56.80 goes back to your card ($55 + $1.80 card fee).')
    expect(backText(quote275.together!.back, 'goes')).toBe('$113.60 goes back to your card ($110 + $3.60 card fee).')
  })
  it('confirms one spot cancelled and the other still booked', () => {
    expect(cancelledSpotsLine(['Noah'], ['Leo'], 'Alex')).toBe('Noah’s spot cancelled. Leo is still booked. Alex is told.')
  })
  it('requires a reason and keeps the series cancel under it', () => {
    expect(MOVE_CANCEL_COPY.chooseReason).toBe('Choose a reason first.')
    expect(cancelQuote).toContain('reasonKey')
    expect(cancelQuote).toContain('allInSeries: true')
  })
  it('sends the quote version and keeps everything on a 409', () => {
    expect(cancelQuote).toContain('version: body.allInSeries ? initial.version : quote.version')
    expect(cancelQuote).toContain('newId()')
    expect(cancelQuote).toContain("error.code === 'conflict'")
    expect(cancelQuote).toContain('setQuote(fresh)')
    expect(cancelQuote).toContain('setChanged(')
    expect(cancelQuote).toContain('setPicked(kept.length ? kept : null)')
  })
  it('offers only the six family reasons on a plain cancel', () => {
    expect(cancelQuote).toContain('FAMILY_REASONS')
    expect(cancelQuote).not.toContain('new_time_doesnt_work')
  })
})

describe('268 OK and Can\'t make it after Move now', () => {
  it('keeps the spot on OK', () => {
    expect(staysBookedLine('Noah')).toBe('Noah stays booked.')
    expect(staysBookedLine('Maya', true)).toBe('You stay booked.')
    expect(ownAcceptedLine('You', 'Fri, Dec 11 · 4–5 PM')).toBe('You accepted. Now Fri, Dec 11 · 4–5 PM.')
    expect(coachMovedFromLine('Alex', 'class', 'Tue, Dec 1 · 4–5:30 PM')).toBe('Alex moved this class from Tue, Dec 1 · 4–5:30 PM.')
    expect(cantForm).toContain('mayComeOff(card)')
  })
  it('names the coach move and the refund on the question', () => {
    expect(movedTermsLine('Alex', backText(told268.dates[0].bookings[0].back, 'goes'))).toBe('Alex moved this, so cancelling is free until it starts. $36.36 goes back to your card ($35 + $1.36 card fee).')
  })
  it('sends the card version with the players on OK', () => {
    expect(okPanel).toContain('version: card.version')
    expect(okPanel).toContain('playerIds: [playerId]')
    expect(okPanel).toContain('newId()')
    expect(okPanel).toContain("error.code === 'conflict'")
  })
  it('prefills the fitting reason on Can\'t make it and keeps it on a 409', () => {
    expect(cantForm).toContain('new_time_doesnt_work')
    expect(cantForm).toContain('new_place_doesnt_work')
    expect(cantForm).toContain('version: card.version')
    expect(cantForm).toContain('reasonKey')
    expect(cantForm).toContain("error.code === 'conflict'")
    expect(cantForm).toContain('setCard(fresh)')
  })
})

describe('268 crash: the server sends the card itself', () => {
  it('cant-make-it reads the bare card and goes back', () => {
    expect(movesApi).toContain('export type CantMakeItMoveRequestResponses = {\n  200: MoveCard\n}')
    expect(cantForm).not.toContain('.card)')
    expect(cantForm).toContain('router.push(returnTo)')
  })
  it('ok reads the bare card', () => {
    expect(movesApi).toContain('export type OkMoveRequestResponses = {\n  200: MoveCard\n}')
    expect(okPanel).toContain('onCard(res)')
    expect(okPanel).not.toContain('res.card')
  })
  it('retracts read the bare card', () => {
    expect(movesApi).toContain('export type RetractCoachMoveRequestResponses = {\n  200: MoveCard\n}')
    expect(movesApi).toContain('export type RetractFamilyMoveRequestResponses = {\n  200: MoveCard\n}')
  })
  it('answers still read the wrapped card', () => {
    expect(movesApi).toContain('export type AnswerMoveRequestResponses = {\n  200: { card: MoveCard; movedDates: unknown }\n}')
    expect(movesApi).toContain('export type AnswerCoachMoveRequestResponses = {\n  200: { card: MoveCard }\n}')
    expect(moveCardLib).toContain('isMoveCard(record.card) ? record.card : isMoveCard(record)')
  })
})

describe('195 late cancel names the cost first', () => {
  it('uses up the prepaid lesson with nothing else charged', () => {
    expect(latePrepaidLine(24)).toBe('It’s less than 24 hours away, so cancelling now uses up this prepaid lesson. Nothing else is charged.')
    expect(latePrepaidLine(24, 'hitting')).toBe('It’s less than 24 hours away, so cancelling now uses up this prepaid session. Nothing else is charged.')
    expect(lateRuleLine(24)).toBe('It’s less than 24 hours away.')
    expect(lateRuleLine(48)).toBe('It’s less than 48 hours away.')
  })
  it('offers the refund back or no refund', () => {
    expect(cancelAndGetBack(4500)).toBe('Cancel and get $45 back')
    expect(MOVE_CANCEL_COPY.cancelWithNoRefund).toBe('Cancel with no refund')
  })
})

describe('cancel while a request waits', () => {
  it('says the request ends too', () => {
    expect(MOVE_CANCEL_COPY.requestEndsToo).toBe('Your request ends too.')
    expect(cantMakeIt).toContain('withRequestLine')
    expect(cancelQuote).toContain('requestAskedBy')
  })
})

const late274 = { freeUntil: '2026-12-01T23:00:00.000Z', freeBecause: null, paidCents: 9300, lateFeeCents: 4500, cardFeeKeptCents: 300, prepaidUsed: false, back: { totalCents: 4500, lines: [{ way: 'card', method: null, priceCents: 9000, cardFeeCents: 300, lessons: 0 }] } } as unknown as CancelQuote['players'][number]['money']
const reported276 = { freeUntil: '2026-12-01T23:00:00.000Z', freeBecause: null, paidCents: 0, lateFeeCents: 4500, cardFeeKeptCents: 0, prepaidUsed: false, reportedCents: 9000, back: { totalCents: 4500, lines: [{ way: 'if_arrived', method: 'zelle', priceCents: 4500, cardFeeCents: 0, lessons: 0 }] } } as unknown as CancelQuote['players'][number]['money']
const notPaid = { freeUntil: '2026-12-01T23:00:00.000Z', freeBecause: null, paidCents: 0, lateFeeCents: 4500, cardFeeKeptCents: 0, prepaidUsed: false, back: { totalCents: 0, lines: [{ way: 'nothing', method: null, priceCents: 0, cardFeeCents: 0, lessons: 0 }] } } as unknown as CancelQuote['players'][number]['money']
const moneyOf = (over: Record<string, unknown>) => ({ freeUntil: '2026-12-01T23:00:00.000Z', freeBecause: 'rule', paidCents: 0, lateFeeCents: 0, cardFeeKeptCents: 0, prepaidUsed: false, windowHours: null, feePercent: null, started: false, remainingBillCents: null, ...over }) as unknown as CancelQuote['players'][number]['money']

describe('cancel question table (pay.md)', () => {
  it('titles by kind and names what and when', () => {
    expect(cancelKindTitle('private')).toBe('Cancel this lesson?')
    expect(cancelKindTitle('hitting')).toBe('Cancel this paid hitting session?')
    expect(cancelKindButton('group')).toBe('Cancel spot')
    expect(cancelKindButton('private')).toBe('Cancel lesson')
    expect(cancelKindButton('hitting')).toBe('Cancel session')
    expect(whatWhen('Junior Development (10–14)', 'group', '2026-12-02T00:00:00.000Z', '2026-12-02T01:30:00.000Z', 'America/Los_Angeles')).toBe('Junior Development (10–14) · Tue, Dec 1 · 4–5:30 PM')
    expect(whatWhen('Lesson', 'private', '2026-12-01T23:00:00.000Z', '2026-12-02T00:00:00.000Z', 'America/Los_Angeles')).toBe('Tue, Dec 1 · 3–4 PM')
    expect(cancelQuote).toContain('whatWhen(')
  })
  it('says the planned charge will not happen', () => {
    expect(notChargedLine('2026-12-01T23:00:00.000Z', 'America/Los_Angeles')).toBe('Nothing was paid, and the card charge on Tue, Dec 1 at 3 PM won’t happen.')
  })
  it('buttons the late cases by result', () => {
    expect(cancelWithFeeButton(4500)).toBe('Cancel with a $45 late fee')
    expect(cancelAndStillPay(4500)).toBe('Cancel and still pay $45')
    expect(methodLabel('zelle')).toBe('Zelle')
  })
  it('lines each child when both cancel', () => {
    const child = (freeBecause: 'rule' | 'coach_moved' | null, freeUntil: string | null, way: 'card' | 'off_bill', cents: number) =>
      ({ freeBecause, freeUntil, back: { totalCents: cents, lines: [{ way, method: null, priceCents: cents, cardFeeCents: 0 }] } }) as unknown as CancelMoney
    const zone = 'America/Los_Angeles'
    expect(perChildLine('Noah', child('rule', '2026-12-16T17:00:00.000Z', 'card', 7731), zone, 'long')).toBe('Noah: free until Wed, Dec 16 at 9 AM · $77.31 back.')
    expect(perChildLine('Leo', child(null, '2026-12-14T17:00:00.000Z', 'card', 3750), zone, 'long')).toBe('Leo: free cancelling ended Mon, Dec 14 at 9 AM · $37.50 back.')
    expect(perChildLine('Noah', child('rule', '2026-12-04T22:00:00.000Z', 'card', 5680), zone, 'short')).toBe('Noah: free until Fri 2 PM · $56.80 back.')
    expect(perChildLine('Leo', child(null, '2026-12-14T17:00:00.000Z', 'off_bill', 3750), zone, 'long')).toBe('Leo: free cancelling ended Mon, Dec 14 at 9 AM · $37.50 comes off your bill.')
    expect(perChildLine('Leo', child('coach_moved', '2026-12-14T17:00:00.000Z', 'off_bill', 7500), zone, 'long')).toBe('Leo: free until it starts · $75 comes off your bill.')
    expect(cancelCampDayFor('Noah')).toBe('Cancel this camp day for Noah?')
  })
  it('writes the after sentence per case', () => {
    expect(afterCancelSentence(late274, 'Alex', 'private', 'America/Los_Angeles')).toBe('Late fee $45. $45 went back to your card. The $3 card fee isn’t given back.')
    expect(afterCancelSentence(reported276, 'Alex', 'private', 'America/Los_Angeles')).toBe('Late fee $45. If Alex got the $90, $45 comes back by Zelle.')
    expect(afterCancelSentence(notPaid, 'Alex', 'private', 'America/Los_Angeles')).toBe('Late fee $45. Pay it from Money.')
    expect(afterCancelSentence(quote275.players[0].money, 'Alex', 'group', 'America/Los_Angeles')).toBe('$56.80 went back to your card ($55 + $1.80 card fee).')
  })
  it('shows What changed and asks again on a 409', () => {
    expect(whatChangedLine(0, 5680)).toBe('This booking changed in the meantime. Nothing was cancelled. The refund is now $0.')
    expect(whatChangedLine(5680, 5680)).toBe('This booking changed in the meantime. Nothing was cancelled.')
    expect(whatChangedLine(0, 5680, { noun: 'camp', startsAt: '2026-12-21T17:00:00.000Z', timeZone: 'America/Los_Angeles' })).toBe('The camp started Mon, Dec 21 at 9 AM. Nothing was cancelled. The refund is now $0.')
    expect(campBillRule('Alex', '2026-12-14T17:00:00.000Z', 'America/Los_Angeles', 50)).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of this day’s price.')
    expect(cancelQuote).toContain('WhatChangedBox')
    expect(cantForm).toContain('WhatChangedBox')
    expect(cancelQuote).toContain("setClosed('gone')\n          router.refresh()")
    expect(cancelQuote).toContain("setQuote(fresh)")
    expect(cancelQuote.split('router.refresh()').length).toBeGreaterThan(3)
  })
  it('keeps the reason a closed field with Choose a reason', () => {
    expect(readFileSync('src/components/move-change.tsx', 'utf8')).toContain('Choose a reason')
  })
})

describe('pay.md free cases and notices', () => {
  const TZ = 'America/Los_Angeles'
  it('names the dropped charge only when the rule sets the day', () => {
    const rule = moneyOf({ freeBecause: 'rule', back: { totalCents: 0, lines: [{ way: 'not_charged', method: null, priceCents: 0, cardFeeCents: 0, lessons: 0 }] } })
    expect(freeCancelSentence(rule, 'Alex', 'private', TZ)).toBe('Nothing was paid, and the card charge on Tue, Dec 1 at 3 PM won’t happen.')
    const moved = moneyOf({ freeBecause: 'coach_moved', back: { totalCents: 0, lines: [{ way: 'not_charged', method: null, priceCents: 0, cardFeeCents: 0, lessons: 0 }] } })
    expect(freeCancelSentence(moved, 'Alex', 'private', TZ)).toBe(notChargedNoDayLine())
    expect(movedRuleLine('Alex')).toBe('Alex moved this, so cancelling is free until it starts.')
  })
  it('sends other ways back by name', () => {
    const venmo = moneyOf({ paidCents: 9000, back: { totalCents: 9000, lines: [{ way: 'coach_sends', method: 'venmo', priceCents: 9000, cardFeeCents: 0, lessons: 0 }] } })
    expect(freeCancelSentence(venmo, 'Alex', 'private', TZ)).toBe('Alex sends $90 back by Venmo.')
    expect(coachSendsLine('Alex', 9000, 'cash')).toBe('Alex sends $90 back in cash.')
    const reported = moneyOf({ paidCents: 0, back: { totalCents: 9000, lines: [{ way: 'if_arrived', method: 'zelle', priceCents: 9000, cardFeeCents: 0, lessons: 0 }] } })
    expect(freeCancelSentence(reported, 'Alex', 'private', TZ)).toBe('If Alex already has the $90, it comes back.')
    const prepaid = moneyOf({ paidCents: 9000, back: { totalCents: 9000, lines: [{ way: 'prepaid', method: null, priceCents: 9000, cardFeeCents: 0, lessons: 1 }] } })
    expect(freeCancelSentence(prepaid, 'Alex', 'private', TZ)).toBe('You get the prepaid lesson back.')
    const none = moneyOf({ back: { totalCents: 0, lines: [{ way: 'nothing', method: null, priceCents: 0, cardFeeCents: 0, lessons: 0 }] } })
    expect(freeCancelSentence(none, 'Alex', 'private', TZ)).toBe('You haven’t paid, so there’s nothing to refund.')
  })
  it('notices the full cancel with the late result in the middle', () => {
    expect(cancelledNotice(late274, 'Alex')).toBe('Cancelled. You get $45 back. Alex is told.')
    expect(cancelledNotice(notPaid, 'Alex')).toBe('Cancelled. Still pay $45. Alex is told.')
    expect(cancelledNotice(quote275.players[0].money, 'Alex')).toBe('Cancelled. Alex is told.')
    const campBill = moneyOf({ freeBecause: null, paidCents: 7500, lateFeeCents: 3750, remainingBillCents: 26250, back: { totalCents: 3750, lines: [{ way: 'off_bill', method: null, priceCents: 7500, cardFeeCents: 0, lessons: 0 }] } })
    expect(cancelledNotice(campBill, 'Alex')).toBe('Cancelled. $262.50 is left to pay. Alex is told.')
    expect(afterCancelSentence(campBill, 'Alex', 'camp', TZ)).toBe('Late fee $37.50. $37.50 came off your bill.')
  })
  it('notices one cancelled child and states started and gone', () => {
    expect(cancelledSpotsLine(['Noah'], ['Leo'], 'Alex', true)).toBe('Noah’s day cancelled.')
    expect(startedLine('Alex')).toBe('It has started, so it can’t be cancelled here. Message Alex instead.')
    expect(alreadyCancelledLine('lesson')).toBe('This lesson was already cancelled. Nothing changed.')
  })
  it('offers Both only for matching rules, and per-child rows only for camps', () => {
    expect(cancelQuote).toContain('camp || sameRules')
    expect(cancelQuote).toContain("both && camp && differ")
    expect(cancelQuote).toContain("'long'")
    expect(cancelQuote).not.toContain("'short'")
    expect(cancelQuote).toContain('cancelledNotice(')
    expect(cancelQuote).toContain("setClosed('started')")
    expect(cancelQuote).toContain('booking_cancelled')
  })
})

describe('family UX round: cancel question', () => {
  it('closes the question after one child and reopens from Cancel', () => {
    expect(cancelQuote).toContain('onOpenChange(false)')
    expect(cancelQuote).toContain('>Cancel</Button>')
  })
  it('ends the request line only for a family ask', () => {
    expect(cancelQuote).toContain("requestAskedBy === 'player'")
    expect(cantMakeIt).toContain('familyAsked')
  })
  it('writes the who step with what-when and one Back', () => {
    expect(cancelQuote).toContain('{whatWhen(sessionTitle, sessionKind, startsAt, endsAt, timeZone)}')
  })
  it('names the ended free day when it lapses mid-question', () => {
    expect(freeEndedLine('2026-12-01T23:00:00.000Z', 4500, 9300, 'America/Los_Angeles')).toBe('Free cancelling ended Tue, Dec 1 at 3 PM. Nothing was cancelled. The refund is now $45.')
    expect(freeEndedLine('2026-12-01T23:00:00.000Z', 0, 0, 'America/Los_Angeles')).toBe('Free cancelling ended Tue, Dec 1 at 3 PM. Nothing was cancelled.')
  })
  it('camps a shared day title for both', () => {
    expect(cancelKindTitle('camp')).toBe('Cancel this camp day?')
  })
})

describe('rule day follows the business day', () => {
  const TZ = 'America/Los_Angeles'
  it('says today, the weekday, or the full day', () => {
    expect(ruleDayUntil('2026-11-30T23:00:00.000Z', TZ, '2026-11-30', false)).toBe('today 3 PM')
    expect(ruleDayUntil('2026-12-04T23:00:00.000Z', TZ, '2026-11-30', false)).toBe('Fri 3 PM')
    expect(ruleDayUntil('2026-12-08T00:00:00.000Z', TZ, '2026-11-30', false)).toBe('Mon, Dec 7 at 4 PM')
    expect(ruleDayUntil('2026-12-08T00:00:00.000Z', TZ, '2026-11-30', true)).toBe('Mon, Dec 7 at 4 PM')
    expect(ruleDayUntil('2026-12-04T23:00:00.000Z', TZ, null, false)).toBe('Fri 3 PM')
  })
  it('writes the rule and the terms from the business day', () => {
    expect(freeTermsLine('2026-12-08T00:00:00.000Z', TZ, 'back.', '2026-11-30', false)).toBe('Free to cancel until Mon, Dec 7 at 4 PM. back.')
    expect(termsLine({ kind: 'class', dates: [] } as unknown as MoveCard, '2026-11-30T23:00:00.000Z', TZ, '2026-11-30')).toBe('If the class moves: free to cancel until today 3 PM.')
  })
  it('the page hands the business day to the questions', () => {
    expect(readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')).toContain('businessDayIn(session.timezone)')
    expect(readFileSync('src/app/(public)/moves/[changeId]/answers/page.tsx', 'utf8')).toContain('businessDayIn(timeZone)')
    expect(cancelQuote).toContain('nowDay={nowDay}')
  })
})

describe('reported payments read the reported amount', () => {
  it('late reported rows, button and notice follow the mock', () => {
    expect(cancelledNotice(reported276, 'Alex')).toBe('Cancelled. Alex is told.')
    expect(afterCancelSentence(reported276, 'Alex', 'private', 'America/Los_Angeles')).toBe('Late fee $45. If Alex got the $90, $45 comes back by Zelle.')
    expect(cancelQuote).toContain("singleWay === 'if_arrived') return cancelWithFeeButton")
    expect(cancelQuote).toContain('!reportedWay')
  })
})

describe('started sessions and multi-line backs', () => {
  it('collapses two card lines into one sentence', () => {
    const both = { totalCents: 11360, lines: [
      { way: 'card' as const, method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 },
      { way: 'card' as const, method: null, priceCents: 5500, cardFeeCents: 180, lessons: 0 },
    ] }
    expect(backText(both, 'goes')).toBe('$113.60 goes back to your card.')
    const mixed = { totalCents: 52730, lines: [
      { way: 'card' as const, method: null, priceCents: 7500, cardFeeCents: 230, lessons: 0 },
      { way: 'card' as const, method: null, priceCents: 9000, cardFeeCents: 0, lessons: 0 },
      { way: 'if_arrived' as const, method: 'zelle' as const, priceCents: 9000, cardFeeCents: 0, lessons: 0 },
      { way: 'off_bill' as const, method: null, priceCents: 3750, cardFeeCents: 0, lessons: 0 },
    ] }
    expect(backText(mixed, 'goes')).toBe('$75 + $2.30 card fee + $90 goes back to your card. $90 comes back, if it arrived. $37.50 comes off your bill.')
  })
  it('routes a started session to the started line', () => {
    expect(cancelQuote).toContain("details.reason === 'session_started'")
    expect(cancelQuote).toContain('startedQuote && !camp')
    expect(cancelQuote).toContain('startedLine(coachFirst)')
  })
})

describe('cancelled red-box money sentence (§2)', () => {
  const base = { paidCents: 0, refundedCents: 0, feeKeptCents: 0, method: 'card', credit: false, lessonsLeft: 0, reportedPending: false, kind: 'private', externalPaid: false, priceCents: 0, lateFeeCents: 0, directCents: null, directMethod: null, sentCents: null, sentMethod: null }
  it('writes the outcome from the booking numbers', () => {
    expect(cancelOutcomeSentence({ ...base, late: true, paidCents: 3636, refundedCents: 1750, feeKeptCents: 136 }, 'Alex'))
      .toBe('$17.50 went back to your card. The $1.36 card fee isn’t given back.')
    expect(cancelOutcomeSentence({ ...base, late: false, paidCents: 9300, refundedCents: 9300, feeKeptCents: 300, priceCents: 9000 }, 'Alex'))
      .toBe('$93 went back to your card ($90 + $3 card fee).')
    expect(cancelOutcomeSentence({ ...base, late: false, paidCents: 9000, refundedCents: 9000, priceCents: 9000 }, 'Alex'))
      .toBe('$90 went back to your card.')
    expect(cancelOutcomeSentence({ ...base, late: true, paidCents: 6211, refundedCents: 6211, feeKeptCents: 211, priceCents: 6000 }, 'Alex'))
      .toBe('$62.11 went back to your card ($60 + $2.11 card fee).')
    expect(cancelOutcomeSentence({ ...base, late: true, paidCents: 9000, refundedCents: 9000, priceCents: 9000 }, 'Alex'))
      .toBe('$90 went back to your card.')
    expect(cancelOutcomeSentence({ ...base, late: false, paidCents: 9000, refundedCents: 9000, method: 'venmo' }, 'Alex')).toBe('Alex sends $90 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: true, credit: true }, 'Alex')).toBe('The prepaid lesson was used. Nothing else is charged.')
    expect(cancelOutcomeSentence({ ...base, late: false, credit: true, lessonsLeft: 6 }, 'Alex')).toBe('1 prepaid lesson is back · 6 left.')
    expect(cancelOutcomeSentence({ ...base, late: false }, 'Alex')).toBe('Nothing was paid, and the card won’t be charged.')
    expect(cancelOutcomeSentence({ ...base, late: false, method: 'venmo' }, 'Alex')).toBe('Nothing is owed.')
    expect(cancelOutcomeSentence({ ...base, late: false, method: 'venmo', reportOpen: true }, 'Alex')).toBe('If Alex already has the payment, it comes back.')
    expect(cancelOutcomeSentence({ ...base, late: true, method: 'venmo', reportOpen: true }, 'Alex')).toBe(null)
    expect(cancelOutcomeSentence({ ...base, late: false, method: 'venmo', reportOpen: true, directCents: 3500, directMethod: 'venmo' }, 'Alex')).toBe('Alex sends $35 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: true }, 'Alex')).toBe(null)
    expect(cancelOutcomeSentence({ ...base, late: true, paidCents: 9000, refundedCents: 4500, feeKeptCents: 300, priceCents: 9000, lateFeeCents: 4500 }, 'Alex'))
      .toBe('Late fee $45. $45 went back to your card. The $3 card fee isn’t given back.')
  })
  it('asks for the report the coach has not answered, and never says owed where no money is known', () => {
    const page = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(page).toContain('reportOpen: detail.claimState != null && detail.claimState.messageLabel === null')
    expect(readFileSync('src/lib/move-format.ts', 'utf8').match(/Nothing is owed/g)).toHaveLength(1)
  })
  it('tells both sides the card won’t be charged when nothing was paid (151)', () => {
    const body = readFileSync('src/app/(app)/sessions/[id]/session-body.tsx', 'utf8')
    expect(body).toContain("goneEntry.payMethod === 'card' && !goneLate ? notChargedNoDayLine() : 'Nothing is owed.'")
    const booking = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(booking).toContain('method: booking.payMethod')
  })
  it('reads a direct refund in time and stays silent late', () => {    expect(cancelOutcomeSentence({ ...base, late: false, externalPaid: true, method: 'venmo', directCents: 9000, directMethod: 'venmo' }, 'Alex')).toBe('Alex sends $90 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: false, externalPaid: true, method: 'cash', directCents: 9000, directMethod: 'cash' }, 'Alex')).toBe('Alex sends $90 back in cash.')
    expect(cancelOutcomeSentence({ ...base, late: true, externalPaid: true, method: 'venmo', directCents: 4500, directMethod: 'venmo' }, 'Alex')).toBe(null)
    expect(cancelOutcomeSentence({ ...base, late: true, externalPaid: true, method: 'cash', directCents: 4500, directMethod: 'cash' }, 'Alex')).toBe(null)
  })
  it('names an already-sent refund in time and late', () => {
    expect(cancelOutcomeSentence({ ...base, late: false, externalPaid: true, method: 'venmo', sentCents: 9000, sentMethod: 'venmo' }, 'Alex')).toBe('Alex sent $90 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: true, externalPaid: true, method: 'venmo', sentCents: 4500, sentMethod: 'venmo' }, 'Alex')).toBe('Alex sent $45 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: false, externalPaid: true, method: 'venmo', sentCents: 4500, sentMethod: 'venmo', directCents: 4500, directMethod: 'venmo' }, 'Alex'))
      .toBe('Alex sent $45 back by Venmo.')
    expect(cancelOutcomeSentence({ ...base, late: true, externalPaid: true, method: 'venmo', sentCents: 4500, sentMethod: 'venmo', directCents: 4500, directMethod: 'venmo' }, 'Alex')).toBe('Alex sent $45 back by Venmo.')
  })
  it('writes the direct refund and move-cancelled lines', () => {
    expect(directSendsLine('Alex', 9000, 'venmo')).toBe('Alex sends $90 back by Venmo.')
    expect(directSendsLine('Alex', 9000, 'cash')).toBe('Alex sends $90 back in cash.')
    expect(coachDirectBackLine('Maya', 6000, 'zelle')).toBe('Maya gets $60 back by Zelle.')
    expect(coachDirectBackLine('Maya', 9000, 'cash')).toBe('Maya gets $90 back in cash.')
    expect(coachReportedBackLine('Maya', 9000)).toBe('If Maya already sent the $90, send it back.')
    expect(directSendsLine('Alex', 9000, null)).toBe('Alex sends $90 back in cash.')
    expect(directSentLine('Alex', 4500, 'zelle')).toBe('Alex sent $45 back by Zelle.')
    expect(moveCancelMiddle({ changes: ['time'], kind: 'lesson' } as unknown as MoveDate)).toBe('The new time didn’t work, so this lesson was cancelled.')
    expect(moveCancelMiddle({ changes: ['place'], kind: 'hitting' } as unknown as MoveDate)).toBe('The new place didn’t work, so this session was cancelled.')
  })
  it('stays silent when the server kept the inputs', () => {
    expect(cancelOutcomeSentence({ ...base, late: true, method: 'venmo' }, 'Alex')).toBe(null)
    expect(cancelOutcomeSentence({ ...base, late: true, reportedPending: true }, 'Alex')).toBe(null)
    expect(cancelOutcomeSentence({ ...base, late: false, externalPaid: true, method: 'venmo' }, 'Alex')).toBe('Nothing comes back.')
    expect(cancelOutcomeSentence({ ...base, late: true, externalPaid: true, method: 'venmo' }, 'Alex')).toBe('Nothing comes back.')
    expect(cancelOutcomeSentence({ ...base, late: true }, 'Alex')).toBe(null)
  })
})

describe('274 question paid line (chargedCents)', () => {
  const money = { freeUntil: null, freeBecause: null, paidCents: 9000, lateFeeCents: 4500, cardFeeKeptCents: 300, prepaidUsed: false, windowHours: 24, feePercent: 50, started: false, remainingBillCents: null, reportedCents: null, chargeAt: null, back: { totalCents: 4500, lines: [{ way: 'card', method: null, priceCents: 4500, cardFeeCents: 0, lessons: 0 }] } }
  const quoteOf = (m: unknown) => ({ version: 'v1', players: [{ playerId: 'p1', name: 'Noah', bookingId: 'b1', isSelf: false, money: m }], together: null }) as never
  it('maps the charged total when the server sends it', () => {
    const q = cancelQuoteFromGenerated(quoteOf({ ...money, chargedCents: 9300 }))
    expect(q.players[0].money.chargedCents).toBe(9300)
  })
  it('falls back to paidCents on older servers', () => {
    const q = cancelQuoteFromGenerated(quoteOf(money))
    expect(q.players[0].money.chargedCents).toBe(null)
  })
})
