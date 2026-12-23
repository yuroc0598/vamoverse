import { describe, expect, it } from 'vitest'
import {
  cardHref, cardLines, createFence, dayLabel, EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, filteringPlayers, nearHeading, playerHref, playerLine, playersInput, priceLabel, reconcileChild,
  sessionsInput, showsLevel, timeLabel, type FindCard, type FindPlayer, type Viewer,
} from '@/lib/find-r4'

const out: Viewer = { signedIn: false, children: [] }
const adult: Viewer = { signedIn: true, children: [] }
const parent: Viewer = { signedIn: true, children: [{ id: 'ply_noah', name: 'Noah' }, { id: 'ply_leo', name: 'Leo' }] }
const f = (patch: Partial<typeof EMPTY_SESSION_FILTERS> = {}) => ({ ...EMPTY_SESSION_FILTERS, ...patch })

describe('sessionsInput', () => {
  it('a signed-out visitor sends no level match, no player and passes the audience', () => {
    expect(sessionsInput(f(), out)).toEqual({ matchLevel: false })
    expect(sessionsInput(f({ audience: 'kids', childId: 'ply_noah', anyLevel: false }), out)).toEqual({ matchLevel: false, audience: 'kids' })
    expect(showsLevel(out, f())).toBe(false)
  })

  it('a signed-in adult matches their own level by default and sends no player id', () => {
    expect(sessionsInput(f(), adult)).toEqual({ matchLevel: true })
    expect(sessionsInput(f({ anyLevel: true }), adult)).toEqual({ matchLevel: false })
    expect(sessionsInput(f({ audience: 'adults' }), adult)).toEqual({ matchLevel: true, audience: 'adults' })
    expect(showsLevel(adult, f())).toBe(true)
  })

  it('a guardian sends no player until a child is picked, then that child and the level choice; audience never goes along', () => {
    expect(sessionsInput(f(), parent)).toEqual({ matchLevel: false, forPlayerId: 'none' })
    expect(showsLevel(parent, f())).toBe(false)
    expect(sessionsInput(f({ childId: 'ply_noah' }), parent)).toEqual({ matchLevel: true, forPlayerId: 'ply_noah' })
    expect(sessionsInput(f({ childId: 'ply_noah', anyLevel: true }), parent)).toEqual({ matchLevel: false, forPlayerId: 'ply_noah' })
    expect(sessionsInput(f({ childId: 'ply_noah', audience: 'adults' }), parent)).not.toHaveProperty('audience')
    expect(showsLevel(parent, f({ childId: 'ply_leo' }))).toBe(true)
  })

  it('an id that is not one of the viewer’s children is never sent', () => {
    expect(sessionsInput(f({ childId: 'ply_stranger' }), parent)).toEqual({ matchLevel: false, forPlayerId: 'none' })
    expect(sessionsInput(f({ childId: 'ply_noah' }), adult)).not.toHaveProperty('forPlayerId')
  })

  it('maps every chip: What, day (Sunday is 0), time, price in cents, and the trimmed query', () => {
    expect(sessionsInput(f({ what: 'group' }), out).what).toEqual(['semi_private', 'group'])
    expect(sessionsInput(f({ what: 'private' }), out).what).toEqual(['private'])
    expect(sessionsInput(f({ what: 'hitting' }), out).what).toEqual(['hitting'])
    expect(sessionsInput(f({ what: 'camp' }), out).what).toEqual(['camp'])
    expect(sessionsInput(f({ what: 'tournament' }), out).what).toEqual(['tournament'])
    expect(sessionsInput(f({ what: 'all' }), out)).not.toHaveProperty('what')
    expect(sessionsInput(f({ day: 0, time: 'afternoon', max: 60, q: '  Fremont  ' }), out)).toEqual({ matchLevel: false, days: [0], times: ['afternoon'], maxPriceCents: 6000, q: 'Fremont' })
    expect(sessionsInput(f({ q: '   ' }), out)).not.toHaveProperty('q')
  })
})

