import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

let slot = 0
beforeEach(async () => {
  slot = 0
  await resetDb()
})

const D = daysFromToday(4)
const ITEM_KEYS = ['alerts', 'cancelled', 'dayText', 'endsAt', 'id', 'invitees', 'isInvite', 'kind', 'kindLabel', 'link', 'notPaid', 'offeringKind', 'open', 'payTag', 'photoUrl', 'place', 'side', 'startsAt', 'state', 'statusLabel', 'timeText', 'title', 'who']

type DayItem = { id: string; title: string; side: string; state: string; cancelled: boolean; link: { sessionId: string | null; eventId: string | null; dayId: string | null; bookingId: string | null; registrationId: string | null } }
type DaysResult = { timezone: string; today: string; title: string; days: { date: string; title: string; isToday: boolean; canAdd: boolean; addStart: unknown; emptyText: string; items: DayItem[]; blocks: { id: string }[] }[]; scopes: { key: string; label: string }[] }

async function coachAlex(opts: { hitting?: boolean; coaching?: boolean } = {}) {
  const coach = await makeProvider('Alex Rivera', opts)
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  await as(coach)('courts.save', { name: 'Acorn Park' })
  await verifySafety(coach)
  return coach
}

async function playingCoach(name: string, opts: { hitting?: boolean; coaching?: boolean } = {}) {
  const coach = await makeProvider(name, opts)
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  await as(coach)('account.setLevel', { playsTennis: true, level: { tier: 'intermediate' } })
  return coach
}

const read = async (actor: Parameters<typeof as>[0], from = D, to = D) => (await as(actor)('calendar.days', { from, to })) as unknown as DaysResult
const itemsOf = (result: DaysResult) => result.days.flatMap((d) => d.items)
const byTitle = (result: DaysResult) => Object.fromEntries(itemsOf(result).map((i) => [i.title, i]))

async function sessionOf(coach: Awaited<ReturnType<typeof coachAlex>>, title: string, overrides: Record<string, unknown> = {}) {
  slot += 1
  const { sessionIds, offering } = await makeSeries(coach, { kind: 'group', title, capacity: 4, priceCents: 0, methods: [], startDate: D, startTime: `${String(6 + slot).padStart(2, '0')}:00`, allowOverlap: true, ...overrides })
  return { sessionId: sessionIds[0], offeringId: offering.id as string }
}

async function seat(sessionId: string, status: string, name = `Guest ${status}`) {
  const player = await makeUser(name)
  const id = await forceBooking(sessionId, player)
  if (status !== 'confirmed') await db.query(`UPDATE bookings SET status = $2, offer_expires_at = CASE WHEN $2 = 'offered' THEN now() + interval '1 day' END WHERE id = $1`, [id, status])
  return { player, bookingId: id }
}

