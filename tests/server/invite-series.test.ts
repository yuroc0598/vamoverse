import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, formatDateTime, weekdayOf, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
  await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
  return { coach, dave, leo }
}

const weeklyFor = (playerId: string, start: string, more: Record<string, unknown> = {}) => ({
  holidays: 'keep', kind: 'private', title: 'Leo’s lessons', capacity: 1, priceCents: 9000, methods: ['cash'], audience: 'all',
  startDate: start, startTime: '17:00', durationMinutes: 60, repeatWeekdays: [weekdayOf(start)], endDate: addDays(start, 28), forPlayerId: playerId, allowOverlap: true, ...more,
}) as never

const invites = (playerId: string) => db.query<{ id: string; status: string }>(
  `SELECT b.id, b.status FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = $1 ORDER BY s.starts_at`, [playerId])

describe('a coach’s weekly invite is one To do card for the family', () => {
  it('shows one card naming the days and first date, opening the first lesson to accept them all', async () => {
    const { coach, dave, leo } = await family()
    const start = inDays(3)
    await as(coach)('offerings.create', weeklyFor(leo.id, start))
    const [firstInvite] = await invites(leo.id)
    const cards = (await as(dave)('todo.list', {})).cards.filter((c) => c.kind.startsWith('invite'))
    const date = formatDateTime(zonedToUtc(start, '12:00', 'America/Los_Angeles'), 'America/Los_Angeles', { weekday: undefined, hour: undefined, minute: undefined })
    expect(cards).toEqual([expect.objectContaining({
      kind: 'invite_series', badge: true, path: `/b/${firstInvite.id}`,
      text: `Alex invited Leo to weekly private lessons · ${DAYS[weekdayOf(start)]} from ${date}`,
    })])
    expect(cards[0].actions.map((a) => [a.label, a.path, a.command, a.input])).toEqual([
      ['Accept', `/b/${firstInvite.id}`, null, null],
      ['Decline', null, 'bookings.declineInvite', { bookingId: firstInvite.id, allInSeries: true }],
    ])
    expect(cards[0].actions[1].confirm?.text).toBe('Decline all 5 lessons?')
    await as(dave)('bookings.acceptInvite', { bookingId: firstInvite.id, allInSeries: true, method: 'cash' })
    expect((await invites(leo.id)).map((b) => b.status)).toEqual(Array(5).fill('confirmed'))
    expect((await as(dave)('todo.list', {})).cards.filter((c) => c.kind.startsWith('invite'))).toEqual([])
  })

  it('every two weeks reads that way', async () => {
    const { coach, dave, leo } = await family()
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3), { repeatEveryWeeks: 2, endDate: addDays(inDays(3), 42) }))
    const card = (await as(dave)('todo.list', {})).cards.find((c) => c.kind === 'invite_series')!
    expect(card.text).toMatch(/^Alex invited Leo to private lessons every 2 weeks · [A-Z][a-z]+days from [A-Z][a-z]{2} \d{1,2}$/)
  })

  it('Decline turns down every lesson and tells the coach once', async () => {
    const { coach, dave, leo } = await family()
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3)))
    const decline = (await as(dave)('todo.list', {})).cards.find((c) => c.kind === 'invite_series')!.actions[1]
    await as(dave)(decline.command as 'bookings.declineInvite', decline.input as never)
    expect((await invites(leo.id)).map((b) => b.status)).toEqual(Array(5).fill('declined'))
    expect(await db.query(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.declined'`, [coach.userId])).toEqual([{ title: 'Leo Kim declined all 5 lessons' }])
    expect((await as(dave)('todo.list', {})).cards.filter((c) => c.kind.startsWith('invite'))).toEqual([])
  })

  it('a single invite keeps its own card, and one lesson left in a series reads as a single invite', async () => {
    const { coach, dave, leo } = await family()
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3), { repeatWeekdays: null, endDate: null }))
    expect((await as(dave)('todo.list', {})).cards.filter((c) => c.kind.startsWith('invite')).map((c) => c.kind)).toEqual(['invite'])
    await db.query(`DELETE FROM bookings`)
    await db.query(`DELETE FROM sessions`)
    await db.query(`DELETE FROM offerings`)
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3), { endDate: addDays(inDays(3), 7) }))
    const [one] = await invites(leo.id)
    await as(dave)('bookings.declineInvite', { bookingId: one.id })
    expect((await as(dave)('todo.list', {})).cards.filter((c) => c.kind.startsWith('invite')).map((c) => c.kind)).toEqual(['invite'])
  })

  it('nothing is preselected without history; after paying cash once, cash is suggested', async () => {
    const { coach, dave, leo } = await family()
    await connectPayouts(coach)
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3), { methods: ['card', 'cash'] }))
    const [first, second] = await invites(leo.id)
    expect((await as(dave)('bookings.get', { bookingId: first.id })).suggestedMethod).toBeNull()
    await as(dave)('bookings.acceptInvite', { bookingId: first.id, method: 'cash' })
    expect((await as(dave)('bookings.get', { bookingId: second.id })).suggestedMethod).toBe('cash')
    const { sessionIds: [open] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 3000, methods: ['card', 'cash'], audience: 'all', startTime: '08:00' })
    expect((await as(dave)('sessions.view', { sessionId: open })).suggestedMethod).toBe('cash')
    expect((await as(await makeUser('New Person'))('sessions.view', { sessionId: open })).suggestedMethod).toBeNull()
  })
})

describe('cancelling a lesson someone was only invited to', () => {
  it('says the invite is withdrawn, not that nothing was paid', async () => {
    const { coach, leo } = await family()
    await as(coach)('offerings.create', weeklyFor(leo.id, inDays(3), { repeatWeekdays: null, endDate: null }))
    const [{ id: sessionId }] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE player_id = $1`, [leo.id])
    const confirm = (await as(coach)('sessions.get', { sessionId })).cancelConfirm!
    expect(confirm).toContain('Dave Kim’s invite is withdrawn.')
    expect(confirm).not.toContain('nothing to refund')
  })
})