describe('reconcileChild', () => {
  it('keeps a child who is still in the family and clears one who is not, back to the default level', () => {
    const picked = f({ childId: 'ply_noah', anyLevel: true })
    expect(reconcileChild(picked, parent.children)).toBe(picked)
    expect(reconcileChild(picked, [{ id: 'ply_leo', name: 'Leo' }])).toEqual(f({ childId: null, anyLevel: false }))
    expect(reconcileChild(f(), [])).toEqual(f())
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
    expect(cardHref({ target: { kind: 'session', id: 'ses_abc123' } })).toBe('/s/ses_abc123?from=%2Ffind')
    expect(cardHref({ target: { kind: 'event', id: 'evt_abc123' } })).toBe('/e/evt_abc123')
    expect(cardHref({ target: { kind: 'session', id: '../admin' } })).toBeNull()
    expect(cardHref({ target: { kind: 'session', id: 'a b' } })).toBeNull()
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
  startsAt: new Date(0), endsAt: new Date(1), timezone: 'America/Los_Angeles', rangeText: null, occurrenceText: null, capacity: 6, spotsLeft: 4, availability: 'open', weekly: true, recurrence: 'Thursdays 6–7 PM',
  dayCount: null, amountCents: 3000, amountIsFrom: false, target: { kind: 'session', id: 'ses_1' }, ...patch,
}) as FindCard

describe('cardLines', () => {
  it('a weekly group says weekly in its type and shows the date of this occurrence, then level, coach, spots and price', () => {
    expect(cardLines(card({ rangeText: 'Thu, Dec 3 · 6–7 PM' }))).toEqual({
      title: 'Evening clinic', type: 'Group lesson · weekly · up to 6 players', facts: 'Thu, Dec 3 · 6–7 PM · NTRP 2.0–3.0', extra: 'Maria Lopez · 4 spots left · $30', needsOk: null, kidsOnly: false,
    })
    expect(cardLines(card({})).facts).toBe('Thu, Dec 3, 6:00 PM · NTRP 2.0–3.0')
    expect(cardLines(card({ rangeText: 'Thu, Dec 3 · 6–7 PM' })).facts).not.toContain('Thursdays')
  })

  it('prefers the shared occurrenceText, then rangeText, then whenText, and never trims or reformats it', () => {
    const base = { lessonKind: 'hitting' as const, typeText: 'Paid hitting · 1 player', priceText: '$60', weekly: false, recurrence: null }
    expect(cardLines(card({ ...base, occurrenceText: 'Sat, Dec 5 · 7–8 AM', rangeText: 'Sat, Dec 5 · 7:00 AM – 8:00 AM' })).facts).toBe('Available · Sat, Dec 5 · 7–8 AM · $60')
    expect(cardLines(card({ ...base, occurrenceText: null, rangeText: 'Sat, Dec 5 · 7:00 AM – 8:00 AM' })).facts).toBe('Available · Sat, Dec 5 · 7:00 AM – 8:00 AM · $60')
    expect(cardLines(card({ ...base, occurrenceText: null, rangeText: null, whenText: 'Sat, Dec 5, 7:00 AM' })).facts).toBe('Available · Sat, Dec 5, 7:00 AM · $60')
    expect(cardLines(card({ ...base, occurrenceText: 'Sun, Nov 1 · 1:30 AM GMT−7 – 1:30 AM GMT−8', availability: 'waitlist', spotsText: 'Full · waitlist' })).facts)
      .toBe('Full · waitlist · Sun, Nov 1 · 1:30 AM GMT−7 – 1:30 AM GMT−8 · $60')
    expect(cardLines(card({ occurrenceText: 'Sat, Dec 5 · 6:30–8 PM' })).facts).toBe('Sat, Dec 5 · 6:30–8 PM · NTRP 2.0–3.0')
  })

  it('a one-off group uses its date range and has no level when none is set', () => {
    expect(cardLines(card({ weekly: false, recurrence: null, rangeText: 'Sat, Dec 5 · 10–11 AM', levelText: null, typeText: 'Group lesson · up to 8 players', kidsOnly: true }))).toMatchObject({
      facts: 'Sat, Dec 5 · 10–11 AM', extra: 'Maria Lopez · 4 spots left · $30', kidsOnly: true,
    })
  })

  it('a private or hitting slot is titled by the coach and reads Available · when · price', () => {
    expect(cardLines(card({ lessonKind: 'private', typeText: 'Private lesson · 1 player', weekly: false, recurrence: null, rangeText: 'Wed, Dec 2 · 3–4 PM', priceText: '$70', spotsText: '1 spot left', title: 'Private slot' }))).toEqual({
      title: 'Maria Lopez', type: 'Private lesson · 1 player', facts: 'Available · Wed, Dec 2 · 3–4 PM · $70', extra: null, needsOk: null, kidsOnly: false,
    })
    expect(cardLines(card({ lessonKind: 'hitting', typeText: 'Paid hitting · 1 player', weekly: false, recurrence: null, rangeText: null, whenText: 'Thu, Dec 3, 6:00 PM', priceText: '$60', availability: 'waitlist', spotsText: 'Full · waitlist' })).facts)
      .toBe('Full · waitlist · Thu, Dec 3, 6:00 PM · $60')
  })

  it('a slot shows its own date even when its offering repeats weekly', () => {
    expect(cardLines(card({ lessonKind: 'hitting', typeText: 'Paid hitting · 1 player', weekly: true, recurrence: 'Sun/Sat 7 AM', rangeText: 'Sat, Dec 5 · 7–8 AM', priceText: '$60' })).facts)
      .toBe('Available · Sat, Dec 5 · 7–8 AM · $60')
  })

  it('a camp or tournament keeps its title, type, dates, host and from price, and a needs-OK note when the server sends one', () => {
    expect(cardLines(card({ kind: 'camp', lessonKind: null, title: 'Winter Camp', typeText: 'Camp · 3 days', weekly: false, recurrence: null, rangeText: null, whenText: 'Dec 21–23', priceText: 'from $225', levelText: null, spotsText: '20 spots left', needsOk: 'Alex will need to OK it' }))).toEqual({
      title: 'Winter Camp', type: 'Camp · 3 days', facts: 'Dec 21–23', extra: 'Maria Lopez · 20 spots left · from $225', needsOk: 'Alex will need to OK it', kidsOnly: false,
    })
  })
})

describe('labels and rows', () => {
  it('say what is chosen or the any word', () => {
    expect([priceLabel(null), priceLabel(90)]).toEqual(['Any price', 'Up to $90'])
    expect([dayLabel(null), dayLabel(6), dayLabel(0)]).toEqual(['Any day', 'Sat', 'Sun'])
    expect([timeLabel(null), timeLabel('morning')]).toEqual(['Any time', 'Morning'])
  })

  it('a player line joins what is known and skips what is not', () => {
    expect(playerLine({ roleLabel: 'Coach', ratingText: 'UTR 11.2', city: 'Fremont', username: 'alexrivera' })).toBe('Coach · UTR 11.2 · Fremont · @alexrivera')
    expect(playerLine({ roleLabel: 'Player', ratingText: null, city: null, username: '' })).toBe('Player')
  })
})
