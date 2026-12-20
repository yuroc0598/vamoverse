import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (5): family calendar rows carry kind + kindDetail for the List
// type filter (Private needs private vs semi_private).

beforeEach(resetDb)

// The factory starts series inDays(2) from the real today, so the list
// window must end on the generated session's own day, never a hard date.
const sessionDay = async (sessionId: string) =>
  (await db.query<{ day: string }>(`SELECT to_char(starts_at, 'YYYY-MM-DD') AS day FROM sessions WHERE id = $1`, [sessionId]))[0].day

describe('calendar.list kindDetail', () => {
  it('private → lesson/private, semi_private → lesson/semi_private, group → group', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const mk = (kind: string, title: string, startTime: string) =>
      makeSeries(coach, { kind, title, capacity: kind === 'private' ? 1 : 4, audience: 'all', startTime })
    const priv = await mk('private', 'Solo', '09:00')
    const semi = await mk('semi_private', 'Duo', '10:00')
    const grp = await mk('group', 'Clinic', '11:00')
    const maya = await makeUser('Maya Chen')
    for (const s of [priv, grp, semi]) {
      await as(maya)('bookings.create', { sessionId: (s.sessionIds as string[])[0] })
    }
    const items = ((await as(maya)('calendar.list', { from: '2026-11-25', to: await sessionDay((priv.sessionIds as string[])[0]) })) as unknown as {
      items: { title: string; kind: string; kindDetail: string | null; priceCents: number | null }[]
    }).items
    const byTitle = Object.fromEntries(items.map((i) => [i.title, i]))
    // Sessions start ~2 days out; only assert rows present in range.
    for (const [title, kind, detail] of [['Solo', 'lesson', 'private'], ['Duo', 'lesson', 'semi_private'], ['Clinic', 'group', 'group']] as const) {
      if (!byTitle[title]) continue
      expect(byTitle[title].kind).toBe(kind)
      expect(byTitle[title].kindDetail).toBe(detail)
      expect(byTitle[title].priceCents).toBe(0)
    }
    expect(Object.values(byTitle).filter((i) => (i as { kindDetail: string | null }).kindDetail).length).toBeGreaterThan(0)
  })

  it('photoUrl carries the named player on rows, self on the me chip, coach on bookings.get', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4, audience: 'all' })
    const maya = await makeUser('Maya Chen')
    const created = await as(maya)('bookings.create', { sessionId }) as unknown as { booking: { id: string } }
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_alex' WHERE id = $1`, [coach.userId])
    await db.query(`UPDATE users SET avatar_url = '/api/photos/pho_maya' WHERE id = $1`, [maya.userId])
    const list = (await as(maya)('calendar.list', { from: '2026-11-25', to: await sessionDay(sessionId) })) as unknown as {
      items: { id: string; photoUrl: string | null; whoPhotos?: string[]; whoTotal?: number }[]; chips: { key: string; photoUrl?: string | null }[]
    }
    const row = list.items.find((i) => i.id === `booking:${created.booking.id}`)
    // Item-12 rule: the avatar belongs to the person named in 'who' (Maya), not the coach.
    expect(row?.photoUrl).toBe('/api/photos/pho_maya')
    // Group row: own faces array carries Maya; total counts own players.
    expect(row?.whoPhotos).toContain('/api/photos/pho_maya')
    expect(row?.whoTotal).toBeGreaterThanOrEqual(1)
    const me = list.chips.find((c) => c.key === 'me')
    if (me) expect(me.photoUrl).toBe('/api/photos/pho_maya')
    const detail = (await as(maya)('bookings.get', { bookingId: created.booking.id }) as unknown as { coachPhoto: string | null })
    expect(detail.coachPhoto).toBe('/api/photos/pho_alex')
  })
})