describe('calendar.days says whose side each item is on and what its booking state truly is', () => {
  it('a teaching session is confirmed only with a confirmed, attended or no-show seat; held, invited and offered seats are pending; a bare request or waitlist is unbooked', async () => {
    const coach = await coachAlex()
    const expected: Record<string, string> = {}
    for (const [status, state] of [['confirmed', 'confirmed'], ['attended', 'confirmed'], ['no_show', 'confirmed'], ['held', 'pending'], ['invited', 'pending'], ['offered', 'pending'],
                                   ['requested', 'unbooked'], ['waitlisted', 'unbooked'], ['cancelled', 'unbooked'], ['declined', 'unbooked']] as const) {
      const { sessionId } = await sessionOf(coach, `S ${status}`)
      await seat(sessionId, status)
      expected[`S ${status}`] = state
    }
    const { sessionId: empty } = await sessionOf(coach, 'S empty')
    expect(empty).toBeTruthy()
    expected['S empty'] = 'unbooked'
    const result = await read(coach)
    const items = byTitle(result)
    for (const [title, state] of Object.entries(expected)) expect([title, items[title]?.state, items[title]?.side]).toEqual([title, state, 'teach'])
    expect(Object.keys(items).sort()).toEqual(Object.keys(expected).sort())
  })

  it('one confirmed seat makes the session confirmed even beside invited, offered and held seats', async () => {
    const coach = await coachAlex()
    const { sessionId } = await sessionOf(coach, 'Mixed')
    for (const status of ['confirmed', 'invited', 'offered', 'held']) await seat(sessionId, status)
    expect(byTitle(await read(coach))['Mixed']).toMatchObject({ side: 'teach', state: 'confirmed', cancelled: false })
  })

  it('a cancelled session reports cancelled, never confirmed or pending, even when seats were confirmed', async () => {
    const coach = await coachAlex()
    const { sessionId } = await sessionOf(coach, 'Called off')
    const { bookingId } = await seat(sessionId, 'confirmed')
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [bookingId])
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [sessionId])
    expect(byTitle(await read(coach))['Called off']).toMatchObject({ side: 'teach', state: 'cancelled', cancelled: true })
  })

  it('an accepted-host event day is teach: confirmed with a sign-up, unbooked without one, cancelled when the day is cancelled', async () => {
    const coach = await coachAlex()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const dave = await makeUser('Dave Kim')
    const y = new Date().getUTCFullYear()
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const startDate = daysFromToday(10)
    const dates = [startDate, addDays(startDate, 1), addDays(startDate, 2)]
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: dates[2], startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const detail = await as(coach)('events.get', { eventId: made.event.id })
    const dayIds = detail.days.map((d) => d.id)
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-side-1', entries: [{ playerId: noah, optionId: detail.options[0].id }] })
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [signed.registrations[0].id, [dayIds[1], dayIds[2]]])
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE id = $1`, [dayIds[2]])
    const result = await read(coach, dates[0], dates[2])
    const days = Object.fromEntries(itemsOf(result).map((i) => [i.link.dayId, i]))
    expect([days[dayIds[0]].side, days[dayIds[0]].state]).toEqual(['teach', 'unbooked'])
    expect([days[dayIds[1]].side, days[dayIds[1]].state]).toEqual(['teach', 'confirmed'])
    expect([days[dayIds[2]].side, days[dayIds[2]].state]).toEqual(['teach', 'cancelled'])
    expect(days[dayIds[2]].cancelled).toBe(true)
  })

  it('a coach’s own bookings are sorted by who the player is: self is play, a managed child is family, and someone else booked by the coach is other, never self-play', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const own = await sessionOf(other, 'Own booking', { audience: 'all' })
    const child = await sessionOf(other, 'Child booking', { audience: 'all' })
    const proxy = await sessionOf(other, 'Booked for a friend', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: own.sessionId })
    await as(me)('bookings.create', { sessionId: child.sessionId, playerIds: [kid] })
    const friend = await makeUser('Fran Friend')
    const proxyId = await forceBooking(proxy.sessionId, friend)
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [proxyId, me.userId])
    const items = byTitle(await read(me))
    const row = (prefix: string) => Object.values(items).find((i) => i.title.startsWith(prefix))!
    expect([row('Own booking').side, row('Own booking').state]).toEqual(['play', 'confirmed'])
    expect([row('Child booking').side, row('Child booking').state]).toEqual(['family', 'confirmed'])
    expect([row('Booked for a friend').side, row('Booked for a friend').state]).toEqual(['other', 'confirmed'])
  })

  it('a booking with no player row that the coach made is play', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const s = await sessionOf(other, 'No player row', { audience: 'all' })
    const stranger = await makeUser('Sol Stranger')
    const id = await forceBooking(s.sessionId, stranger)
    await db.query(`UPDATE bookings SET player_id = NULL, booked_by_user_id = $2 WHERE id = $1`, [id, me.userId])
    const item = Object.values(byTitle(await read(me))).find((i) => i.title.startsWith('No player row'))!
    expect([item.side, item.state]).toEqual(['play', 'confirmed'])
    expect((await read(me)).scopes.map((x) => x.key)).toEqual(['all', 'teach', 'play'])
  })

  it('a coach’s own camp sign-ups are sorted the same way: self is play, a managed child is family, someone else booked by the coach is other, and a cancelled day is cancelled', async () => {
    const other = await coachAlex()
    await as(other)('payHow.update', { venmoHandle: 'alex-tennis' })
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const friend = await makeUser('Fran Friend')
    const startDate = daysFromToday(10)
    const made = await as(other)('events.create', {
      title: 'Open Camp', audience: 'all', methods: ['venmo'], capacity: 20,
      schedule: { startDate, endDate: addDays(startDate, 1), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 12000 }],
    } as never)
    await as(other)('events.publish', { eventId: made.event.id })
    const detail = await as(other)('events.get', { eventId: made.event.id })
    const optionId = detail.options[0].id
    const register = async (actor: Parameters<typeof as>[0], playerId: string, requestId: string) =>
      (await as(actor)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId, entries: [{ playerId, optionId }] })).registrations[0].id as string
    const mine = await register(me, me.playerId as string, 'req-self-signup')
    const kids = await register(me, kid, 'req-kid-signup')
    const theirs = await register(friend, friend.playerId as string, 'req-friend-signup')
    await db.query(`UPDATE event_registrations SET booked_by_user_id = $2 WHERE id = $1`, [theirs, me.userId])
    const sideOf = (result: DaysResult) => Object.fromEntries(itemsOf(result).filter((i) => i.link.registrationId).map((i) => [`${i.link.registrationId}`, i.side]))
    const before = await read(me, startDate, addDays(startDate, 1))
    expect(sideOf(before)).toEqual({ [mine]: 'play', [kids]: 'family', [theirs]: 'other' })
    expect(itemsOf(before).filter((i) => i.link.registrationId).every((i) => i.state === 'confirmed')).toBe(true)
    expect(before.scopes.map((x) => x.key)).toEqual(['all', 'teach', 'play'])
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE event_id = $1`, [made.event.id])
    const after = await read(me, startDate, addDays(startDate, 1))
    expect(itemsOf(after).filter((i) => i.link.registrationId).every((i) => i.state === 'cancelled' && i.cancelled)).toBe(true)
  })

  it('a camp sign-up with no player row that the coach made is play', async () => {
    const other = await coachAlex()
    await as(other)('payHow.update', { venmoHandle: 'alex-tennis' })
    const me = await playingCoach('Sam Teacher')
    const stranger = await makeUser('Sol Stranger')
    const startDate = daysFromToday(10)
    const made = await as(other)('events.create', {
      title: 'Open Camp', audience: 'all', methods: ['venmo'], capacity: 20,
      schedule: { startDate, endDate: startDate, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Day', priceCents: 6000 }],
    } as never)
    await as(other)('events.publish', { eventId: made.event.id })
    const detail = await as(other)('events.get', { eventId: made.event.id })
    const signed = await as(stranger)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-noplayer-row', entries: [{ playerId: stranger.playerId as string, optionId: detail.options[0].id }] })
    await db.query(`UPDATE event_registrations SET player_id = NULL, booked_by_user_id = $2 WHERE id = $1`, [signed.registrations[0].id, me.userId])
    const item = itemsOf(await read(me, startDate, startDate)).find((i) => i.link.registrationId === signed.registrations[0].id)!
    expect([item.side, item.state]).toEqual(['play', 'confirmed'])
  })

  it('a coach whose only play is a camp registration still gets the I play scope', async () => {
    const other = await coachAlex()
    await as(other)('payHow.update', { venmoHandle: 'alex-tennis' })
    const me = await playingCoach('Sam Teacher')
    const startDate = daysFromToday(10)
    const made = await as(other)('events.create', {
      title: 'Open Camp', audience: 'all', methods: ['venmo'], capacity: 20,
      schedule: { startDate, endDate: startDate, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Day', priceCents: 6000 }],
    } as never)
    await as(other)('events.publish', { eventId: made.event.id })
    const detail = await as(other)('events.get', { eventId: made.event.id })
    await as(me)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-only-camp', entries: [{ playerId: me.playerId as string, optionId: detail.options[0].id }] })
    expect((await read(me)).scopes.map((x) => x.key)).toEqual(['all', 'teach', 'play'])
  })

  it('an own booking is cancelled when its session is, keeping its side', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const s = await sessionOf(other, 'Called off own', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId })
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [s.sessionId])
    const item = Object.values(byTitle(await read(me))).find((i) => i.title.startsWith('Called off own'))!
    expect([item.side, item.state, item.cancelled]).toEqual(['play', 'cancelled', true])
  })

  it('invited, requested and waitlisted bookings of the coach still produce no own row, so they are never shown as booked', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    for (const status of ['invited', 'requested', 'waitlisted', 'held', 'offered']) {
      const s = await sessionOf(other, `Own ${status}`, { audience: 'all' })
      await as(me)('bookings.create', { sessionId: s.sessionId })
      await db.query(`UPDATE bookings SET status = $2 WHERE session_id = $1 AND booked_by_user_id = $3`, [s.sessionId, status, me.userId])
    }
    expect(itemsOf(await read(me))).toEqual([])
  })
})

