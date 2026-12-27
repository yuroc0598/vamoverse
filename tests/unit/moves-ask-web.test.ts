import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { askCurrentCounts, menuRuleLine, askSentLine, askSheetTitle, askTermsLine, changeBanner, plannedAskCharge, coachAcceptedLine, declineExplainer, expiredBoxLine, keptBoxLine, keptOwnLine, ownDeclineLine, ownRequestKeptLine, ownWaitingHeading, rescheduleLead } from '@/lib/move-format'
import type { CancelMoney, MoveCard } from '@/lib/moves-api'

const TZ = 'America/Los_Angeles'

describe('150/195 player asks: lead and sheet title', () => {
  it('names open times, another place, and that the coach accepts first', () => {
    expect(rescheduleLead('Alex')).toBe('Pick one of Alex’s open times, or keep the time and ask for another place. Alex has to accept first.')
  })
  it('titles the time sheet as a move ask', () => {
    expect(askSheetTitle('Alex', false, false)).toBe('Ask Alex to move this lesson')
  })
  it('titles the place-only sheet as a place ask', () => {
    expect(askSheetTitle('Alex', true, false)).toBe('Ask Alex to change the place of this lesson')
  })
  it('says session for hitting', () => {
    expect(askSheetTitle('Alex', false, true)).toBe('Ask Alex to move this session')
  })
})

describe('150 terms and waiting lines', () => {
  it('names the free-until cutoff and the planned charge', () => {
    expect(askTermsLine('Alex', '2026-12-01T18:00:00-08:00', TZ, 9300, false)).toBe('If Alex accepts: free to cancel until Tue 6 PM. $93 is charged to your card then.')
  })
  it('says right away when the charge comes at once', () => {
    expect(askTermsLine('Alex', '2026-12-01T18:00:00-08:00', TZ, 9300, true)).toBe('If Alex accepts: too late to cancel for free. $93 is charged to your card right away.')
  })
  it('omits the charge sentence when no card charge is planned', () => {
    expect(askTermsLine('Alex', '2026-12-01T18:00:00-08:00', TZ, null, false)).toBe('If Alex accepts: free to cancel until Tue 6 PM.')
  })
  it('names a charge only when the server plans one for that time', () => {
    expect(plannedAskCharge({ chargeAt: '2026-12-01T18:00:00-08:00', chargedAtOnce: false }, 9300)).toBe(9300)
    expect(plannedAskCharge({ chargeAt: null, chargedAtOnce: true }, 9300)).toBe(9300)
    expect(plannedAskCharge({ chargeAt: null, chargedAtOnce: false }, 9300)).toBeNull()
    expect(plannedAskCharge({ chargeAt: null }, 9300)).toBeNull()
    expect(plannedAskCharge({ chargeAt: '2026-12-01T18:00:00-08:00' }, null)).toBeNull()
  })
  it('takes the charge amount from the planned charge, from pay-by-card only without one', () => {
    const actions = readFileSync('src/app/(public)/b/[id]/booking-actions.tsx', 'utf8')
    const details = readFileSync('src/app/(public)/b/[id]/booking-details.tsx', 'utf8')
    expect(actions).toContain('chargeCents={plannedChargeCents ?? payByCard?.totalCents ?? null}')
    expect(details).toContain('plannedChargeCents={plannedCharge?.totalCents ?? null}')
    expect(details).toContain('chargeCents={plannedCharge?.totalCents ?? (detail.howToPay?.method ? null : detail.payByCard?.totalCents ?? null)}')
  })
  it('keeps the current time counting and both times waiting', () => {
    expect(askCurrentCounts(false)).toBe('Until then the current time counts. Both times stay on the calendar as waiting.')
    expect(askCurrentCounts(true)).toBe('Until then the current place counts.')
  })
  it('confirms the sent request', () => {
    expect(askSentLine('Alex')).toBe('Sent. Waiting for Alex.')
    expect(ownWaitingHeading('Alex')).toBe('Waiting for Alex')
  })
  it('explains a decline keeps the current time', () => {
    expect(ownDeclineLine('Alex', 'lesson', 'Wed, Dec 2 at 3 PM', 'keep')).toBe('If Alex declines, the lesson stays at Wed, Dec 2 at 3 PM.')
  })
  it('keeps the time and tells the coach', () => {
    expect(keptOwnLine('Wed, Dec 2 at 3 PM', 'Alex')).toBe('Kept Wed, Dec 2 at 3 PM. Alex is told.')
  })
  it('banners a replaced request', () => {
    expect(changeBanner('Central Park Courts')).toBe('You asked for Central Park Courts. A new request replaces it.')
  })
  it('announces the coach accepted', () => {
    expect(coachAcceptedLine('Alex', 'Central Park Courts')).toBe('Alex accepted. Now Central Park Courts.')
  })
  it('states a declined request stays put', () => {
    expect(ownRequestKeptLine('Alex', 'Fri, Dec 4 at 9 AM')).toBe('Alex declined. It stays at Fri, Dec 4 at 9 AM.')
  })
})

