import { describe, expect, it } from 'vitest'
import type { SeriesSession } from '@/api/types.gen'
import { askDateStatusOf, askQuoteOf, askStatusOf, askedDoneLine, atDateTime, bookingDoneLine, bookingSnapshotOf, capacityNoticeOf, cardChargeSentence, changeLines, checkingBookingOf, keepsSpot, classHeader, levelLabel, compactTime, dateButtonLabel, dateNeedsTime, justLine, onceFallbackCents, onceInOf, pastSessionKept, quoteShortOf, repeatUntilDate, resolveDateTarget, seriesPatternLine, sheetFamilyOf, snapshotDiff, splitPicked, seriesFirstPickable, dateNoteOf, titleAges, titleWithAges, waitlistDoneLine, weeklyDoneLine, weeklyLines, weeklyPlanRows, weeklyPriceLine, weeklySentence, whoInLine, yourDateRight, yourDateStateOf } from '@/app/(public)/s/[id]/which-date'

const ZONE = 'America/Los_Angeles'

function session(id: string, startsAt: string, priceCents = 4000, seatsTaken = 2, capacity = 6): SeriesSession {
  const start = new Date(startsAt)
  return {
    id, startsAt: start, endsAt: new Date(start.getTime() + 90 * 60000), priceCents, seatsTaken, capacity,
    kind: 'group', providerName: 'Alex Rivera', timezone: ZONE, title: '3.5 Doubles Clinic',
  } as unknown as SeriesSession
}

const sessions = [
  session('ses_6pm', '2026-12-10T02:00:00Z'),
  session('ses_8pm', '2026-12-10T04:00:00Z'),
  session('ses_16', '2026-12-17T02:00:00Z'),
  session('ses_23', '2026-12-24T02:00:00Z', 4000, 6, 6),
]

