import { describe, expect, it } from 'vitest'
import {
  cardHref, childLevel, clockLabel, createFence, dateFilterLabel, daySheetHint, addCivilDays, monthGrid, monthLabel, shortDateLabel, weekendRange, EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, filteringPlayers, isSlotCard, levelChipLabel,
  nearHeading, occurrenceDay, pickWho, playerHref, playerLine, playersInput, priceLabel, reconcileChild, sessionRow,
  sessionsInput, showsLevel, timeLabel, visibleSessions, WHAT_MAIN, WHAT_MAIN_PHONE, WHAT_MORE, WHAT_MORE_PHONE,
  type FindCard, type FindPlayer, type Viewer,
} from '@/lib/find-r4'

const out: Viewer = { signedIn: false, children: [] }
const adult: Viewer = { signedIn: true, children: [] }
const parent: Viewer = { signedIn: true, children: [{ id: 'ply_noah', name: 'Noah', level: 'UTR 4.5', photoUrl: null }, { id: 'ply_leo', name: 'Leo', level: null, photoUrl: null }] }
const f = (patch: Partial<typeof EMPTY_SESSION_FILTERS> = {}) => ({ ...EMPTY_SESSION_FILTERS, ...patch })

describe('sessionsInput', () => {
  it('a signed-out visitor sends no level match, no player and passes the audience', () => {
    expect(sessionsInput(f(), out)).toEqual({ matchLevel: false })
    expect(sessionsInput(f({ audience: 'kids', childId: 'ply_noah', anyLevel: false }), out)).toEqual({ matchLevel: false, audience: 'kids' })
    expect(showsLevel(out, f())).toBe(false)
  })

  it('a signed-in adult starts on All levels and matches their own level only after picking My level', () => {
    expect(sessionsInput(f(), adult)).toEqual({ matchLevel: false })
    expect(sessionsInput(f({ anyLevel: false }), adult)).toEqual({ matchLevel: true })
    expect(sessionsInput(f({ audience: 'adults' }), adult)).toEqual({ matchLevel: false, audience: 'adults' })
    expect(showsLevel(adult, f())).toBe(true)
  })

  it('a guardian sends no player until a child is picked, then that child and the level choice; audience never goes along', () => {
    expect(sessionsInput(f(), parent)).toEqual({ matchLevel: false, forPlayerId: 'none' })
    expect(showsLevel(parent, f())).toBe(false)
    expect(sessionsInput(f({ childId: 'ply_noah' }), parent)).toEqual({ matchLevel: false, forPlayerId: 'ply_noah' })
    expect(sessionsInput(f({ childId: 'ply_noah', anyLevel: false }), parent)).toEqual({ matchLevel: true, forPlayerId: 'ply_noah' })
    expect(sessionsInput(f({ childId: 'ply_noah', audience: 'adults' }), parent)).not.toHaveProperty('audience')
    expect(showsLevel(parent, f({ childId: 'ply_leo' }))).toBe(true)
  })

  it('an id that is not one of the viewer’s children is never sent', () => {
    expect(sessionsInput(f({ childId: 'ply_stranger' }), parent)).toEqual({ matchLevel: false, forPlayerId: 'none' })
    expect(sessionsInput(f({ childId: 'ply_noah' }), adult)).not.toHaveProperty('forPlayerId')
  })

  it('maps every chip: What, dates, time, price in cents, and the trimmed query', () => {
    expect(sessionsInput(f({ what: 'group' }), out).what).toEqual(['semi_private', 'group'])
    expect(sessionsInput(f({ what: 'private' }), out).what).toEqual(['private'])
    expect(sessionsInput(f({ what: 'hitting' }), out).what).toEqual(['hitting'])
    expect(sessionsInput(f({ what: 'camp' }), out).what).toEqual(['camp'])
    expect(sessionsInput(f({ what: 'tournament' }), out).what).toEqual(['tournament'])
    expect(sessionsInput(f({ what: 'all' }), out)).not.toHaveProperty('what')
    expect(sessionsInput(f({ dateFrom: '2026-12-16', dateTo: '2026-12-16', time: 'afternoon', max: 60, q: '  Fremont  ' }), out)).toEqual({ matchLevel: false, dateFrom: '2026-12-16', dateTo: '2026-12-16', times: ['afternoon'], maxPriceCents: 6000, q: 'Fremont' })
    expect(sessionsInput(f({ dateFrom: '2026-12-16', dateTo: '2026-12-18' }), out)).toMatchObject({ dateFrom: '2026-12-16', dateTo: '2026-12-18' })
    expect(sessionsInput(f({ dateFrom: '2026-12-16', dateTo: null }), out)).not.toHaveProperty('dateFrom')
    expect(sessionsInput(f({ q: '   ' }), out)).not.toHaveProperty('q')
  })
})