describe('150/195/273 ask sheet behaviour', () => {
  const sheet = readFileSync('src/app/(public)/b/[id]/ask-move-sheet.tsx', 'utf8')
  const menu = readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')
  const box = readFileSync('src/app/(public)/b/[id]/move-request.tsx', 'utf8')
  it('posts version, time ref, court, reason, note, if-declined and supersedes with a fresh key', () => {
    for (const part of ['version: targets.version', 'time: picked.ref', 'place: { courtId }', 'reasonKey', 'ifDeclined', 'supersedes', 'newId()']) expect(sheet).toContain(part)
  })
  it('asks only when the time or the place differs', () => {
    expect(sheet).toContain('disabled={!differs || sending}')
    expect(sheet).toContain('picked !== null || (courtId !== null && courtId !== currentCourt)')
  })
  it('a 409 reloads targets and keeps the picks', () => {
    expect(sheet).toContain('getBookingMoveTargets')
    expect(sheet).toContain('The request changed. Check it again.')
  })
  it('hides reschedule for group kinds and while a request waits', () => {
    expect(menu).toContain("['group', 'semi_private', 'camp', 'tournament']")
    expect(menu).toContain('!groupKind && !requestEnds')
  })
  it('hides reschedule with the server reason when asking is closed', () => {
    expect(menu).not.toContain('disabled>{MOVE_ASK_COPY.reschedule}')
    expect(menu).toContain('targets?.reason')
    expect(menu).toContain('freeToCancel')
  })
  it('the menu opens without cancel terms so the 195 text shows', () => {
    expect(menu).toContain('canCancel = true')
    expect(menu).toContain('{(canCancel || startedQuote) && quoteOpen && (')
  })
  it('a kept request posts the seen version and toasts the kept line', () => {
    expect(box).toContain('retractFamilyMoveRequest')
    expect(box).toContain('keptOwnLine(oldAt, coachFirst)')
  })
  it('a change request supersedes the open one', () => {
    expect(box).toContain('supersedes={card.changeId}')
    expect(box).toContain('supersedesAskedFor={askedFor}')
  })
})

describe('196/272 answering and multi-date coverage', () => {
  const form = readFileSync('src/app/(public)/moves/[changeId]/answers/answers-form.tsx', 'utf8')
  const sheet = readFileSync('src/components/move-sheet.tsx', 'utf8')
  const lessonAsk = {
    changeId: 'chg_1v1', version: 'v_a1', kind: 'one_on_one',
    askedBy: 'coach', askedByName: 'Alex Rivera', state: 'open',
    appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
    reason: { key: 'court_availability', label: 'Court availability' }, note: null,
    ifDeclined: 'cancel', answerBy: '2026-12-01T18:00:00.000Z', coachAnswer: null,
    dates: [{
      sessionId: 'ses_2', title: 'Private lesson', timezone: 'America/Los_Angeles',
      kind: 'private', changes: ['time'], state: 'open',
      old: { startsAt: '2026-12-02T23:00:00.000Z', endsAt: '2026-12-03T00:00:00.000Z', place: 'Fremont Tennis Center' },
      new: { startsAt: '2026-12-04T00:00:00.000Z', endsAt: '2026-12-04T01:00:00.000Z', place: 'Central Park Courts' },
      bookings: [{ bookingId: 'bkg_maya', playerId: 'ply_maya', state: 'booked',
        ifMoves: { freeCancelUntil: '2026-12-04T23:00:00.000Z', chargeAt: null, chargedAtOnce: false },
        back: { totalCents: 9300, lines: [{ way: 'card', method: null, priceCents: 9000, cardFeeCents: 300, lessons: 0 }] },
        clashes: [] }] }],
    players: [{ playerId: 'ply_maya', name: 'Maya Chen', family: null, answer: 'pending', allowed: ['answer'] }],
    counts: { accepted: 0, declined: 0, pending: 1, total: 1 },
    allowed: ['answer'],
  } as unknown as MoveCard
  it('a lesson ask that cancels on decline says so up front', () => {
    expect(declineExplainer(lessonAsk, lessonAsk.dates[0])).toBe('If you decline, the lesson is cancelled. You won’t be charged. Anything already paid is refunded.')
  })
  it('a four-lesson ask names all four in the decline line', () => {
    const multi = { ...lessonAsk, dates: [lessonAsk.dates[0], lessonAsk.dates[0], lessonAsk.dates[0], lessonAsk.dates[0]] }
    expect(declineExplainer(multi, multi.dates[0])).toBe('If you decline, all 4 lessons are cancelled. You won’t be charged. Anything already paid is refunded.')
  })
  it('states kept and expired boxes from the mock', () => {
    expect(keptBoxLine(lessonAsk)).toBe('You kept Wed, Dec 2 · 3–4 PM.')
    expect(expiredBoxLine(lessonAsk)).toBe('No answer in time. It stays at Wed, Dec 2 · 3–4 PM.')
  })
  it('one player can decline-and-cancel a lesson ask', () => {
    expect(form).toContain('Decline and cancel')
  })
  it('multi-date asks share one answer per player', () => {
    expect(form).toContain('oneAnswerCovers')
  })
  it('the coach sheet offers keep-or-cancel on a lesson ask', () => {
    expect(sheet).toContain("preview.kind === 'one_on_one'")
    expect(sheet).toContain('ifDeclined')
  })
})