describe('which date (298)', () => {
  it('runs a Weekly repeat through the last listed date', () => {
    expect(repeatUntilDate(sessions, 'ses_8pm', ZONE)).toBe('2026-12-23')
    expect(repeatUntilDate(sessions, 'ses_missing', ZONE)).toBeNull()
  })

  it('plans Weekly from the whole picked day, both times included', () => {
    const rows = weeklyPlanRows(sessions, 'ses_8pm', ZONE)
    expect(rows.map((r) => [r.label, r.amountText])).toEqual([
      ['Wed, Dec 9 · 6:00 PM', '$40'],
      ['Wed, Dec 9 · 8:00 PM', '$40'],
      ['Wed, Dec 16 · 6:00 PM', '$40'],
      ['Wed, Dec 23 · 6:00 PM', '$40'],
    ])
    expect(weeklyPlanRows(sessions, 'ses_missing', ZONE)).toEqual([])
  })

  it('reads ?date= from Find, else the first date, else the page itself', () => {
    expect(resolveDateTarget(sessions, '2026-12-16', 'ses_8pm', ZONE)).toBe('ses_16')
    expect(resolveDateTarget(sessions, '2026-12-09', 'ses_16', ZONE)).toBe('ses_6pm')
    expect(resolveDateTarget(sessions, '2026-11-01', 'ses_16', ZONE)).toBe('ses_6pm')
    expect(resolveDateTarget(sessions, undefined, 'ses_16', ZONE)).toBe('ses_16')
    expect(resolveDateTarget([], '2026-12-16', 'ses_16', ZONE)).toBe('ses_16')
  })

  it('shows the time on a date button only when the day has two sessions', () => {
    expect(dateNeedsTime(sessions, 'ses_6pm', ZONE)).toBe(true)
    expect(dateNeedsTime(sessions, 'ses_8pm', ZONE)).toBe(true)
    expect(dateNeedsTime(sessions, 'ses_16', ZONE)).toBe(false)
    expect(dateButtonLabel(sessions[0], ZONE, true)).toBe('Wed, Dec 9 · 6 PM')
    expect(dateButtonLabel(sessions[1], ZONE, true)).toBe('Wed, Dec 9 · 8 PM')
    expect(dateButtonLabel(sessions[2], ZONE, false)).toBe('Wed, Dec 16')
    expect(compactTime(sessions[0].startsAt, ZONE)).toBe('6 PM')
  })

  it('writes the Just line and the class header from the picked date', () => {
    expect(justLine(sessions[1], ZONE)).toBe('Just Wed, Dec 9 · 8–9:30 PM.')
    expect(classHeader(sessions[0], ZONE, true)).toEqual({
      kindLine: 'Group lesson · weekly · up to 6 players',
      priceLine: '$40 per player',
      coachLine: 'Alex Rivera · Wednesdays 6–7:30 PM',
    })
  })

  it('lists a Weekly plan in one sentence with the multiplied price', () => {
    expect(weeklySentence(sessions, 'ses_8pm', ZONE)).toBe('You book Dec 9 at 6 PM and 8 PM, Dec 16, and Dec 23.')
    expect(weeklyPriceLine(4000, 4)).toBe('$40 per lesson × 4')
  })

  it('notices when the date, time, place, price or rules changed before booking', () => {
    const snap = bookingSnapshotOf({
      startsAt: '2026-12-10T02:00:00Z', endsAt: '2026-12-10T03:30:00Z', locationName: 'Rally Park',
      priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['card', 'venmo'],
      timezone: ZONE,
    })
    expect(snapshotDiff(snap, snap)).toEqual([])
    expect(snapshotDiff(snap, { ...snap, startsAt: '2026-12-10T03:00:00Z', endsAt: '2026-12-10T04:30:00Z' })).toEqual(['time'])
    expect(snapshotDiff(snap, { ...snap, startsAt: '2026-12-17T02:00:00Z', endsAt: '2026-12-17T03:30:00Z' })).toEqual(['date'])
    expect(snapshotDiff(snap, { ...snap, place: 'Other courts' })).toEqual(['place'])
    expect(snapshotDiff(snap, { ...snap, priceCents: 4500 })).toEqual(['price'])
    expect(snapshotDiff(snap, { ...snap, windowHours: 48 })).toEqual(['termsHours'])
    expect(snapshotDiff(snap, { ...snap, lateFeePct: 100 })).toEqual(['lateFee'])
    expect(snapshotDiff(snap, { ...snap, methods: ['venmo'] })).toEqual(['details'])
  })

  it('compares the day in the session timezone, not UTC', () => {
    const pacific = (startsAt: string, endsAt: string) => bookingSnapshotOf({
      startsAt, endsAt, locationName: 'Rally Park',
      priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['card'],
      timezone: ZONE,
    })
    // Thu 5 PM -> Fri 9 AM Pacific: same UTC day, but the day changed.
    expect(snapshotDiff(
      pacific('2026-12-11T01:00:00Z', '2026-12-11T02:00:00Z'),
      pacific('2026-12-11T17:00:00Z', '2026-12-11T18:00:00Z'),
    )).toEqual(['date'])
    // Fri 3 PM -> Fri 5 PM Pacific: UTC day differs, but the day is the same.
    expect(snapshotDiff(
      pacific('2026-12-11T23:00:00Z', '2026-12-12T00:00:00Z'),
      pacific('2026-12-12T01:00:00Z', '2026-12-12T02:00:00Z'),
    )).toEqual(['time'])
    // Fri 8:30 AM -> Fri 10 AM Tokyo: UTC day differs, but the day is the same.
    const tokyo = (startsAt: string, endsAt: string) => bookingSnapshotOf({
      startsAt, endsAt, locationName: 'Ariake Tennis Park',
      priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['card'],
      timezone: 'Asia/Tokyo',
    })
    expect(snapshotDiff(
      tokyo('2026-12-10T23:30:00Z', '2026-12-11T00:30:00Z'),
      tokyo('2026-12-11T01:00:00Z', '2026-12-11T02:00:00Z'),
    )).toEqual(['time'])
  })

  it('catches free cancelling ending while the page is open', () => {
    const endsAt = Date.parse('2026-12-14T17:00:00Z')
    const before = bookingSnapshotOf({
      startsAt: '2026-12-15T17:00:00Z', endsAt: '2026-12-15T18:30:00Z', locationName: 'Rally Park',
      priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['card'],
      timezone: ZONE,
    })
    const opened = { ...before, openedAt: endsAt - 60000 }
    expect(snapshotDiff(opened, opened, endsAt - 30000)).toEqual([])
    expect(snapshotDiff(opened, opened, endsAt)).toEqual([])
    expect(snapshotDiff(opened, opened, endsAt + 1000)).toEqual(['freeEnded'])
  })

  it('writes the card sentence for each charging moment', () => {
    const input = {
      windowHours: 24, startsAt: '2026-12-02T23:00:00Z', timeZone: ZONE, priceCents: 9000,
      lateFeePct: 100, cardFeeCents: 300, totalCents: 9300, childFirstName: null as string | null,
    }
    expect(cardChargeSentence({ ...input, timing: 'day_before' })).toBe(
      'Free to cancel until 24 hours before. Your card is charged Tue, Dec 1 at 3 PM, when free cancelling ends. ' +
      'If you cancel later, the late fee is $90, the full price. The $3 card fee isn’t given back.',
    )
    expect(cardChargeSentence({ ...input, timing: 'at_booking' })).toBe(
      'Your card is charged now. Free to cancel until 24 hours before. ' +
      'If you cancel later, the late fee is $90, the full price. The $3 card fee isn’t given back.',
    )
    expect(cardChargeSentence({ ...input, timing: 'after_session' })).toBe('Nothing is charged now. $93 is charged after the lesson.')
    expect(cardChargeSentence({ ...input, timing: 'after_session', childFirstName: 'Leo' })).toContain('Leo has no login. Only you can change or cancel this booking.')
    expect(atDateTime('2026-12-01T23:00:00Z', ZONE)).toBe('Tue, Dec 1 at 3 PM')
  })

  it('names What changed with one sentence per thing, in order', () => {
    const before = bookingSnapshotOf({
      startsAt: '2026-12-10T02:00:00Z', endsAt: '2026-12-10T03:30:00Z', locationName: 'Rally Park',
      priceCents: 4500, cancelWindowHours: 24, lateCancelFeePct: 100, noShowFeePct: 100, methods: ['card', 'venmo'],
      timezone: ZONE,
    })
    const lines = (after: Partial<typeof before>, changed: string[], subject = 'It') =>
      changeLines(before, { ...before, ...after }, changed, 'Alex', ZONE, subject)
    expect(lines({ windowHours: 48 }, ['termsHours'])).toEqual([
      'Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24 hours before.',
    ])
    expect(lines({ priceCents: 4000, lateFeePct: 50 }, ['lateFee'])).toEqual([
      'Alex changed the cancellation terms: the late fee is now $20 (half), not $45 (the full price).',
    ])
    expect(lines({ windowHours: 48, priceCents: 4000, lateFeePct: 50 }, ['termsHours', 'lateFee'])[1]).toBe(
      'The late fee is now $20 (half), not $45 (the full price).',
    )
    expect(lines({ startsAt: '2026-12-02T02:00:00Z', endsAt: '2026-12-02T03:00:00Z' }, ['date'])).toEqual([
      'It moved to Tue, Dec 1 · 6–7 PM.',
    ])
    expect(lines({ startsAt: '2026-12-10T00:30:00Z', endsAt: '2026-12-10T02:00:00Z' }, ['time'])).toEqual([
      'It is now 4:30–6 PM.',
    ])
    expect(lines({ place: 'Central Park Courts' }, ['place'])).toEqual(['It is now at Central Park Courts.'])
    expect(lines({ place: null }, ['place'])).toEqual(['The booking details changed.'])
    expect(lines({ place: null }, ['place', 'details'])).toEqual(['The booking details changed.'])
    expect(lines({ priceCents: 6500 }, ['price'])).toEqual(['It now costs $65, not $45.'])
    expect(lines({ priceCents: 6500 }, ['price'], 'Dec 2')).toEqual(['Dec 2 now costs $65, not $45.'])
    expect(lines({}, ['freeEnded'])).toEqual(['It’s too late to cancel for free now.'])
  })
})

describe('keepsSpot', () => {
  it('counts an open invitation, an offer and a booking for this date, nothing else', () => {
    for (const status of ['invited', 'offered', 'confirmed']) expect(keepsSpot([{ sessionId: 'ses_1', status }], 'ses_1')).toBe(true)
    for (const status of ['held', 'waitlisted', 'requested', 'expired', 'declined']) expect(keepsSpot([{ sessionId: 'ses_1', status }], 'ses_1')).toBe(false)
    expect(keepsSpot([{ sessionId: 'ses_2', status: 'invited' }], 'ses_1')).toBe(false)
    expect(keepsSpot([], 'ses_1')).toBe(false)
  })

  it('decides whether the page back from the card says the spot is gone', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('src/app/(public)/s/[id]/page.tsx', 'utf8')).toContain(') : signedIn && !keepsSpot(mineUpcoming, session.id) && (')
  })
})

describe('checkingBookingOf', () => {
  it('finds the booking whose payment is still checking', () => {
    const rows = [{ id: 'a', pendingPayment: false }, { id: 'b', pendingPayment: true }]
    expect(checkingBookingOf(rows)?.id).toBe('b')
    expect(checkingBookingOf([{ id: 'a' }])).toBeUndefined()
    expect(checkingBookingOf([])).toBeUndefined()
  })
})

