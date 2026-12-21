import { beforeEach, describe, expect, it } from 'vitest'
import { formatDateTime } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const cards = async (who: Actor) => (await as(who)('todo.list', {})).cards as { id: string; kind: string; text: string }[]
const rows = async (who: Actor) => ((await as(who)('todo.thread', {})) as unknown as { open: { id: string; kind: string; title: string; context: string }[] }).open
const lessonDate = async (sessionId: string) => {
  const [s] = await db.query<{ startsAt: Date; timezone: string }>(
    `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
  return formatDateTime(s.startsAt, s.timezone, { hour: undefined, minute: undefined })
}

const weekday = async (sessionId: string) => {
  const [s] = await db.query<{ startsAt: Date; timezone: string }>(
    `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
  return new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, weekday: 'long' }).format(new Date(s.startsAt))
}

async function world() {
  const alex = await makeProvider('Alex Rivera')
  await connectPayouts(alex)
  await verifySafety(alex)
  await as(alex)('payHow.update', { venmoHandle: 'alex-tennis' })
  const sarah = await makeUser('Sarah Patel')
  return { alex, sarah }
}

describe('Yurong To-do rows name the lesson date', () => {
  it('claim row carries the lesson date (#17 Sarah $30 Venmo)', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.alex, { title: 'Saturday Match Play', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 3000 })
    const booked = await as(w.sarah)('bookings.create', { sessionId: sid, method: 'venmo' })
    await as(w.sarah)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    const card = (await cards(w.alex)).find((c) => c.kind === 'claim')!
    expect(card.text).toBe(`Sarah Patel says they paid $30 by Venmo for Saturday Match Play on ${await lessonDate(sid)}.`)
    const claimRow = (await rows(w.alex)).find((r) => r.kind === 'claim')!
    expect(claimRow.context).toBe(`Saturday Match Play · ${await lessonDate(sid)}`)
  })

  it('two same-price claims disambiguate by date (#39/94 Leo JD twice)', async () => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2015-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const a = await makeSeries(w.alex, { title: 'JD', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 3500, startDate: inDays(2) })
    const b = await makeSeries(w.alex, { title: 'JD', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 3500, startDate: inDays(4), startTime: '18:00' })
    for (const s of [a, b]) {
      const booked = await as(dave)('bookings.create', { sessionId: s.sessionIds[0], playerIds: [leo], method: 'venmo' })
      await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    }
    const found = (await cards(w.alex)).filter((c) => c.kind === 'claim' && c.text.includes('JD'))
    expect(found).toHaveLength(2)
    expect(found[0].text).not.toBe(found[1].text)
    for (const r of found) expect(r.text).toMatch(/ on \w+, \w+ \d{1,2}\.$/)
    const threads = (await rows(w.alex)).filter((t) => t.kind === 'claim' && t.context.startsWith('Leo’s JD · '))
    expect(threads.map((t) => t.context).sort()).toEqual(
      (await Promise.all([a, b].map((s) => lessonDate(s.sessionIds[0])))).map((d) => `Leo’s JD · ${d}`).sort())
  })

  it('group move row shows old→new plus date (#41)', async () => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2015-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds: [sid] } = await makeSeries(w.alex, { title: 'Kim Group', audience: 'all', capacity: 4, methods: ['cash'], priceCents: 9000, startTime: '16:30' })
    await as(dave)('bookings.create', { sessionId: sid, playerIds: [leo], method: 'cash' })
    await as(w.alex)('sessions.move', { sessionId: sid, startTime: '17:30' })
    const card = (await cards(dave)).find((c) => c.kind === 'move_ok')!
    expect(card.text).toBe(`Alex moved Leo’s ${await weekday(sid)} group to 4:30 → 5:30 PM ${await lessonDate(sid)}.`)
    const moveRow = (await rows(dave)).find((r) => r.kind === 'move_ok')!
    expect(moveRow.context).toBe(`Kim Group · 4:30 → 5:30 PM ${await lessonDate(sid)}`)
  })

  it('1:1 move row shows old→new plus date', async () => {
    const w = await world()
    const maya = await makeUser('Maya Chen')
    const { sessionIds: [sid] } = await makeSeries(w.alex, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '17:00' })
    await as(maya)('bookings.create', { sessionId: sid, method: 'cash' })
    await as(w.alex)('sessions.move', { sessionId: sid, startTime: '18:00' })
    const card = (await cards(maya)).find((c) => c.kind === 'move_ok')!
    expect(card.text).toMatch(/^Alex moved your lesson to 5 → 6 PM \w+, \w+ \d{1,2}\.$/)
    const moveRow = (await rows(maya)).find((r) => r.kind === 'move_ok')!
    expect(moveRow.context).toBe(`Private · 5 → 6 PM ${await lessonDate(sid)}`)
  })

  it('pay row r6 carries the lesson date already on the card', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.alex, { title: 'Saturday Match Play', audience: 'all', capacity: 4, methods: ['venmo'], priceCents: 3000 })
    await as(w.sarah)('bookings.create', { sessionId: sid, method: 'venmo' })
    const payRow = (await rows(w.sarah)).find((r) => r.kind === 'pay')!
    expect(payRow.context).toContain(await lessonDate(sid))
  })
})