describe('calendar.days scopes come from established ownership, not from the visible dates', () => {
  it('a coach with no self-play has no scopes, so no chip row and no redundant All', async () => {
    const coach = await coachAlex()
    await sessionOf(coach, 'Only teaching')
    expect((await read(coach)).scopes).toEqual([])
    expect((await read(coach, addDays(D, 20), addDays(D, 21))).scopes).toEqual([])
  })

  it('a coach who plays gets All, I teach and I play, independent of the range read', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const s = await sessionOf(other, 'Sam plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId })
    const expected = [{ key: 'all', label: 'All' }, { key: 'teach', label: 'I teach' }, { key: 'play', label: 'I play' }]
    expect((await read(me)).scopes).toEqual(expected)
    expect((await read(me, addDays(D, 30), addDays(D, 31))).scopes).toEqual(expected)
    expect(expected.map((s2) => s2.label)).toEqual([CALENDAR_LIST_COPY.all, CALENDAR_LIST_COPY.teach, CALENDAR_LIST_COPY.play])
  })

  it('a hitting-only coach’s teach scope is Paid hitting, still keyed teach', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Pat Hitter', { coaching: false, hitting: true })
    const s = await sessionOf(other, 'Pat plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId })
    expect((await read(me)).scopes).toEqual([{ key: 'all', label: 'All' }, { key: 'teach', label: 'Paid hitting' }, { key: 'play', label: 'I play' }])
  })

  it('family bookings alone never create an I play scope and never create child scopes', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const s = await sessionOf(other, 'Mia plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId, playerIds: [kid] })
    const result = await read(me)
    expect(result.scopes).toEqual([])
    expect(JSON.stringify(result)).not.toContain(kid)
    expect(Object.values(byTitle(result)).map((i) => i.side)).toEqual(['family'])
  })

  it('a booking made for someone else never creates an I play scope', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const s = await sessionOf(other, 'For a friend', { audience: 'all' })
    const friend = await makeUser('Fran Friend')
    const id = await forceBooking(s.sessionId, friend)
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [id, me.userId])
    const result = await read(me)
    expect(result.scopes).toEqual([])
    expect(Object.values(byTitle(result)).map((i) => i.side)).toEqual(['other'])
  })
})