describe('level line (s/[id])', () => {
  it('names the level range, or nothing without a system', () => {
    expect(levelLabel('ntrp', 3.0, 4.0)).toBe('NTRP 3.0–4.0')
    expect(levelLabel('utr', 6, 8)).toBe('UTR 6–8')
    expect(levelLabel('wtn', 20, null)).toBe('WTN 20+')
    expect(levelLabel(null, 3.0, 4.0)).toBeNull()
    expect(levelLabel('ntrp', null, null)).toBe('NTRP')
  })
})

describe('classHeader series pattern (298)', () => {
  it('says 1 player for a lesson that holds a single player', () => {
    const alone = { ...sessions[0], kind: 'private' as const, capacity: 1 }
    expect(classHeader(alone, ZONE, true).kindLine).toBe('Private lesson · weekly · 1 player')
    expect(classHeader({ ...alone, kind: 'hitting' as const }, ZONE, false).kindLine).toMatch(/ · 1 player$/)
    expect(classHeader({ ...alone, capacity: 2 }, ZONE, true).kindLine).toBe('Private lesson · weekly · up to 2 players')
  })

  it('keeps the class time after a move', () => {
    const moved = session('ses_moved', '2026-12-11T02:00:00Z')
    expect(classHeader(moved, ZONE, true).coachLine).toBe('Alex Rivera · Thursdays 6–7:30 PM')
    expect(classHeader(moved, ZONE, true, { weekday: 3, startTime: '18:00' }).coachLine).toBe('Alex Rivera · Wednesdays 6–7:30 PM')
    expect(classHeader(moved, ZONE, true, { weekday: 9, startTime: '18:00' }).coachLine).toBe('Alex Rivera · Thursdays 6–7:30 PM')
  })
})

describe('ask-to-join mapping', () => {
  it('maps booking statuses to ask states', () => {
    expect(askStatusOf('requested')).toBe('asked')
    expect(askStatusOf('waitlisted')).toBe('waiting')
    expect(askStatusOf('offered')).toBe('offered')
    expect(askStatusOf('invited')).toBe('invited')
    expect(askStatusOf('confirmed')).toBe('booked')
    expect(askStatusOf('cancelled')).toBe('free')
    expect(askStatusOf('nope')).toBe('free')
  })
  it('adapts the generated quote to the panel shape', () => {
    const q = askQuoteOf({
      version: 'v3', sessionId: 'ses_1', startsAt: new Date('2026-12-10T02:00:00Z'), endsAt: new Date('2026-12-10T03:30:00Z'),
      place: null, priceCents: 4000, spotsLeft: 2, capacity: 6, levelNote: null, owesIfAcceptedCents: 4000,
      freeCancelUntil: new Date('2026-12-09T02:00:00Z'), lateCancelCents: 2000, cancelState: 'free_until', cancelWindowHours: 24,
    } as never)
    expect(q.startsAt).toBe('2026-12-10T02:00:00.000Z')
    expect(q.place).toBe('')
    expect(q.levelNote).toBe('')
    expect(q.freeCancelUntil).toBe('2026-12-09T02:00:00.000Z')
  })
})

describe('bookingDoneLine (8)', () => {
  const outcome = (over: { booked?: number; waitlisted?: number; requested?: number; message?: string; position?: number | null; askedSubject?: 'you' | 'they' | string; title?: string; who?: string[] }) => ({
    booked: 0, waitlisted: 0, requested: 0, message: '', position: null, askedSubject: 'they' as const, title: 'Saturday Match Play', who: ['Me'] as string[], ...over,
  })
  it('words each answer of the server', () => {
    expect(bookingDoneLine(outcome({ booked: 1, message: 'Mia is booked.' }), 'Alex')).toBe('You’re booked. Alex was told.')
    expect(bookingDoneLine(outcome({ waitlisted: 1, message: 'Lee is on the waitlist.', position: 3 }), 'Alex')).toBe('You’re on the waitlist for Saturday Match Play.')
    expect(bookingDoneLine(outcome({ waitlisted: 1, message: 'Lee is on the waitlist.', who: ['Noah'] }), 'Alex')).toBe('Noah is on the waitlist for Saturday Match Play.')
    expect(bookingDoneLine(outcome({ waitlisted: 2, who: ['Noah', 'Leo'] }), 'Alex')).toBe('Noah and Leo are on the waitlist for Saturday Match Play.')
    expect(bookingDoneLine(outcome({ requested: 1, message: 'Mia needs Alex’s OK, so we’ve asked Alex.' }), 'Alex')).toBe('Sent. Alex answers first. Nothing is charged until they’re in.')
    expect(bookingDoneLine(outcome({ booked: 1, waitlisted: 1, message: 'Noah is booked. Leo is on the waitlist.', position: 2 }), 'Alex')).toBe('Noah is booked. Leo is on the waitlist.')
  })
  it('words the asked answer for one or many', () => {
    expect(askedDoneLine('Alex', 'you')).toBe('Sent. Alex answers first. Nothing is charged until you’re in.')
    expect(askedDoneLine('Alex', 'Leo')).toBe('Sent. Alex answers first. Nothing is charged until Leo is in.')
    expect(bookingDoneLine(outcome({ requested: 1, askedSubject: 'you' }), 'Alex')).toBe('Sent. Alex answers first. Nothing is charged until you’re in.')
  })
})

describe('sheetFamilyOf (58)', () => {
  const member = (over = {}) => ({
    id: 'ply_1', displayName: 'Noah Kim', guardianUserId: 'usr_1', needsRatingOrTier: false,
    eligibility: { eligible: true, needsApproval: false, reason: null, message: null }, ...over,
  })
  it('marks booked players and drops them for hitting', () => {
    const noah = member({ id: 'noah' })
    const taylor = member({ id: 'taylor', displayName: 'Taylor Kim' })
    const group = sheetFamilyOf([noah, taylor], ['noah'], false)
    expect(group.map((p) => [p.name, p.blocked])).toEqual([
      ['Noah Kim', 'Already booked for this date.'],
      ['Taylor Kim', null],
    ])
    expect(sheetFamilyOf([noah, taylor], ['noah'], true).map((p) => p.id)).toEqual(['taylor'])
  })
  it('keeps rating-missing players bookable with their note', () => {
    const [me] = sheetFamilyOf([member({ id: 'me', displayName: 'Dave Kim', guardianUserId: null, needsRatingOrTier: true })], [], false)
    expect(me.blocked).toBeNull()
    expect(me.junior).toBe(false)
  })
})

