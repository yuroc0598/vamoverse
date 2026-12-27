import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { MoveCard, MovePreview } from '@/lib/moves-api'
import { mixedPriceSuffix } from '@/lib/format'
import { MOVE_COACH_COPY, coachAskLabel, coachDeclineCancelLine, coachBookedHeading, coachBookedSeen, coachCancelButton, coachKeptLine, coachMovedNowLine, coachOutcomeLines, coachSentLine, keepLabel, moveNowChangedLine, moveNowPlayerLines, moveNowTitle, pendingHeading, pendingSingleText, previewChanges, refusalLine, sameChangeLine } from '@/lib/move-format'

const preview95 = {
  version: 'v_p1', kind: 'class', onlyInvited: false, reasonNeeded: true,
  booked: { families: 8, players: 8, names: ['Ava', 'Ben', 'Cleo', 'Dan', 'Eli', 'Fay', 'Gus', 'Hal'], countAs: 'families' },
  dates: [{ sessionId: 'ses_mp', title: 'Saturday Match Play', kind: 'group',
    old: { startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T20:00:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-06T19:00:00.000Z', endsAt: '2026-12-06T20:00:00.000Z', place: 'Fremont Tennis Center' }, booked: null }],
  clashes: [], refusal: null,
} as unknown as MovePreview

const preview30 = {
  version: 'v_p2', kind: 'one_on_one', onlyInvited: false, reasonNeeded: true,
  booked: { families: 0, players: 1, names: ['Maya Chen'], countAs: 'players' },
  dates: [{ sessionId: 'ses_m', title: 'Private lesson', kind: 'lesson',
    old: { startsAt: '2026-12-01T01:00:00.000Z', endsAt: '2026-12-01T02:00:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-01T02:00:00.000Z', endsAt: '2026-12-01T03:00:00.000Z', place: 'Fremont Tennis Center' }, booked: null }],
  clashes: [], refusal: null,
} as unknown as MovePreview

const pending268 = {
  changeId: 'chg_268', version: 'v_q', kind: 'class', askedBy: 'coach', askedByName: 'Alex Rivera', state: 'open',
  appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
  reason: { key: 'weather', label: 'Weather' }, note: null, ifDeclined: null,
  answerBy: '2026-12-01T23:00:00.000Z', coachAnswer: null,
  dates: [{ sessionId: 'ses_jd', title: 'Junior Development (10–14)', timezone: 'America/Los_Angeles', kind: 'group', changes: ['time'], state: 'open',
    old: { startsAt: '2026-12-02T00:00:00.000Z', endsAt: '2026-12-02T01:30:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-02T00:30:00.000Z', endsAt: '2026-12-02T02:00:00.000Z', place: 'Fremont Tennis Center' }, bookings: [] }],
  players: [
    { playerId: 'p1', name: 'Ava Rios', family: { userId: 'u1', name: 'Ann Rios' }, answer: 'yes', allowed: [] },
    { playerId: 'p2', name: 'Ben Yu', family: { userId: 'u2', name: 'Bob Yu' }, answer: 'yes', allowed: [] },
    { playerId: 'p3', name: 'Cleo Park', family: { userId: 'u3', name: 'Cat Park' }, answer: 'yes', allowed: [] },
    { playerId: 'p4', name: 'Dan Lee', family: { userId: 'u4', name: 'Dot Lee' }, answer: 'yes', allowed: [] },
    { playerId: 'p5', name: 'Ava Smith', family: { userId: 'u5', name: 'Amy Smith' }, answer: 'no', allowed: [] },
    { playerId: 'ply_noah', name: 'Noah Kim', family: { userId: 'u6', name: 'Dave Kim' }, answer: 'pending', allowed: [] }],
  counts: { accepted: 4, declined: 1, pending: 1, total: 6 },
  allowed: ['change', 'retract', 'move_now'],
} as unknown as MoveCard

const playerAsk150 = {
  changeId: 'chg_150', version: 'v_r', kind: 'one_on_one', askedBy: 'player', askedByName: 'Maya Chen', state: 'open',
  appliedBy: null, endReason: null, endedBy: null, replacedBy: null,
  reason: { key: 'work_school', label: 'Work or school' }, note: null, ifDeclined: 'cancel',
  answerBy: '2026-12-06T18:00:00.000Z', coachAnswer: 'pending',
  dates: [{ sessionId: 'ses_l', title: 'Private lesson', timezone: 'America/Los_Angeles', kind: 'lesson', changes: ['time'], state: 'open',
    old: { startsAt: '2026-12-08T01:00:00.000Z', endsAt: '2026-12-08T02:00:00.000Z', place: 'Fremont Tennis Center' },
    new: { startsAt: '2026-12-06T18:00:00.000Z', endsAt: '2026-12-06T19:00:00.000Z', place: 'Fremont Tennis Center' }, bookings: [] }],
  players: [{ playerId: 'ply_maya', name: 'Maya Chen', family: null, answer: 'pending', allowed: [] }],
  counts: { accepted: 0, declined: 0, pending: 1, total: 1 },
  allowed: ['answer'],
} as unknown as MoveCard

const coachAsk1v1 = {
  ...playerAsk150, askedBy: 'coach', askedByName: 'Alex Rivera', state: 'ended', endReason: 'declined', coachAnswer: null,
  players: [{ playerId: 'ply_ken', name: 'Ken Ito', family: null, answer: 'no', allowed: [] }],
} as unknown as MoveCard

const sheet = readFileSync('src/components/move-sheet.tsx', 'utf8')
const panel = readFileSync('src/components/move-coach-panel.tsx', 'utf8')
const who = readFileSync('src/components/move-who-answered.tsx', 'utf8')
const cancel = readFileSync('src/components/move-coach-cancel.tsx', 'utf8')

describe('coach Move sheet (30, 95)', () => {
  it('sees what changed in the preview', () => {
    expect(previewChanges(preview95.dates[0])).toEqual(['time'])
    expect(previewChanges({ old: { startsAt: 'a', endsAt: 'b', place: 'X' }, new: { startsAt: 'a', endsAt: 'b', place: 'Y' } } as MovePreview['dates'][number])).toEqual(['place'])
  })
  it('names who is booked and who sees it', () => {
    expect(coachBookedHeading(preview30)).toBe('Maya has to accept first')
    expect(coachBookedHeading(preview95)).toBe('8 families are booked')
    expect(coachBookedHeading({ ...preview95, booked: { families: 1, players: 2, names: ['Dave Kim'], countAs: 'families' } })).toBe('Dave is booked')
    expect(coachBookedHeading({ ...preview95, booked: { families: 0, players: 8, names: [], countAs: 'players' } })).toBe('8 players are booked')
    expect(coachBookedHeading({ ...preview95, onlyInvited: true })).toBe('The invite changes at once')
    expect(coachBookedHeading({ ...preview30, onlyInvited: true })).toBe('The invite changes at once')
    expect(coachBookedHeading({ ...preview95, booked: { families: 8, players: 8, names: [], countAs: 'players' } })).toBe('8 players are booked')
    expect(coachBookedHeading({ ...preview95, booked: { families: 0, players: 0, names: [], countAs: 'families' } })).toBe('')
    expect(coachBookedSeen(preview95, false)).toBe('Everyone in the class sees this.')
    expect(coachBookedSeen(preview95, true)).toBe('Everyone in the camp sees this.')
    expect(coachBookedSeen(preview30, false)).toBe('Maya sees this.')
  })
  it('labels Ask first by audience', () => {
    expect(coachAskLabel(preview30)).toBe('Ask Maya')
    expect(coachAskLabel({ ...preview95, booked: { families: 1, players: 2, names: ['Dave Kim'], countAs: 'families' } })).toBe('Ask Dave first')
    expect(coachAskLabel({ ...preview95, booked: { families: 6, players: 6, names: [], countAs: 'families' } })).toBe('Ask 6 families first')
    expect(coachAskLabel({ ...preview95, booked: { families: 0, players: 8, names: [], countAs: 'players' } })).toBe('Ask 8 players first')
    expect(coachAskLabel({ ...preview95, booked: { families: 8, players: 8, names: [], countAs: 'players' } })).toBe('Ask 8 players first')
    expect(coachAskLabel({ ...preview95, booked: { families: 1, players: 1, names: ['Ken Ito'], countAs: 'players' } })).toBe('Ask Ken first')
  })
  it('lists several dates', () => {
    const dates = ['2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17', '2026-12-22'].map((d) => ({ old: { startsAt: `${d}T19:00:00.000Z`, endsAt: `${d}T20:00:00.000Z`, place: 'X' }, new: { startsAt: `${d}T19:00:00.000Z`, endsAt: `${d}T20:00:00.000Z`, place: 'X' } }) as MovePreview['dates'][number])
    expect(sameChangeLine(dates, 'America/Los_Angeles')).toBe('Same change for 5 dates: Dec 8, Dec 10, Dec 15, Dec 17 and Dec 22')
  })
  it('tells the coach what was sent and what moved', () => {
    expect(coachSentLine(preview30, 1)).toBe('Sent. Waiting for Maya.')
    expect(coachSentLine({ ...preview95, booked: { families: 1, players: 2, names: ['Dave Kim'], countAs: 'families' } }, 2)).toBe('Sent to Dave. 2 children to answer for.')
    expect(coachSentLine({ ...preview95, booked: { families: 6, players: 6, names: [], countAs: 'families' } }, 6)).toBe('Sent to 6 families. Waiting for answers.')
    expect(coachMovedNowLine({ ...preview95, booked: { families: 6, players: 6, names: [], countAs: 'families' } })).toBe('Moved. 6 families are told.')
    expect(coachSentLine({ ...preview95, booked: { families: 8, players: 8, names: [], countAs: 'players' } }, 8)).toBe('Sent to 8 players. Waiting for answers.')
    expect(coachMovedNowLine({ ...preview95, booked: { families: 8, players: 8, names: [], countAs: 'players' } })).toBe('Moved. 8 players are told.')
  })
  it('refuses the same class or camp without a way around', () => {
    expect(refusalLine({ reason: 'same_class_overlap', title: 'Winter Junior Camp', startsAt: '2026-12-23T17:00:00.000Z', endsAt: '2026-12-23T23:00:00.000Z' }, 'America/Los_Angeles')).toBe('Winter Junior Camp already has a session on Wed, Dec 23 · 9 AM–3 PM. Pick another day or time.')
    expect(refusalLine({ reason: 'same_camp_overlap', title: 'Wed, Dec 23', startsAt: '2026-12-23T17:00:00.000Z', endsAt: '2026-12-23T18:00:00.000Z' }, 'America/Los_Angeles')).toBe('The camp already has a session on Wed, Dec 23 · 9–10 AM. Pick another day or time.')
  })
  it('looks first, asks what changed, and keeps the typed values on a 409', () => {
    expect(sheet).toContain('previewCoachMove')
    expect(sheet).toContain('createCoachMoveRequest')
    expect(sheet).toContain('coachMoveNow')
    expect(sheet).toContain('previewDayMove')
    expect(sheet).toContain('createDayMoveRequest')
    expect(sheet).toContain('dayMoveNow')
    expect(sheet).toContain('same_camp_overlap')
    expect(sheet).toContain('version: preview.version')
    expect(sheet).toContain('reasonKey')
    expect(sheet).toContain('ifDeclined')
    expect(sheet).toContain('allowOverlap')
    expect(sheet).toContain('supersedes')
    expect(sheet).toContain('newId()')
    expect(sheet).toContain('disabled={!changed')
    expect(sheet).toContain('preview.refusal')
    expect(sheet).toContain('MOVE_COACH_COPY.moveAnyway')
    expect(sheet).toContain('MOVE_COACH_COPY.askAnyway')
    expect(sheet).toContain("error.code === 'conflict'")
    expect(sheet).toContain('Check the request before sending.')
    expect(sheet).not.toContain('setReasonKey(null)')
    expect(sheet).not.toContain('setPlace(current')
  })
})

describe('coach pending panel and Move now (268)', () => {
  it('counts players, skipping zeros', () => {
    expect(pendingHeading(pending268)).toBe('4 of 6 accepted · 1 declined · 1 to answer')
    expect(pendingHeading({ ...pending268, counts: { accepted: 0, declined: 0, pending: 6, total: 6 } })).toBe('6 to answer')
  })
  it('names the per-player lines of the question', () => {
    expect(moveNowPlayerLines(pending268)).toEqual([
      'Noah hasn’t answered. Noah keeps the spot, and cancelling is free until it starts.',
      'Ava declined and comes off, at no charge.',
    ])
    expect(moveNowTitle(pending268, false)).toBe('Move the class now?')
  })
  it('names what changed when an answer arrives mid-question', () => {
    const fresh = { ...pending268, counts: { accepted: 5, declined: 1, pending: 0, total: 6 }, players: pending268.players.map((p) => (p.playerId === 'ply_noah' ? { ...p, answer: 'yes' } : p)) }
    expect(moveNowChangedLine(pending268, fresh as MoveCard)).toBe('5 keep their spots. Nothing moved yet.')
  })
  it('labels Keep by what would stay', () => {
    expect(keepLabel(pending268)).toBe('Keep current time')
  })
  it('lists who answered', () => {
    expect(MOVE_COACH_COPY.whoAnswered).toBe('Who answered')
    expect(MOVE_COACH_COPY.noAnswerYet).toBe('No answer yet')
    expect(who).toContain('MOVE_COACH_COPY.whoAnswered')
    expect(who).toContain('MOVE_COACH_COPY.noAnswerYet')
  })
  it('retracts, changes and moves now through the card version', () => {
    expect(panel).toContain('retractCoachMoveRequest')
    expect(panel).toContain('coachMoveNowOnRequest')
    expect(panel).toContain('seenAnswered')
    expect(panel).toContain('version: card.version')
    expect(panel).toContain('version: fresh.version')
    expect(panel).toContain('newId()')
  })
})

describe('coach answers a player request (150, 269, 270)', () => {
  it('words the decline lines from the right side', () => {
    expect(pendingSingleText(playerAsk150)).toBe('If you decline, the lesson is cancelled. Maya won’t be charged. Anything already paid is refunded.')
    expect(pendingSingleText({ ...playerAsk150, askedBy: 'coach', ifDeclined: 'keep', players: [{ playerId: 'x', name: 'Maya Chen', family: null, answer: 'pending', allowed: [] }] } as MoveCard)).toBe('If Maya declines, the lesson stays at Mon, Dec 7 · 5–6 PM.')
  })
  it('stays plural when several dates keep their time', () => {
    const two = [playerAsk150.dates[0], playerAsk150.dates[0]]
    expect(pendingSingleText({ ...playerAsk150, askedBy: 'coach', ifDeclined: 'keep', dates: two, players: [{ playerId: 'x', name: 'Maya Chen', family: null, answer: 'pending', allowed: [] }] } as unknown as MoveCard)).toBe('If Maya declines, all 2 lessons stay as they are.')
    expect(pendingSingleText({ ...playerAsk150, ifDeclined: 'keep', dates: two } as unknown as MoveCard)).toBe('If you decline, all 2 lessons stay as they are.')
  })
  it('keeps the old prices on the price card (92)', () => {
    expect(mixedPriceSuffix([4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000], 6500)).toBe(' · 8 booked at $40')
    expect(mixedPriceSuffix([3500, 3500, 3500, 4000, 4000, 4000, 4000, 4000], 6500)).toBe(' · 8 booked at $35 or $40')
    expect(mixedPriceSuffix([6500, 6500], 6500)).toBe('')
  })
  it('answers through the answer call, cancelling only after the question', () => {
    expect(panel).toContain('answerCoachMoveRequest')
    expect(panel).toContain("choice: 'yes'")
    expect(panel).toContain('Decline and cancel')
    expect(panel).toContain('MOVE_COACH_COPY.acceptChange')
  })
})

describe('coach page after a move (271, 284)', () => {
  it('keeps the result on the page', () => {
    expect(coachOutcomeLines({ ...pending268, state: 'applied', appliedBy: 'move_now' } as MoveCard)).toEqual(['Moved from Tue, Dec 1 · 4–5:30 PM. Everyone was told.', 'Ava came off.'])
    expect(coachOutcomeLines({ ...pending268, state: 'applied', appliedBy: 'answers' } as MoveCard)).toEqual(['Now Tue, Dec 1 · 4:30–6 PM.', 'Ava came off.'])
    expect(coachOutcomeLines({ ...pending268, state: 'ended', endReason: 'kept' } as MoveCard)).toEqual(['You kept Tue, Dec 1 · 4–5:30 PM.'])
    expect(coachOutcomeLines({ ...pending268, state: 'ended', endReason: 'expired' } as MoveCard)).toEqual(['No answer in time. It stays at Tue, Dec 1 · 4–5:30 PM.'])
    expect(coachOutcomeLines({ ...playerAsk150, state: 'applied', coachAnswer: 'yes' } as MoveCard)).toEqual(['You accepted. Now Sun, Dec 6 · 10–11 AM.'])
    expect(coachOutcomeLines({ ...playerAsk150, state: 'ended', endReason: 'declined', coachAnswer: 'no' } as MoveCard)).toEqual(['Cancelled. Everyone involved was told.', 'The new time didn’t work, so this lesson was cancelled.'])
    expect(coachOutcomeLines({ ...playerAsk150, state: 'ended', endReason: 'declined', coachAnswer: 'no', ifDeclined: 'keep' } as MoveCard)).toEqual(['You declined. It stays at Mon, Dec 7 · 5–6 PM.'])
    expect(coachOutcomeLines({ ...coachAsk1v1, state: 'ended', endReason: 'declined', askedBy: 'player', askedByName: 'Ken Ito', coachAnswer: 'no', dates: [{ ...coachAsk1v1.dates[0], kind: 'hitting' }] } as MoveCard)).toEqual(['Cancelled. Everyone involved was told.', 'The new time didn’t work, so this session was cancelled.'])
    expect(coachDeclineCancelLine('Ken', 'session')).toBe('Declined. The session is cancelled. Ken is told.')
    expect(coachDeclineCancelLine('Noah', 'lesson')).toBe('Declined. The lesson is cancelled. Noah is told.')
    expect(panel).toContain('coachDeclineCancelLine(firstName(next.players[0]?.name ?? next.askedByName)')
    expect(coachOutcomeLines({ ...pending268, state: 'ended', endReason: 'declined' } as MoveCard)).toEqual(['No one could make the new time. The class stays at Tue, Dec 1 · 4–5:30 PM.'])
    expect(coachOutcomeLines({ ...pending268, state: 'ended', endReason: 'declined', dates: [{ ...pending268.dates[0], changes: ['place'] }] } as MoveCard)).toEqual(['No one could make the new place. The class stays at Fremont Tennis Center.'])
    expect(coachOutcomeLines({ ...coachAsk1v1, ifDeclined: 'keep' } as MoveCard)).toEqual(['Ken declined. It stays at Mon, Dec 7 · 5–6 PM.'])
    expect(coachOutcomeLines({ ...coachAsk1v1 } as MoveCard)).toEqual(['Ken declined. The lesson is cancelled.'])
    expect(coachOutcomeLines({ ...coachAsk1v1, dates: [{ ...coachAsk1v1.dates[0], kind: 'hitting' }] } as MoveCard)).toEqual(['Ken declined. The session is cancelled.'])
    expect(coachOutcomeLines({ ...coachAsk1v1, state: 'applied', appliedBy: 'answers', endReason: null, players: [{ playerId: 'ply_ken', name: 'Ken Ito', family: null, answer: 'yes', allowed: [] }] } as MoveCard)).toEqual(['Ken accepted. Now Sun, Dec 6 · 10–11 AM.'])
    expect(coachKeptLine(pending268)).toBe('You kept Tue, Dec 1 · 4–5:30 PM.')
  })
  it('cancels with a reason through the coach cancel call', () => {
    expect(coachCancelButton('Tue, Dec 8', 'group')).toBe('Cancel Tue, Dec 8 session')
    expect(cancel).toContain('cancelCoachSession')
    expect(cancel).toContain('reasonKey')
    expect(cancel).toContain('newId()')
  })
})

describe('coach wish matches the server shape', () => {
  it('sends only known fields, courts by id, and the scope', async () => {
    const { readFileSync } = await import('node:fs')
    const sheet = readFileSync('src/components/move-sheet.tsx', 'utf8')
    expect(sheet).toContain("if (scope !== 'one') out.scope = scope")
    expect(sheet).not.toContain('courtStatus')
    expect(sheet).toContain('out.place = { courtId }')
    expect(sheet).not.toContain('{ text: place }')
    expect(sheet).toContain('listCourts')
    expect(sheet).toContain('Keep ${current.place}')
  })
})