describe('reconcileChild', () => {
  it('keeps a child who is still in the family and clears one who is not, back to All levels', () => {
    const picked = f({ childId: 'ply_noah', anyLevel: false })
    expect(reconcileChild(picked, parent.children)).toBe(picked)
    expect(reconcileChild(picked, [{ id: 'ply_leo', name: 'Leo', level: null, photoUrl: null }])).toEqual(f({ childId: null, anyLevel: true }))
    expect(reconcileChild(f(), [])).toEqual(f())
  })
})

describe('pickWho', () => {
  it('Me always returns to All levels', () => {
    expect(pickWho(f({ meOnly: true, anyLevel: false }), parent.children, null)).toMatchObject({ meOnly: false, childId: null, anyLevel: true })
    expect(pickWho(f(), parent.children, null)).toMatchObject({ meOnly: true, childId: null, anyLevel: true })
  })

  it('a child with a level starts on that level, one without on All levels, and a second tap clears back to All levels', () => {
    expect(pickWho(f(), parent.children, 'ply_noah')).toMatchObject({ meOnly: false, childId: 'ply_noah', anyLevel: false })
    expect(pickWho(f(), parent.children, 'ply_leo')).toMatchObject({ meOnly: false, childId: 'ply_leo', anyLevel: true })
    expect(pickWho(f({ childId: 'ply_noah', anyLevel: false }), parent.children, 'ply_noah')).toMatchObject({ childId: null, anyLevel: true })
    expect(pickWho(f(), parent.children, 'ply_stranger')).toMatchObject({ childId: 'ply_stranger', anyLevel: true })
  })
})

describe('playersInput', () => {
  it('the default list asks for people nearby, adults only', () => {
    expect(playersInput(EMPTY_PLAYER_FILTERS)).toEqual({ query: '', adultOnly: true, nearMiles: 20 })
    expect(filteringPlayers(EMPTY_PLAYER_FILTERS)).toBe(false)
  })

  it('a name, role, level or area covers everyone and sends the filter itself', () => {
    expect(playersInput({ ...EMPTY_PLAYER_FILTERS, q: ' @maya ' })).toEqual({ query: '@maya', adultOnly: true })
    expect(playersInput({ q: '', role: 'hitter', level: 'high', area: 'San Jose' })).toEqual({ query: '', adultOnly: true, role: 'hitter', level: 'high', area: 'San Jose' })
    expect(filteringPlayers({ ...EMPTY_PLAYER_FILTERS, area: 'Oakland' })).toBe(true)
  })

  it('the Near heading shows only when the server says the radius really applied', () => {
    expect(nearHeading({ nearApplied: true, nearCity: 'Fremont' })).toBe('Near Fremont')
    expect(nearHeading({ nearApplied: false, nearCity: null })).toBeNull()
    expect(nearHeading({ nearApplied: false, nearCity: 'Fremont' })).toBeNull()
    expect(nearHeading({ nearApplied: true, nearCity: null })).toBeNull()
    expect(nearHeading({})).toBeNull()
  })
})

describe('fence', () => {
  it('only the latest request is current and cancel invalidates the one in flight', () => {
    const fence = createFence()
    const a = fence.next()
    const b = fence.next()
    expect(fence.current(a)).toBe(false)
    expect(fence.current(b)).toBe(true)
    fence.cancel()
    expect(fence.current(b)).toBe(false)
  })
})