describe('round 3 (194)', () => {
  it('reads onceIn when the quote carries it', () => {
    const once = { playerIds: ['ply_1'], lines: [{ label: 'Mia · Dec 5', amountText: '$35' }], totalCents: 7000, totalText: '$70' }
    expect(onceInOf({ onceIn: once })).toEqual(once)
    expect(onceInOf({ onceIn: null })).toBeNull()
    expect(onceInOf({})).toBeNull()
    expect(onceInOf(null)).toBeNull()
    expect(onceFallbackCents(3500, 1, 2)).toBe(7000)
    expect(onceFallbackCents(3500, 4, 2)).toBe(28000)
  })
  it('splits picked players into bookable and needy', () => {
    const family = [
      { id: 'noah', needsApproval: false },
      { id: 'leo', needsApproval: true },
    ]
    expect(splitPicked(family, ['noah', 'leo'])).toEqual({ bookableIds: ['noah'], needyIds: ['leo'] })
    expect(splitPicked(family, ['leo'])).toEqual({ bookableIds: [], needyIds: ['leo'] })
  })
  it('strips the doubled owes sentence from the level note', () => {
    const q = askQuoteOf({
      version: 'v3', sessionId: 'ses_1', startsAt: new Date('2026-12-10T02:00:00Z'), endsAt: new Date('2026-12-10T03:30:00Z'),
      place: null, priceCents: 4500, spotsLeft: 2, capacity: 6,
      levelNote: 'This group is UTR 6–8. You’re NTRP 3.5, so Alex answers first. Nothing is charged until you’re in. If Alex accepts, you owe $45.',
      owesIfAcceptedCents: 4500,
      freeCancelUntil: new Date('2026-12-09T02:00:00Z'), lateCancelCents: 2000, cancelState: 'free_until', cancelWindowHours: 24,
    } as never)
    expect(q.levelNote).toBe('This group is UTR 6–8. You’re NTRP 3.5, so Alex answers first. Nothing is charged until you’re in.')
  })
})

describe('askDateStatusOf (285)', () => {
  const booking = (over: { sessionId?: string; playerId?: string | null; status?: string; position?: number | null }) => ({
    sessionId: 'ses_7', playerId: 'leo', status: 'requested', position: null,
    offerExpiresAt: null, holdExpiresAt: null, ...over,
  })
  it('marks requested and waitlisted dates per asker', () => {
    const askers = new Set(['leo'])
    expect(askDateStatusOf('ses_7', [booking({})], askers).status).toBe('asked')
    expect(askDateStatusOf('ses_8', [booking({})], askers).status).toBe('free')
    expect(askDateStatusOf('ses_7', [booking({ playerId: 'noah' })], askers).status).toBe('free')
    expect(askDateStatusOf('ses_7', [booking({ status: 'waitlisted', position: 2 })], askers)).toEqual({ status: 'waiting', position: 2, heldUntil: null })
  })
})

describe('pastSessionKept', () => {
  const booking = (status: string, endsAt: string) => ({ status, session: { endsAt: new Date(endsAt) } })
  it('keeps only ended, uncancelled lessons', () => {
    const now = new Date('2026-12-02T00:00:00Z')
    expect(pastSessionKept(booking('attended', '2026-12-01T02:00:00Z'), now)).toBe(true)
    expect(pastSessionKept(booking('cancelled', '2026-12-08T02:00:00Z'), now)).toBe(false)
    expect(pastSessionKept(booking('cancelled', '2026-11-20T02:00:00Z'), now)).toBe(false)
    expect(pastSessionKept(booking('confirmed', '2026-12-08T02:00:00Z'), now)).toBe(false)
    expect(pastSessionKept({ status: 'attended', session: { endsAt: '2026-12-01T02:00:00Z' } }, now)).toBe(true)
    expect(pastSessionKept({ status: 'confirmed', session: { endsAt: '2026-12-08T02:00:00Z' } }, now)).toBe(false)
  })
})

describe('your dates (flow 8)', () => {
  it('states each date', () => {
    expect(yourDateStateOf('confirmed')).toBe('booked')
    expect(yourDateStateOf('waitlisted')).toBe('waitlist')
    expect(yourDateStateOf('offered')).toBe('opened')
    expect(yourDateStateOf('requested')).toBe('asked')
    expect(yourDateStateOf('invited')).toBe('invited')
    expect(yourDateStateOf('cancelled')).toBeNull()
    expect(yourDateRight('booked', 'Alex', null)).toBe('Already booked')
    expect(yourDateRight('waitlist', 'Alex', 3)).toBe('On the waitlist · #3')
    expect(yourDateRight('asked', 'Alex', null)).toBe('Asked · waiting for Alex')
    expect(yourDateRight('opened', 'Alex', null)).toBe('A spot opened')
    expect(yourDateRight('opened', 'Alex', null, 'Thu, Dec 31 at 9 AM')).toBe('A spot opened · held until Thu, Dec 31 at 9 AM')
  })
  it('picks the first date anyone can still take', () => {
    const dates = [{ id: 'nov30' }, { id: 'dec7' }]
    const bookings = [{ sessionId: 'nov30', playerId: 'noah', status: 'confirmed' }]
    expect(seriesFirstPickable(dates, bookings, ['noah', 'leo'])).toBe('nov30')
    expect(seriesFirstPickable(dates, [...bookings, { sessionId: 'nov30', playerId: 'leo', status: 'requested' }], ['noah', 'leo'])).toBe('dec7')
    expect(seriesFirstPickable(dates, [...bookings, { sessionId: 'nov30', playerId: 'leo', status: 'cancelled' }], ['noah', 'leo'])).toBe('nov30')
  })
  it('greys a date that is done for everybody', () => {
    const members = ['maya']
    expect(dateNoteOf('nov30', [{ sessionId: 'nov30', playerId: 'maya', status: 'requested', position: null }], members, 'Alex')).toEqual({ grey: true, note: 'Asked · waiting for Alex' })
    expect(dateNoteOf('dec7', [{ sessionId: 'nov30', playerId: 'maya', status: 'requested', position: null }], members, 'Alex')).toEqual({ grey: false, note: null })
    expect(dateNoteOf('nov30', [{ sessionId: 'nov30', playerId: 'noah', status: 'confirmed', position: null }], ['noah', 'leo'], 'Alex')).toEqual({ grey: false, note: null })
    expect(dateNoteOf('nov30', [{ sessionId: 'nov30', playerId: 'maya', status: 'invited', position: null }], members, 'Alex')).toEqual({ grey: false, note: null })
  })
  it('words the waitlist toast per who joined', () => {
    expect(waitlistDoneLine('Saturday Match Play', ['Me'])).toBe('You’re on the waitlist for Saturday Match Play.')
    expect(waitlistDoneLine('Saturday Match Play', ['Noah'])).toBe('Noah is on the waitlist for Saturday Match Play.')
    expect(waitlistDoneLine('Saturday Match Play', ['Noah', 'Leo', 'Mia'])).toBe('Noah, Leo and Mia are on the waitlist for Saturday Match Play.')
  })
})