describe('family UX round: ask sheet choices', () => {
  const sheet = readFileSync('src/app/(public)/b/[id]/ask-move-sheet.tsx', 'utf8')
  const coachSheet = readFileSync('src/components/move-sheet.tsx', 'utf8')
  it('lists open times as day and time only', () => {
    expect(sheet).toContain('{t.dayText} · {t.timeText}')
    expect(sheet).not.toContain('t.priceText')
  })
  it('picks place and if-declines from radio rows, current place first', () => {
    expect(sheet).toContain('<ChoiceRows name="Place"')
    expect(sheet).toContain('<ChoiceRows name={`If ${coachFirst} declines`}')
    expect(sheet).toContain('a.courtId === currentCourt ? -1')
    expect(coachSheet).toContain('<ChoiceRows name={`If ${name} declines`}')
  })
})

describe('can’t-make-it menu (§6)', () => {
  const money = (over: Record<string, unknown>) => ({ freeUntil: '2026-12-04T22:00:00.000Z', freeBecause: 'rule', paidCents: 0, lateFeeCents: 0, prepaidUsed: false, windowHours: 24, started: false, back: { totalCents: 0, lines: [] }, ...over }) as unknown as CancelMoney
  it('writes the rule per case', () => {
    expect(menuRuleLine(money({}), 'Alex', 'America/Los_Angeles', 'private', '2026-12-04')).toBe('Free to cancel until today 2 PM.')
    expect(menuRuleLine(money({ freeBecause: 'coach_moved' }), 'Alex', 'America/Los_Angeles', 'private', null)).toBe('Alex moved this, so cancelling is free until it starts.')
    expect(menuRuleLine(money({ freeBecause: null, prepaidUsed: true }), 'Alex', 'America/Los_Angeles', 'private', null)).toBe('It’s less than 24 hours away, so cancelling now uses up this prepaid lesson.')
    expect(menuRuleLine(money({ freeBecause: null }), 'Alex', 'America/Los_Angeles', 'private', null)).toBe('It’s less than 24 hours away.')
    expect(menuRuleLine(money({ freeBecause: null, lateFeeCents: 4500 }), 'Alex', 'America/Los_Angeles', 'private', null)).toBe('It’s less than 24 hours away. Alex charges $45 to cancel now.')
    expect(menuRuleLine(money({ started: true }), 'Alex', 'America/Los_Angeles', 'private', null)).toBe('It has started, so it can’t be cancelled here. Message Alex instead.')
  })
  it('lays out title, rule and side-by-side buttons', () => {
    const menu = readFileSync('src/app/(public)/b/[id]/cant-make-it.tsx', 'utf8')
    expect(menu).toContain('Can’t make it?')
    expect(menu).toContain('menuRuleLine')
    expect(menu).toContain('grid grid-cols-2 gap-2')
    expect(menu).toContain('col-start-1')
    expect(menu).not.toContain('CANT_MAKE_IT_COPY.open')
    expect(menu).toContain('#F1F6F3')
    expect(menu).toContain('freeToCancel')
  })
})