describe('targets', () => {
  it('only the existing session, event and provider pages are ever linked', () => {
    const at = (startsAt: Date | null) => ({ target: { kind: 'session', id: 'ses_abc123' }, startsAt, timezone: 'America/Los_Angeles', link: '' }) as Pick<FindCard, 'target' | 'startsAt' | 'timezone' | 'link'>
    expect(cardHref(at(new Date('2026-12-16T18:00:00-08:00')))).toBe('/s/ses_abc123?date=2026-12-16&from=%2Ffind')
    expect(cardHref(at(null))).toBe('/s/ses_abc123?from=%2Ffind')
    expect(cardHref(at(new Date('2026-12-16T18:00:00-08:00')), 'ply_noah1')).toBe('/s/ses_abc123?date=2026-12-16&for=ply_noah1&from=%2Ffind')
    expect(cardHref(at(null), 'ply_noah1')).toBe('/s/ses_abc123?for=ply_noah1&from=%2Ffind')
    expect(cardHref({ target: { kind: 'event', id: 'evt_abc123' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: '' })).toBe('/e/evt_abc123')
    expect(cardHref({ target: { kind: 'session', id: '../admin' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: '' })).toBeNull()
    expect(cardHref({ target: { kind: 'session', id: 'a b' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: '' })).toBeNull()
    expect(cardHref({ target: { kind: 'openTime', id: 'tok_1' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: '/p/alex-rivera?date=2026-12-16&startsAt=2026-12-16T18:00:00-08:00#book' })).toBe('/p/alex-rivera?date=2026-12-16&startsAt=2026-12-16T18:00:00-08:00#book')
    expect(cardHref({ target: { kind: 'openTime', id: 'tok_1' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: 'https://evil.example/x' })).toBeNull()
    const open = (link: string) => ({ target: { kind: 'openTime', id: 'tok_1' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link }) as Parameters<typeof cardHref>[0]
    expect(cardHref(open('/p/alex-rivera?date=2026-12-16#book'), 'ply_noah1')).toBe('/p/alex-rivera?date=2026-12-16&for=ply_noah1#book')
    expect(cardHref(open('/p/alex-rivera#book'), 'ply_noah1')).toBe('/p/alex-rivera?for=ply_noah1#book')
    expect(cardHref(open('/p/alex-rivera?date=2026-12-16#book'), null)).toBe('/p/alex-rivera?date=2026-12-16#book')
    expect(cardHref(open('/p/alex-rivera?date=2026-12-16#book'), '../x')).toBe('/p/alex-rivera?date=2026-12-16#book')
    const t = (target: Partial<FindPlayer['target']>) => ({ target: { kind: 'adult', slug: null, userId: null, href: '/x', ...target } }) as Pick<FindPlayer, 'target'>
    expect(playerHref(t({ kind: 'provider', slug: 'alex-rivera', href: '/p/alex-rivera' }))).toBe('/p/alex-rivera?from=%2Ffind')
    expect(playerHref(t({ kind: 'provider', slug: '../x', href: '/p/../x' }))).toBeNull()
    expect(playerHref(t({ kind: 'provider', slug: 'alex-rivera', href: '/people/ply_1' }))).toBeNull()
    expect(playerHref(t({ kind: 'adult', userId: 'usr_abc123', href: '/players/usr_abc123' }))).toBe('/players/usr_abc123')
    expect(playerHref(t({ kind: 'adult', userId: 'usr_abc123', href: '/people/usr_abc123' }))).toBeNull()
    expect(playerHref(t({ kind: 'adult', userId: null, href: '/players/null' }))).toBeNull()
    expect(playerHref(t({ kind: 'adult', userId: 'a b', href: '/players/a b' }))).toBeNull()
    expect(playerHref(t({ kind: 'other' as never, userId: 'usr_abc123', href: '/players/usr_abc123' }))).toBeNull()
  })
})

const card = (patch: Partial<FindCard>): FindCard => ({
  kind: 'session', sessionId: 'ses_1', eventId: null, title: 'Evening clinic', providerName: 'Maria Lopez', whenText: 'Thu, Dec 3, 6:00 PM', levelText: 'NTRP 2.0–3.0', kidsOnly: false,
  spotsText: '4 spots left', priceText: '$30', needsOk: null, link: '/s/ses_1', lessonKind: 'group', typeText: 'Group lesson · weekly · up to 6 players', providerSlug: 'maria-lopez', providerPhotoUrl: null,
  startsAt: new Date('2026-12-03T18:00:00-08:00'), endsAt: new Date('2026-12-03T19:00:00-08:00'), timezone: 'America/Los_Angeles', rangeText: null, occurrenceText: null, capacity: 6, spotsLeft: 4, availability: 'open', weekly: true, recurrence: 'Thu 6 PM',
  dayCount: null, amountCents: 3000, amountIsFrom: false, target: { kind: 'session', id: 'ses_1' }, booked: false, enrolled: [], ...patch,
}) as FindCard

describe('sessionRow', () => {
  it('a slot is titled by the coach, keeps the photo, and reads type, date · price, Available', () => {
    expect(sessionRow(card({ lessonKind: 'private', typeText: 'Private lesson · 1 player', priceText: '$70', recurrence: null }))).toEqual({
      timeStart: '6 PM', timeEnd: '7 PM', title: 'Maria Lopez', icon: null,
      lines: ['Private lesson · 1 player', 'Thu, Dec 3 · $70'], status: 'Available',
    })
    expect(sessionRow(card({ lessonKind: 'hitting', typeText: 'Paid hitting · 1 player', priceText: '$60', startsAt: new Date('2026-12-05T07:30:00-08:00'), endsAt: new Date('2026-12-05T08:00:00-08:00') })).timeStart).toBe('7:30 AM')
  })

  it('a group keeps its icon and reads type, recurrence · level, coach · price, spots', () => {
    expect(sessionRow(card({}))).toEqual({
      timeStart: '6 PM', timeEnd: '7 PM', title: 'Evening clinic', icon: 'group',
      lines: ['Group lesson · weekly · up to 6 players', 'Thu 6 PM · NTRP 2.0–3.0', 'Maria Lopez · $30'], status: '4 spots left',
    })
  })

  it('one card per class reads the server class line first and falls back without it', () => {
    expect(sessionRow(card({ scheduleText: 'Tue and Thu 4–5:30 PM' })).lines[1]).toBe('Tue and Thu 4–5:30 PM · NTRP 2.0–3.0')
    expect(sessionRow(card({ scheduleText: null })).lines[1]).toBe('Thu 6 PM · NTRP 2.0–3.0')
  })

  it('a one-off group without recurrence falls back to its date range', () => {
    const row = sessionRow(card({ weekly: false, recurrence: null, rangeText: 'Sat, Dec 5 · 10–11 AM', levelText: null }))
    expect(row.lines).toEqual(['Group lesson · weekly · up to 6 players', 'Sat, Dec 5 · 10–11 AM', 'Maria Lopez · $30'])
  })

  it('a camp or tournament keeps its icon, title, dates, host and from price', () => {
    expect(sessionRow(card({ kind: 'camp', lessonKind: null, sessionId: null, eventId: 'evt_1', title: 'Winter Camp', typeText: 'Camp · 3 days', rangeText: 'Dec 21–23', whenText: 'Dec 21–23', priceText: 'from $225', levelText: null, spotsText: '20 spots left', target: { kind: 'event', id: 'evt_1' }, startsAt: new Date('2026-12-21T08:30:00-08:00'), endsAt: null }))).toEqual({
      timeStart: '8:30 AM', timeEnd: null, title: 'Winter Camp', icon: 'camp',
      lines: ['Camp · 3 days', 'Dec 21–23 · Maria Lopez · from $225'], status: '20 spots left',
    })
    expect(sessionRow(card({ kind: 'tournament', title: 'Holiday Open' })).icon).toBe('tournament')
  })

  it('a waitlist place reads On the waitlist · #n, under booked and above Full', () => {
    expect(sessionRow(card({ availability: 'waitlist', spotsText: 'Full · waitlist', waitlistPosition: 2 })).status).toBe('On the waitlist · #2')
    expect(sessionRow(card({ availability: 'waitlist', spotsText: 'Full · waitlist', waitlistPosition: null })).status).toBe('Full')
    expect(sessionRow(card({ booked: true, enrolled: [], availability: 'waitlist', waitlistPosition: 2 })).status).toBe('You’re booked')
    const noah = [{ playerId: 'ply_noah', name: 'Noah Kim' }]
    expect(sessionRow(card({ booked: true, enrolled: noah, waitlistPosition: 2 }), ['ply_noah']).status).toBe('Noah is in')
  })

  it('booked names an enrolled child, You’re booked for yourself, or Full, and Kids only is a grey line of its own', () => {
    const noah = [{ playerId: 'ply_noah', name: 'Noah Kim' }]
    const self = [{ playerId: 'ply_maya', name: 'Maya Chen' }]
    expect(sessionRow(card({ booked: true, enrolled: noah }), ['ply_noah']).status).toBe('Noah is in')
    expect(sessionRow(card({ booked: true, enrolled: [...noah, { playerId: 'ply_leo', name: 'Leo Kim' }] }), ['ply_noah', 'ply_leo']).status).toBe('Noah and Leo are in')
    expect(sessionRow(card({ booked: true, enrolled: self }), ['ply_noah']).status).toBe('You’re booked')
    expect(sessionRow(card({ booked: true })).status).toBe('You’re booked')
    expect(sessionRow(card({ availability: 'waitlist', spotsText: 'Full · waitlist' })).status).toBe('Full')
    expect(sessionRow(card({ booked: true, availability: 'waitlist', enrolled: noah }), ['ply_noah']).status).toBe('Noah is in')
    expect(sessionRow(card({ kidsOnly: true })).lines.at(-1)).toBe('Kids only')
  })

  it('a coach open time reads as a slot with the coach photo and the sent link', () => {
    const open = card({
      kind: 'openTime', lessonKind: 'private', sessionId: null, target: { kind: 'openTime', id: 'tok_1' },
      link: '/p/alex-rivera?date=2026-12-16&startsAt=2026-12-16T18:00:00-08:00#book',
      title: 'Alex Rivera', providerName: 'Alex Rivera', typeText: 'Private lesson · 1 player', priceText: '$90', spotsText: 'Available',
      startsAt: new Date('2026-12-16T18:00:00-08:00'), endsAt: new Date('2026-12-16T19:00:00-08:00'),
    })
    expect(sessionRow(open)).toMatchObject({ title: 'Alex Rivera', icon: null, status: 'Available' })
    expect(cardHref(open)).toBe('/p/alex-rivera?date=2026-12-16&startsAt=2026-12-16T18:00:00-08:00#book')
    expect(visibleSessions([open])).toEqual([open])
  })

  it('an invite reads only its status, above booked, and the row still opens the class', () => {
    const hold = 'Confirm by Thu, Dec 3 at 4 PM.'
    const inv = (playerId: string, name: string) => ({ playerId, name, bookingId: `bkg_${playerId}`, registrationId: null, inviteLink: `/b/bkg_${playerId}`, holdUntil: null, holdText: hold })
    const maya = card({ invited: true, invitedPlayers: [inv('ply_maya', 'Maya Chen')] })
    expect(sessionRow(maya, []).status).toBe('Invited')
    expect(sessionRow(maya, []).lines).toEqual(['Group lesson · weekly · up to 6 players', 'Thu 6 PM · NTRP 2.0–3.0', 'Maria Lopez · $30'])
    expect(cardHref(maya)).toBe('/s/ses_1?date=2026-12-03&from=%2Ffind')
    expect(sessionRow(card({ invited: true, invitedPlayers: [inv('ply_noah', 'Noah Kim')] }), ['ply_noah']).status).toBe('Noah is invited')
    expect(sessionRow(card({ invited: true, invitedPlayers: [inv('ply_noah', 'Noah Kim'), inv('ply_leo', 'Leo Kim')] }), ['ply_noah', 'ply_leo']).status).toBe('Noah and Leo are invited')
    expect(sessionRow(card({ booked: true, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }], invited: true, invitedPlayers: [inv('ply_leo', 'Leo Kim')] }), ['ply_noah', 'ply_leo']).status).toBe('Leo is invited')
    expect(sessionRow(card({ invited: true, invitedPlayers: [] })).status).toBe('4 spots left')
    const camp = { kind: 'camp', sessionId: null, eventId: 'evt_1', spotsText: 'Full · waitlist' } as const
    expect(sessionRow(card(camp), []).status).toBe('Full · waitlist')
    expect(sessionRow(card({ ...camp, invited: true, invitedPlayers: [{ ...inv('ply_maya', 'Maya Chen'), bookingId: null, registrationId: 'reg_1' }] }), []).status).toBe('Invited')
  })

  it('only open slots stay in the list: a booked lesson is never offered as new', () => {
    const open = card({})
    const takenSlot = card({ lessonKind: 'private', booked: true })
    const takenGroup = card({ booked: true })
    expect(isSlotCard(takenSlot)).toBe(true)
    expect(isSlotCard(open)).toBe(false)
    expect(visibleSessions([open, takenSlot, takenGroup])).toEqual([open, takenGroup])
  })
})

describe('clocks, days and levels', () => {
  it('times drop :00 and days read short in the session timezone', () => {
    expect(clockLabel(new Date('2026-12-17T02:00:00Z'), 'America/Los_Angeles')).toBe('6 PM')
    expect(clockLabel(new Date('2026-12-17T02:30:00Z'), 'America/Los_Angeles')).toBe('6:30 PM')
    expect(clockLabel(null, 'America/Los_Angeles')).toBeNull()
    expect(clockLabel('not a date', 'America/Los_Angeles')).toBeNull()
    expect(occurrenceDay(new Date('2026-12-03T18:00:00-08:00'), 'America/Los_Angeles')).toBe('Thu, Dec 3')
    expect(occurrenceDay(null, 'America/Los_Angeles')).toBeNull()
  })

  it('a child level reads the first rating, then the tier, then nothing', () => {
    expect(childLevel({ ratings: [{ system: 'utr_singles', value: 4.5, source: 'self_reported' }], tier: null })).toBe('UTR 4.5')
    expect(childLevel({ ratings: [{ system: 'ntrp', value: 3.5, source: 'self_reported' }], tier: null })).toBe('NTRP 3.5')
    expect(childLevel({ ratings: [], tier: 'red_ball' })).toBe('Red ball')
    expect(childLevel({ ratings: [], tier: null })).toBeNull()
  })

  it('the Level chip names the picked child and their rating, or My level', () => {
    expect(levelChipLabel({ id: 'ply_noah', name: 'Noah', level: 'UTR 4.5', photoUrl: null }, false, true)).toBe('Noah’s level · UTR 4.5')
    expect(levelChipLabel({ id: 'ply_noah', name: 'Noah', level: null, photoUrl: null }, false, true)).toBe('Noah’s level')
    expect(levelChipLabel({ id: 'ply_noah', name: 'Noah', level: 'UTR 4.5', photoUrl: null }, true, true)).toBe('My level')
    expect(levelChipLabel(null, false, true)).toBe('My level')
    expect(levelChipLabel(null, false, false)).toBe('My level')
  })

  it('What opens with All, Private, Group and Paid hitting, and More holds Camps and Tournaments; on a phone Paid hitting moves into More', () => {
    expect(WHAT_MAIN.map((o) => o.label)).toEqual(['All', 'Private', 'Group', 'Paid hitting'])
    expect(WHAT_MORE.map((o) => o.label)).toEqual(['Camps', 'Tournaments'])
    expect(WHAT_MAIN_PHONE.map((o) => o.label)).toEqual(['All', 'Private', 'Group'])
    expect(WHAT_MORE_PHONE.map((o) => o.label)).toEqual(['Paid hitting', 'Camps', 'Tournaments'])
  })
})

describe('labels and rows', () => {
  it('say what is chosen or the any word', () => {
    expect([priceLabel(null), priceLabel(90)]).toEqual(['Any price', 'Up to $90'])
    expect([dateFilterLabel(null, null), dateFilterLabel('2026-12-16', '2026-12-16'), dateFilterLabel('2026-12-16', '2026-12-18')]).toEqual(['Any day', 'Dec 16', 'Dec 16–18'])
    expect([timeLabel(null), timeLabel('morning')]).toEqual(['Any time', 'Morning'])
  })

  it('the day hint names nothing, one date, or the range', () => {
    expect(daySheetHint(null)).toBe('Pick a date, or two dates for a range.')
    expect(daySheetHint({ from: '2026-12-16', to: '2026-12-16' })).toBe('Dec 16 · Tap another date for a range, or apply.')
    expect(daySheetHint({ from: '2026-12-16', to: '2026-12-18' })).toBe('Dec 16–18 · Apply this date range.')
  })

  it('civil dates add, label and grid Sunday-first', () => {
    expect(addCivilDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addCivilDays('2026-12-16', -16)).toBe('2026-11-30')
    expect(shortDateLabel('2026-12-16')).toBe('Dec 16')
    expect(monthLabel(2026, 10)).toBe('November 2026')
    const dec = monthGrid(2026, 11)
    expect(dec.slice(0, 2)).toEqual([{ d: '2026-11-29', outside: true }, { d: '2026-11-30', outside: true }])
    expect(dec[2]).toEqual({ d: '2026-12-01', outside: false })
    expect(dec.slice(-2)).toEqual([{ d: '2027-01-01', outside: true }, { d: '2027-01-02', outside: true }])
    expect(dec).toHaveLength(35)
    expect(weekendRange('2026-12-02')).toEqual({ from: '2026-12-05', to: '2026-12-06' })
    expect(weekendRange('2026-12-05')).toEqual({ from: '2026-12-05', to: '2026-12-06' })
  })

  it('a player line joins what is known and skips what is not', () => {
    expect(playerLine({ roleLabel: 'Coach', ratingText: 'UTR 11.2', city: 'Fremont', username: 'alexrivera' })).toBe('Coach · UTR 11.2 · Fremont · @alexrivera')
    expect(playerLine({ roleLabel: 'Player', ratingText: null, city: null, username: '' })).toBe('Player')
  })
})