describe('weeklyLines (flow 8)', () => {
  const ZONE = 'America/Los_Angeles'
  const d = (sessionId: string, startsAt: string, status: string, priceCents = 2500) => ({ sessionId, startsAt, status, priceCents })
  it('splits booked and full dates per the mock', () => {
    const players = [{ playerId: 'lee', dates: [d('dec4', '2026-12-04T19:00:00Z', 'book'), d('dec11', '2026-12-11T19:00:00Z', 'wait')] }]
    const week = weeklyLines(players, ['lee'], ZONE)
    expect(week.lines).toEqual(['You book Dec 4.', 'Dec 11 is full, so you join the waitlist for that one.'])
    expect(week.booked).toEqual([{ label: 'Dec 4', priceCents: 2500, startsAt: '2026-12-04T19:00:00Z', spots: 1, who: null }])
    expect(weeklyDoneLine(['Dec 4'], ['Dec 11'])).toBe('Booked Dec 4. On the waitlist for Dec 11, at no charge.')
  })
  it('joins two full dates and spots one free place for two', () => {
    const players = [{ playerId: 'lee', dates: [d('d11', '2026-12-11T19:00:00Z', 'wait'), d('d18', '2026-12-18T19:00:00Z', 'wait')] }]
    expect(weeklyLines(players, ['lee'], ZONE).lines).toEqual(['Dec 11 and Dec 18 are full, so you join the waitlist for those.'])
    const mixed = [
      { playerId: 'noah', dates: [d('d11', '2026-12-11T19:00:00Z', 'book')] },
      { playerId: 'leo', dates: [d('d11', '2026-12-11T19:00:00Z', 'wait')] },
    ]
    expect(weeklyLines(mixed, ['noah', 'leo'], ZONE).lines).toEqual(['Dec 11 doesn’t have room for both, so you join the waitlist for that one.'])
    expect(weeklyDoneLine(['Dec 4'], [])).toBeNull()
  })
  it('keeps a date that only one child gets, with the name', () => {
    const nameOf = (id: string) => ({ mia: 'Mia', leo: 'Leo', me: 'me' })[id] ?? null
    const players = [
      { playerId: 'leo', dates: [d('d6', '2026-12-06T17:00:00Z', 'book', 3000), d('d13', '2026-12-13T17:00:00Z', 'booked', 3000), d('d20', '2026-12-20T17:00:00Z', 'wait', 3000)] },
      { playerId: 'mia', dates: [d('d6', '2026-12-06T17:00:00Z', 'book', 3000), d('d13', '2026-12-13T17:00:00Z', 'book', 3000), d('d20', '2026-12-20T17:00:00Z', 'booked', 3000)] },
    ]
    const week = weeklyLines(players, ['mia', 'leo'], ZONE, nameOf)
    expect(week.bookLine).toBe('You book Dec 6, and Dec 13 for Mia.')
    expect(week.lines).toEqual(['You book Dec 6, and Dec 13 for Mia.', 'Dec 20 for Leo is full, so you join the waitlist for that one.'])
    expect(week.booked.map((b) => [b.label, b.spots, b.who, b.priceCents * b.spots])).toEqual([['Dec 6', 2, null, 6000], ['Dec 13', 1, 'Mia', 3000]])
    expect([week.spots, week.waitCount]).toEqual([3, 1])
    expect(week.alreadyOn).toEqual([{ playerId: 'leo', parts: ['Dec 13'] }, { playerId: 'mia', parts: ['Dec 20'] }])
  })
  it('names every child of a date when three are asked and one is missing', () => {
    const names = { mia: 'Mia', leo: 'Leo', me: 'me' } as Record<string, string>
    const on = (id: string, second: string) => ({ playerId: id, dates: [d('d6', '2026-12-06T17:00:00Z', 'book', 3000), d('d13', '2026-12-13T17:00:00Z', second, 3000)] })
    const week = weeklyLines([on('mia', 'book'), on('leo', 'book'), on('me', 'busy')], ['mia', 'leo', 'me'], ZONE, (id) => names[id] ?? null)
    expect(week.bookLine).toBe('You book Dec 6, and Dec 13 for Mia and Leo.')
    expect(week.spots).toBe(5)
  })
  it('names nobody when every child gets every date', () => {
    const on = (id: string) => ({ playerId: id, dates: [d('d6', '2026-12-06T17:00:00Z', 'book', 3000), d('d13', '2026-12-13T17:00:00Z', 'book', 3000)] })
    const week = weeklyLines([on('mia'), on('leo')], ['mia', 'leo'], ZONE, () => 'Mia')
    expect([week.bookLine, week.spots, week.booked.every((b) => b.who === null && b.spots === 2)]).toEqual(['You book Dec 6 and Dec 13.', 4, true])
  })
  it('groups a shared day with times and names booked dates (298)', () => {
    const players = [{ playerId: 'priya', dates: [
      d('d9a', '2026-12-09T18:00:00-08:00', 'book', 4000),
      d('d9b', '2026-12-09T20:00:00-08:00', 'booked', 4000),
      d('d16', '2026-12-16T18:00:00-08:00', 'book', 4000),
      d('d23', '2026-12-23T18:00:00-08:00', 'book', 4000),
    ] }]
    const week = weeklyLines(players, ['priya'], ZONE)
    expect(week.bookLine).toBe('You book Dec 9 at 6 PM, Dec 16 and Dec 23.')
    expect(week.alreadyOn).toEqual([{ playerId: 'priya', parts: ['Dec 9 at 8 PM'] }])
    expect(week.booked.map((b) => b.label)).toEqual(['Dec 9 at 6 PM', 'Dec 16', 'Dec 23'])
    const all = [{ playerId: 'priya', dates: [
      d('d9a', '2026-12-09T18:00:00-08:00', 'book', 4000),
      d('d9b', '2026-12-09T20:00:00-08:00', 'book', 4000),
      d('d16', '2026-12-16T18:00:00-08:00', 'book', 4000),
      d('d23', '2026-12-23T18:00:00-08:00', 'book', 4000),
    ] }]
    expect(weeklyLines(all, ['priya'], ZONE).bookLine).toBe('You book Dec 9 at 6 PM and 8 PM, Dec 16, and Dec 23.')
    expect(weeklyLines(all, ['priya'], ZONE).alreadyOn).toEqual([])
  })
})

describe('capacityNoticeOf (flow 6)', () => {
  it('words what is left', () => {
    expect(capacityNoticeOf(1)).toBe('Only 1 spot is left. Nothing was booked or charged.')
    expect(capacityNoticeOf(2)).toBe('Only 2 spots are left. Nothing was booked or charged.')
    expect(capacityNoticeOf(0)).toBe('The last spot was just taken. Nothing was booked or charged.')
  })
})

