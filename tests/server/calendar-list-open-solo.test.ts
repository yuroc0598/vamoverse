import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
  await verifySafety(coach)
  const single = (kind: 'private' | 'group' | 'hitting', title: string, startTime: string, extra: Record<string, unknown> = {}) => as(coach)('offerings.create', {
    holidays: 'keep', kind, title, capacity: kind === 'group' ? 8 : 1, priceCents: kind === 'group' ? 4000 : 9000,
    methods: ['cash'], startDate: inDays(3), startTime, durationMinutes: 60, allowOverlap: true, ...extra,
  }) as unknown as Promise<{ offering: { id: string }; sessionId?: string }>
  const priv = await single('private', 'Private lesson', '15:00')
  const hit = await single('hitting', 'Paid hitting', '16:00', { priceCents: 6000 })
  const grp = await single('group', '3.5 Doubles Clinic', '18:00')
  const booked = await single('private', 'Booked private', '19:00')
  const maya = await makeUser('Maya Chen')
  await as(maya)('bookings.create', { sessionId: booked.sessionId!, method: 'cash' })
  return { coach, ids: { priv: priv.sessionId!, hit: hit.sessionId!, grp: grp.sessionId!, booked: booked.sessionId! } }
}

const listOf = async (u: unknown) => as(u as never)('calendar.list', { from: inDays(0), to: inDays(14) }) as unknown as {
  items: { id: string; title: string; who: string | null; isInvite?: boolean }[]
}

describe('calendar.list hides unbooked 1-on-1 (build 79-1)', () => {
  it('shows no empty private/hitting slots, keeps "0 of 8" group clinics and booked privates', async () => {
    const { coach, ids } = await world()
    const items = (await listOf(coach)).items
    const byId = new Map(items.map((i) => [i.id, i]))
    expect(byId.has(`session:${ids.priv}`)).toBe(false)
    expect(byId.has(`session:${ids.hit}`)).toBe(false)
    expect(byId.get(`session:${ids.grp}`)).toMatchObject({ who: '0 of 8' })
    expect(byId.has(`session:${ids.booked}`)).toBe(true)
    expect(byId.get(`session:${ids.booked}`)!.who).not.toBe('No one booked yet')
  })

  it('day and week still carry the open 1-on-1 as unbooked Available time', async () => {    const { coach, ids } = await world()
    const day = await as(coach)('calendar.days', { from: inDays(3), to: inDays(3) }) as unknown as {
      days: { items: { id: string; open: boolean; state: string; who: string | null }[] }[]
    }
    const open = day.days[0].items.find((i) => i.id === `session:${ids.priv}`)
    expect(open).toMatchObject({ open: true, state: 'unbooked', who: 'No one booked yet' })
    const week = await as(coach)('calendar.weeks', { from: inDays(0), count: 2, weekStart: 0 }) as unknown as {
      weeks: { notBooked: string | null }[]
    }
    expect(week.weeks.some((w) => w.notBooked && /lesson|hitting|open time/.test(w.notBooked))).toBe(true)
  })

  it('keeps a private session with a pending phone invite in the agenda', async () => {
    const { coach, ids } = await world()
    await as(coach)('bookings.invitePhone', { sessionId: ids.priv, phone: '(415) 555-0105', name: 'Sam' })
    const items = (await listOf(coach)).items
    const row = items.find((i) => i.id === `session:${ids.priv}`)
    expect(row).toBeTruthy()
    expect(row!.isInvite).toBe(true)
  })
})