describe('calendar.list chips are unchanged and the Day and Week scopes are their self-only subset', () => {
  type Chip = { key: string; label: string; color: number | null }
  const chips = async (actor: Parameters<typeof as>[0]) => ((await as(actor)('calendar.list', { from: D, to: D })) as unknown as { chips: Chip[] }).chips

  it('a coach with no self-play and no children has no chips and no scopes', async () => {
    const coach = await coachAlex()
    await sessionOf(coach, 'Only teaching')
    expect(await chips(coach)).toEqual([])
    expect((await read(coach)).scopes).toEqual([])
  })

  it('a coach who plays has All, I teach and I play in the list and the same three as scopes', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const s = await sessionOf(other, 'Sam plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId })
    const list = await chips(me)
    expect(list.map((c) => [c.key, c.label])).toEqual([['all', 'All'], ['teach', 'I teach'], ['me', 'I play']])
    expect((await read(me)).scopes.map((c) => [c.key, c.label])).toEqual([['all', 'All'], ['teach', 'I teach'], ['play', 'I play']])
  })

  it('a coach who plays and has a child keeps the child chip in the list while Day and Week scopes stay self-only', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const own = await sessionOf(other, 'Sam plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: own.sessionId })
    const list = await chips(me)
    expect(list.map((c) => c.key)).toEqual(['all', 'teach', 'me', kid])
    expect((await read(me)).scopes.map((c) => c.key)).toEqual(['all', 'teach', 'play'])
  })

  it('a coach with only a child keeps the list chips of All, I teach and the child while Day and Week scopes are empty', async () => {
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    expect((await chips(me)).map((c) => c.key)).toEqual(['all', 'teach', kid])
    expect((await read(me)).scopes).toEqual([])
  })

  it('a hitting-only coach keeps the Paid hitting label in both reads', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Pat Hitter', { coaching: false, hitting: true })
    const s = await sessionOf(other, 'Pat plays', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s.sessionId })
    expect((await chips(me)).map((c) => c.label)).toEqual(['All', 'Paid hitting', 'I play'])
    expect((await read(me)).scopes.map((c) => c.label)).toEqual(['All', 'Paid hitting', 'I play'])
  })
})