describe('quoteShortOf (flow 6)', () => {
  it('spots a player the quote does not cover', () => {
    expect(quoteShortOf([{ status: 'ok' }, { status: 'ok' }])).toBe(false)
    expect(quoteShortOf([{ status: 'ok' }, { status: 'full' }])).toBe(true)
    expect(quoteShortOf(null)).toBe(false)
  })
})

describe('class card lines (evd 2-3)', () => {
  it('words ages, the weekly pattern and who is in', () => {
    expect(titleAges(10, 14)).toBe(' (10–14)')
    expect(titleAges(null, null)).toBe('')
    expect(seriesPatternLine([2, 4], '16:00', '2026-12-01T16:00:00-08:00', '2026-12-01T17:30:00-08:00', ZONE)).toBe('Tue and Thu 4–5:30 PM')
    expect(seriesPatternLine([3], '18:00', '2026-12-02T18:00:00-08:00', '2026-12-02T19:30:00-08:00', ZONE)).toBe('Wednesdays 6–7:30 PM')
    expect(whoInLine(['Noah'])).toBe('Noah is in')
    expect(whoInLine(['Noah', 'Leo'])).toBe('Noah and Leo are in')
  })
})

describe('titleWithAges (58)', () => {
  it('adds ages once and skips titles that already carry them', () => {
    expect(titleWithAges('Little Aces', 6, 9)).toBe('Little Aces (6–9)')
    expect(titleWithAges('Little Aces (6–9)', 6, 9)).toBe('Little Aces (6–9)')
    expect(titleWithAges('Junior Development (10-14)', 10, 14)).toBe('Junior Development (10-14)')
    expect(titleWithAges('Adults (18+)', 18, null)).toBe('Adults (18+)')
    expect(titleWithAges('Cardio Tennis', null, null)).toBe('Cardio Tennis')
  })
})

describe('weekly pay rows', () => {
  const first = (id: string | null) => (id === 'p-noah' ? 'Noah' : id === 'p-leo' ? 'Leo' : null)
  const book = (startsAt: string, priceCents: number, feeCents: number, chargeAt: string | null | undefined, sessionId: string): { sessionId: string | null; startsAt: string | null; endsAt: string | null; priceCents: number; feeCents: number; chargeAt: string | null | undefined; status: string } => ({ sessionId, startsAt, endsAt: null, priceCents, feeCents, chargeAt, status: 'book' })
  const wait = (startsAt: string, sessionId: string) => ({ sessionId, startsAt, endsAt: null, priceCents: 4000, feeCents: 0, chargeAt: null, status: 'wait' })
  it('charges each date the day before, waitlist free', async () => {
    const { weeklyPayRows } = await import('@/app/(public)/s/[id]/which-date')
    const rows = weeklyPayRows([
      { playerId: 'p-noah', name: 'Noah Kim', dates: [
        book('2026-12-03T02:00:00Z', 4000, 151, '2026-12-02T02:00:00Z', 'ses_d2'),
        wait('2026-12-10T02:00:00Z', 'ses_d9'),
        book('2026-12-17T02:00:00Z', 4000, 151, '2026-12-16T02:00:00Z', 'ses_d16'),
        book('2026-12-24T02:00:00Z', 4000, 151, '2026-12-23T02:00:00Z', 'ses_d23'),
      ] },
    ], ['p-noah'], first, true, 24, ZONE)
    expect(rows).toEqual([
      { left: 'Wed, Dec 2', right: '$41.51 on Tue, Dec 1 at 6 PM' },
      { left: 'Waitlist', right: 'Dec 9 · no charge' },
      { left: 'Wed, Dec 16', right: '$41.51 on Tue, Dec 15 at 6 PM' },
      { left: 'Wed, Dec 23', right: '$41.51 on Tue, Dec 22 at 6 PM' },
    ])
  })
  it('charges a near first date now', async () => {
    const { weeklyPayRows } = await import('@/app/(public)/s/[id]/which-date')
    const rows = weeklyPayRows([
      { playerId: 'p-noah', name: 'Noah Kim', dates: [book('2026-12-01T02:00:00Z', 4500, 166, null, 'ses_d0')] },
    ], ['p-noah'], first, true, 24, ZONE)
    expect(rows).toEqual([{ left: 'Mon, Nov 30, less than 24 hours away', right: '$46.66 now' }])
  })
  it('combines two children and names a partial date', async () => {
    const { weeklyPayRows } = await import('@/app/(public)/s/[id]/which-date')
    const rows = weeklyPayRows([
      { playerId: 'p-noah', name: 'Noah Kim', dates: [book('2026-12-03T02:00:00Z', 3500, 136, '2026-12-02T02:00:00Z', 'ses_d2')] },
      { playerId: 'p-leo', name: 'Leo Kim', dates: [
        book('2026-12-03T02:00:00Z', 3500, 136, '2026-12-02T02:00:00Z', 'ses_d2'),
        book('2026-12-10T00:00:00Z', 3500, 136, '2026-12-09T00:00:00Z', 'ses_d9'),
      ] },
    ], ['p-noah', 'p-leo'], first, true, 24, ZONE)
    expect(rows).toEqual([
      { left: 'Wed, Dec 2', right: '$72.72 on Tue, Dec 1 at 6 PM' },
      { left: 'Wed, Dec 9 · Leo', right: '$36.36 on Tue, Dec 8 at 4 PM' },
    ])
  })
  it('names no fee or time off card', async () => {
    const { weeklyPayRows } = await import('@/app/(public)/s/[id]/which-date')
    const rows = weeklyPayRows([
      { playerId: 'p-noah', name: 'Noah Kim', dates: [book('2026-12-03T02:00:00Z', 4000, 0, '2026-12-02T02:00:00Z', 'ses_d2')] },
    ], ['p-noah'], first, false, 24, ZONE)
    expect(rows).toEqual([{ left: 'Wed, Dec 2', right: '$40' }])
  })
})

describe('weekly sentences', () => {
  it('promises per-lesson charges', async () => {
    const { weeklyCardSentence, weeklyOutsideSentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, firstNear: false, playerCount: 1 })).toBe(
      'Each lesson is free to cancel until 24 hours before. That is when your card is charged for it. If you cancel a lesson later, the late fee is $20, half the price. Its card fee isn’t given back.')
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, firstNear: true, playerCount: 1 })).toBe(
      'The first lesson is less than 24 hours away, so it can’t be cancelled for free and is charged now. The others are free to cancel until 24 hours before. That is when your card is charged for them. If you cancel a lesson later, the late fee is $20, half the price. Its card fee isn’t given back.')
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, firstNear: false, playerCount: 2 })).toContain('for each player')
    expect(weeklyOutsideSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, coachFirst: 'Alex', playerCount: 1 })).toBe(
      'Each lesson is free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel a lesson later, the late fee is $20, half the price.')
  })
})

describe('weekly off-card rows', () => {
  it('names no charge time off card even when the server sends none', async () => {
    const { weeklyPayRows } = await import('@/app/(public)/s/[id]/which-date')
    const rows = weeklyPayRows([
      { playerId: 'p-noah', name: 'Noah Kim', dates: [{ sessionId: 'ses_d2', startsAt: '2026-12-03T02:00:00Z', endsAt: null, priceCents: 4000, feeCents: 0, chargeAt: null, status: 'book' }] },
    ], ['p-noah'], () => 'Noah', false, 24, ZONE)
    expect(rows).toEqual([{ left: 'Wed, Dec 2', right: '$40' }])
  })
})

describe('single pay note', () => {
  const START = '2026-12-03T02:00:00.000Z'
  const FREE_NOW = Date.parse('2026-12-01T00:25:00.000Z')
  const LATE_NOW = Date.parse('2026-12-02T12:00:00.000Z')
  const base = { priceCents: 4000, windowHours: 24, startsAt: START, coachFirst: 'Alex', timeZone: ZONE, kind: 'group', cardFeeCents: 151, childFirstName: null as string | null }
  const free = { ...base, feePct: 50, nowMs: FREE_NOW, cardTiming: 'at_booking' as const }
  const late = { ...base, feePct: 50, nowMs: LATE_NOW, cardTiming: 'at_booking' as const }
  const nothing = { ...base, feePct: 0, nowMs: FREE_NOW, cardTiming: 'at_booking' as const }
  it('tells the free cells', async () => {
    const { singlePaySentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(singlePaySentence({ ...free, method: 'card' })).toBe('Free to cancel until 24 hours before. Your card is charged now. If you cancel later, the late fee is $20, half the price. The $1.51 card fee isn’t given back.')
    expect(singlePaySentence({ ...free, method: 'venmo' })).toBe('Free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel later, the late fee is $20, half the price.')
    expect(singlePaySentence({ ...free, method: 'cash' })).toBe('Free to cancel until 24 hours before. If you cancel later, you still owe $20, half the price.')
    expect(singlePaySentence({ ...free, method: 'prepaid' })).toBe('Free to cancel until 24 hours before. Cancel by then and you get the prepaid lesson back. If you cancel later, it’s used up.')
  })
  it('tells the late cells', async () => {
    const { singlePaySentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(singlePaySentence({ ...late, method: 'card' })).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. If you cancel: $20 late fee, $20 back. The $1.51 card fee isn’t given back.')
    expect(singlePaySentence({ ...late, method: 'zelle' })).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $20 late fee, Alex sends $20 back.')
    expect(singlePaySentence({ ...late, method: 'cash' })).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel, you still owe $20.')
    expect(singlePaySentence({ ...late, method: 'prepaid' })).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back.')
  })
  it('tells the no-fee cells', async () => {
    const { singlePaySentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(singlePaySentence({ ...nothing, method: 'card' })).toBe('Free to cancel until it starts. Your card is charged now.')
    expect(singlePaySentence({ ...nothing, method: 'venmo' })).toBe('Free to cancel until it starts. Cancel by then and Alex pays you back.')
    expect(singlePaySentence({ ...nothing, method: 'cash' })).toBe('Free to cancel until it starts.')
    expect(singlePaySentence({ ...nothing, method: 'prepaid' })).toBe('Free to cancel until it starts. Cancel by then and you get the prepaid lesson back.')
  })
  it('keeps the edges: exact hour, day-before, full fee, two children', async () => {
    const { singlePaySentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(singlePaySentence({ ...free, method: 'card', nowMs: Date.parse('2026-12-02T02:00:00.000Z') })).toContain('Free to cancel until 24 hours before.')
    expect(singlePaySentence({ ...free, method: 'card', cardTiming: 'day_before' })).toBe('Free to cancel until 24 hours before. Your card is charged Tue, Dec 1 at 6 PM, when free cancelling ends. If you cancel later, the late fee is $20, half the price. The $1.51 card fee isn’t given back.')
    expect(singlePaySentence({ ...late, method: 'card', feePct: 100, priceCents: 4000 })).toBe('It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. If you cancel: $40 late fee, nothing back. The $1.51 card fee isn’t given back.')
    expect(singlePaySentence({ ...free, method: 'card', priceCents: 8000, cardFeeCents: 302 })).toContain('the late fee is $40, half the price. The $3.02 card fee isn’t given back.')
    expect(singlePaySentence({ ...free, method: 'card', cardTiming: 'after_session' })).toBe('Nothing is charged now. $41.51 is charged after the lesson.')
    expect(singlePaySentence({ ...late, method: 'card', cardTiming: 'after_session' })).toContain('It’s less than 24 hours away, so it can’t be cancelled for free. Nothing is charged now.')
    expect(singlePaySentence({ ...free, method: 'card', childFirstName: 'Noah' })).toContain('Noah has no login. Only you can change or cancel this booking.')
    expect(singlePaySentence({ ...free, method: 'prepaid', kind: 'hitting' })).toContain('prepaid session back')
  })
})

describe('single pay note matches the server', () => {
  it('says the server sentences word for word', async () => {
    const { readFileSync } = await import('node:fs')
    const { singlePaySentence } = await import('@/app/(public)/s/[id]/which-date')
    const goldens = JSON.parse(readFileSync('tests/fixtures/pay-terms.json', 'utf8'))
    const cases = [
      { key: 'fee50_free', feePct: 50, nowMs: goldens.freeMs },
      { key: 'fee50_late', feePct: 50, nowMs: goldens.lateMs },
      { key: 'fee0_free', feePct: 0, nowMs: goldens.freeMs },
    ] as const
    for (const c of cases) {
      for (const method of ['card', 'venmo', 'zelle', 'cash', 'prepaid'] as const) {
        expect(singlePaySentence({
          method, priceCents: 4000, windowHours: 24, feePct: c.feePct, startsAt: goldens.startsAt,
          nowMs: c.nowMs, cardTiming: 'at_booking', coachFirst: 'Alex', timeZone: goldens.timeZone,
          kind: 'private', cardFeeCents: 151, childFirstName: null,
        })).toBe(goldens.cases[c.key][method])
      }
    }
  })
})

describe('weekly nothing and near', () => {
  it('frees every lesson when nothing is kept', async () => {
    const { weeklyCardSentence, weeklyOutsideSentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 0, firstNear: false, playerCount: 1 })).toBe('Every lesson is free to cancel until it starts. Your card is charged once per lesson, as listed above.')
    expect(weeklyOutsideSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 0, coachFirst: 'Alex', playerCount: 1 })).toBe('Every lesson is free to cancel until it starts. Cancel by then and Alex pays you back.')
    expect(weeklyCardSentence({ windowHours: 0, priceCents: 4000, lateFeePct: 50, firstNear: false, playerCount: 1 })).toBe('Every lesson is free to cancel until it starts. Your card is charged once per lesson, as listed above.')
    expect(weeklyOutsideSentence({ windowHours: 0, priceCents: 4000, lateFeePct: 50, coachFirst: 'Alex', playerCount: 2 })).toBe('Every lesson is free to cancel until it starts. Cancel by then and Alex pays you back.')
  })
  it('tells outside payers about a near first lesson', async () => {
    const { weeklyOutsideSentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(weeklyOutsideSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, coachFirst: 'Alex', playerCount: 1, firstNear: true })).toBe('The first lesson is less than 24 hours away, so it can’t be cancelled for free. The others are free to cancel until 24 hours before. Cancel by then and Alex pays you back. If you cancel a lesson later, the late fee is $20, half the price.')
  })
  it('names each late fee when dates cost differently', async () => {
    const { weeklyCardSentence, weeklyOutsideSentence } = await import('@/app/(public)/s/[id]/which-date')
    const dates = [{ startsAt: '2026-12-06T02:00:00Z', priceCents: 3500 }, { startsAt: '2026-12-13T02:00:00Z', priceCents: 4000 }]
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, firstNear: false, playerCount: 1, datePrices: dates, timeZone: ZONE })).toContain('the late fee is half its price: $17.50 for Dec 5 and $20 for Dec 12')
    expect(weeklyOutsideSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, coachFirst: 'Alex', playerCount: 1, datePrices: dates, timeZone: ZONE })).toContain('the late fee is half its price: $17.50 for Dec 5 and $20 for Dec 12')
    expect(weeklyCardSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, firstNear: false, playerCount: 1, datePrices: [{ startsAt: '2026-12-06T02:00:00Z', priceCents: 4000 }], timeZone: ZONE })).toContain('the late fee is $20, half the price.')
  })
})