describe('calendar.days keeps everything else exactly as it was', () => {
  it('adds only side and state to each item and scopes to the result, and leaves the day shape, blocks and the add start alone', async () => {
    const coach = await coachAlex()
    const { sessionId } = await sessionOf(coach, 'Shape check')
    await seat(sessionId, 'confirmed')
    await as(coach)('timeOff.add', { date: D, startTime: '20:00', endTime: '21:00', weekly: false, note: 'private note' })
    const result = await read(coach)
    expect(Object.keys(result).sort()).toEqual(['days', 'scopes', 'timezone', 'title', 'today'])
    const day = result.days[0]
    expect(Object.keys(day).sort()).toEqual(['addStart', 'blocks', 'canAdd', 'date', 'emptyText', 'isToday', 'items', 'title'])
    expect(Object.keys(day.items[0]).sort()).toEqual(ITEM_KEYS.filter((k) => k !== 'offeringKind'))
    expect(day.blocks).toHaveLength(1)
    expect(Object.keys(day.blocks[0]).sort()).toEqual(['endsAt', 'hasNote', 'id', 'repeatText', 'startsAt', 'timeText', 'title', 'weekly'])
    expect(JSON.stringify(result)).not.toContain('private note')
    expect(day.blocks[0]).not.toHaveProperty('side')
    expect(day.blocks[0]).not.toHaveProperty('state')
  })

  it('exposes no player, user or child id beyond the existing links, and the same side and state across a multi-day read', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const friend = await makeUser('Fran Friend')
    const s1 = await sessionOf(other, 'Kid day', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: s1.sessionId, playerIds: [kid] })
    const s2 = await sessionOf(other, 'Friend day', { audience: 'all', startDate: addDays(D, 1) })
    const proxyId = await forceBooking(s2.sessionId, friend)
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [proxyId, me.userId])
    const wide = await read(me, D, addDays(D, 2))
    const text = JSON.stringify(wide)
    for (const id of [kid, friend.userId, friend.playerId as string, me.userId]) expect(text).not.toContain(id)
    const narrow = await read(me, D, D)
    expect(Object.values(byTitle(wide)).find((i) => i.title.startsWith('Kid day'))).toMatchObject({ side: 'family', state: 'confirmed' })
    expect(Object.values(byTitle(narrow)).find((i) => i.title.startsWith('Kid day'))).toMatchObject({ side: 'family', state: 'confirmed' })
  })

  it('stays provider-only and keeps the existing range limits', async () => {
    const player = await makeUser('Dave Kim')
    await expect(as(player)('calendar.days', { from: D, to: D })).rejects.toBeTruthy()
    const coach = await coachAlex()
    await expect(as(coach)('calendar.days', { from: D, to: addDays(D, 42) })).rejects.toMatchObject({ details: { reason: 'range_invalid' } })
    expect((await read(coach, D, addDays(D, 41))).days).toHaveLength(42)
  })

  it('agrees with calendar.list about teach, play and family for the same rows', async () => {
    const other = await coachAlex()
    const me = await playingCoach('Sam Teacher')
    await as(me)('courts.save', { name: 'Sam Court' })
    const y = new Date().getUTCFullYear()
    const kid = (await as(me)('family.addJunior', { displayName: 'Mia Teacher', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const mine = await sessionOf(me as never, 'My own lesson')
    await seat(mine.sessionId, 'confirmed')
    const own = await sessionOf(other, 'I play here', { audience: 'all' })
    const child = await sessionOf(other, 'Mia plays here', { audience: 'all' })
    await as(me)('bookings.create', { sessionId: own.sessionId })
    await as(me)('bookings.create', { sessionId: child.sessionId, playerIds: [kid] })
    const days = itemsOf(await read(me))
    const list = (await as(me)('calendar.list', { from: D, to: D })) as unknown as { items: { id: string; whose: { key: string } }[] }
    const whose = Object.fromEntries(list.items.map((i) => [i.id, i.whose.key]))
    const expectedKey = (side: string) => (side === 'teach' ? 'teach' : side === 'play' ? 'me' : kid)
    expect(days.length).toBe(3)
    for (const item of days) expect([item.id, whose[item.id]]).toEqual([item.id, expectedKey(item.side)])
  })
})