describe('weekly cash', () => {
  it('owes the late fee without payback', async () => {
    const { weeklyCashSentence } = await import('@/app/(public)/s/[id]/which-date')
    expect(weeklyCashSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, playerCount: 1 })).toBe('Each lesson is free to cancel until 24 hours before. If you cancel a lesson later, the late fee is $20, half the price.')
    expect(weeklyCashSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, playerCount: 1, firstNear: true })).toBe('The first lesson is less than 24 hours away, so it can’t be cancelled for free. The others are free to cancel until 24 hours before. If you cancel a lesson later, the late fee is $20, half the price.')
    expect(weeklyCashSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 0, playerCount: 1 })).toBe('Every lesson is free to cancel until it starts.')
    expect(weeklyCashSentence({ windowHours: 24, priceCents: 4000, lateFeePct: 50, playerCount: 2 })).toContain('for each player')
  })
})

describe('waitlist never reports sent (298)', () => {
  it('reports only a real tap on I have sent it', async () => {
    const { reportsSent } = await import('@/app/(public)/s/[id]/which-date')
    const open = { creditPays: false, free: false, full: false, allWait: false }
    expect(reportsSent({ ...open, method: 'venmo' })).toBe(true)
    expect(reportsSent({ ...open, method: 'zelle' })).toBe(true)
    expect(reportsSent({ ...open, method: 'card' })).toBe(false)
    expect(reportsSent({ ...open, full: true, method: 'venmo' })).toBe(false)
    expect(reportsSent({ ...open, full: true, method: 'zelle' })).toBe(false)
    expect(reportsSent({ ...open, allWait: true, method: 'venmo' })).toBe(false)
    expect(reportsSent({ ...open, method: null })).toBe(false)
    expect(reportsSent({ ...open, creditPays: true, method: 'venmo' })).toBe(false)
    expect(reportsSent({ ...open, free: true, method: 'venmo' })).toBe(false)
  })
  it('sends seenTotalCents only with sent', async () => {
    const { readFileSync } = await import('node:fs')
    const panel = readFileSync('src/app/(public)/s/[id]/book-panel.tsx', 'utf8')
    expect(panel).toContain('reportsSent({ creditPays, free, full, allWait, method })')
    expect(panel).toContain('...(sentNow ? { sent: true, seenTotalCents:')
  })
})
describe('weekly first near by the clock, not chargeAt', () => {
  it('is near only inside the window for every way to pay', async () => {
    const { startsNear } = await import('@/app/(public)/s/[id]/which-date')
    const now = Date.parse('2026-11-30T16:25:00-08:00')
    expect(startsNear('2026-12-02T18:00:00-08:00', 24, now)).toBe(false)
    expect(startsNear('2026-12-01T14:25:00-08:00', 24, now)).toBe(true)
    expect(startsNear('2026-12-01T16:25:00-08:00', 24, now)).toBe(false)
    expect(startsNear(null, 24, now)).toBe(false)
  })
  it('wires the panel to the first booked start', async () => {
    const { readFileSync } = await import('node:fs')
    const panel = readFileSync('src/app/(public)/s/[id]/book-panel.tsx', 'utf8')
    expect(panel).toContain('startsNear(firstBookedStartsAt(payPlayers, playerIds), live.cancelWindowHours, nowMs ?? businessNow().getTime())')
  })
})

describe('weekly first booked skips full dates', () => {
  it('stays free when the first booked lesson is two weeks out', async () => {
    const { firstBookedStartsAt, startsNear } = await import('@/app/(public)/s/[id]/which-date')
    const now = Date.parse('2026-11-30T16:25:00-08:00')
    const dates = [
      { sessionId: 's1', startsAt: '2026-12-02T18:00:00-08:00', endsAt: null, priceCents: 4000, feeCents: 0, chargeAt: null, status: 'wait' },
      { sessionId: 's2', startsAt: '2026-12-09T18:00:00-08:00', endsAt: null, priceCents: 4000, feeCents: 0, chargeAt: null, status: 'wait' },
      { sessionId: 's3', startsAt: '2026-12-16T18:00:00-08:00', endsAt: null, priceCents: 4000, feeCents: 151, chargeAt: null, status: 'book' },
      { sessionId: 's4', startsAt: '2026-12-23T18:00:00-08:00', endsAt: null, priceCents: 4000, feeCents: 151, chargeAt: '2026-12-22T18:00:00-08:00', status: 'book' },
    ]
    const players = [{ playerId: 'p-ana', name: 'Ana', dates }]
    expect(firstBookedStartsAt(players, ['p-ana'])).toBe('2026-12-16T18:00:00-08:00')
    expect(startsNear(firstBookedStartsAt(players, ['p-ana']), 24, now)).toBe(false)
    expect(firstBookedStartsAt([{ playerId: 'p-ana', name: 'Ana', dates: dates.slice(0, 2) }], ['p-ana'])).toBe(null)
  })
})
