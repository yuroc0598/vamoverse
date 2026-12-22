import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Loc = { id: string; title: string; startsAt: string; endsAt: string; timezone: string; lat: number; lng: number }

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const v0 = await as(coach)('courts.save', { name: 'Club Court', address: '1 Club Way' }) as unknown as { id: string }
  const v1 = await as(coach)('courts.save', { name: 'Park Court', address: '2 Park Way', latitude: 37.33, longitude: -121.89 }) as unknown as { id: string }
  const { sessionIds: [s1, s2] } = await makeSeries(coach, {
    title: 'Clinic', kind: 'group', capacity: 4, audience: 'all', methods: [], priceCents: 0,
    repeatWeekdays: [1], courtId: v0.id,
  })
  const maya = await makeUser('Maya Chen')
  const sam = await makeUser('Sam Park')
  await as(maya)('bookings.create', { sessionId: s1 })
  await as(sam)('bookings.create', { sessionId: s2 })
  await as(coach)('sessions.move', { sessionId: s1, courtId: v1.id })
  const t1 = (await as(maya)('messages.start', { sessionId: s1 })).threadId as string
  const t2 = (await as(sam)('messages.start', { sessionId: s2 })).threadId as string
  return { coach, maya, sam, s1, s2, t1, t2 }
}

const locs = (r: unknown) => (r as { locations: Loc[] }).locations

describe('messages.threadLocations', () => {
  it('nonmember is refused', async () => {
    const w = await world()
    const eve = await makeUser('Eve Stone')
    await expect(as(eve)('messages.threadLocations', { threadId: w.t1 })).rejects.toThrow()
  })

  it('enrolled family sees its venue; unrelated family sees none of it', async () => {
    const w = await world()
    const a = locs(await as(w.maya)('messages.threadLocations', { threadId: w.t1 }))
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ id: w.s1, title: 'Park Court', timezone: 'America/Los_Angeles', lat: 37.33, lng: -121.89 })
    expect(Object.keys(a[0]).sort()).toEqual(['endsAt', 'id', 'lat', 'lng', 'startsAt', 'timezone', 'title'])
    expect(locs(await as(w.sam)('messages.threadLocations', { threadId: w.t2 }))).toEqual([])
  })

  it('guardian sees the venue through an active child booking', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const v = await as(coach)('courts.save', { name: 'Park Court', address: '2 Park Way', latitude: 37.33, longitude: -121.89 }) as unknown as { id: string }
    const { sessionIds: [s1] } = await makeSeries(coach, {
      title: 'Juniors', kind: 'group', capacity: 4, audience: 'juniors', methods: [], priceCents: 0,
      repeatWeekdays: [1], courtId: v.id,
    })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    await as(dave)('bookings.create', { sessionId: s1, playerIds: [leo.id] })
    const t = (await as(dave)('messages.start', { sessionId: s1 })).threadId as string
    const got = locs(await as(dave)('messages.threadLocations', { threadId: t }))
    expect(got).toMatchObject([{ id: s1, title: 'Park Court', lat: 37.33, lng: -121.89 }])
  })

  it('coach sees the same shape as the family (reverse actor)', async () => {
    const w = await world()
    const fam = await as(w.maya)('messages.threadLocations', { threadId: w.t1 }) as unknown as { locations: Loc[] }
    const coa = await as(w.coach)('messages.threadLocations', { threadId: w.t1 }) as unknown as { locations: Loc[] }
    expect(coa).toEqual(fam)
    expect(coa.locations).toHaveLength(1)
  })

  it('direct thread surfaces the enrolled venue (session threads stay scoped)', async () => {
    const w = await world()
    const t = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId as string
    expect(locs(await as(w.maya)('messages.threadLocations', { threadId: t }))).toMatchObject([{ id: w.s1, title: 'Park Court' }])
  })
})

async function directWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const v = await as(coach)('courts.save', { name: 'Park Court', address: '2 Park Way', latitude: 37.33, longitude: -121.89 }) as unknown as { id: string }
  const { sessionIds: [live, next] } = await makeSeries(coach, {
    title: 'Clinic', kind: 'group', capacity: 4, audience: 'all', methods: [], priceCents: 0,
    repeatWeekdays: [1], courtId: v.id,
  })
  const dave = await makeUser('Dave Kim')
  const year = new Date().getUTCFullYear() - 12
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${year}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
  const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${year}-06-01`, guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
  await as(dave)('bookings.create', { sessionId: live, playerIds: [leo.id] })
  await as(dave)('bookings.create', { sessionId: next, playerIds: [noah.id] })
  await db.query(`UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1`, [live])
  const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId as string
  return { coach, dave, live, next, threadId }
}

describe('messages.threadLocations direct branch', () => {
  it('providerId-only direct lists active then upcoming for both actors', async () => {
    const w = await directWorld()
    const fam = locs(await as(w.dave)('messages.threadLocations', { threadId: w.threadId }))
    expect(fam.map((l) => l.id)).toEqual([w.live, w.next])
    expect(fam[0]).toMatchObject({ title: 'Park Court', lat: 37.33, lng: -121.89 })
    const coa = locs(await as(w.coach)('messages.threadLocations', { threadId: w.threadId }))
    expect(coa).toEqual(fam)
  })

  it('unrelated family stays out even for the coach', async () => {
    const w = await directWorld()
    const sam = await makeUser('Sam Park')
    const v2 = await as(w.coach)('courts.save', { name: 'Hill Court', address: '9 Hill Rd', latitude: 37.0, longitude: -122.0 }) as unknown as { id: string }
    const { sessionIds: [other] } = await makeSeries(w.coach, {
      title: 'Adults', kind: 'group', capacity: 4, audience: 'adults', methods: [], priceCents: 0,
      repeatWeekdays: [2], startTime: '10:00', allowOverlap: true, courtId: v2.id,
    })
    await as(sam)('bookings.create', { sessionId: other })
    for (const actor of [w.dave, w.coach]) {
      const got = locs(await as(actor)('messages.threadLocations', { threadId: w.threadId }))
      expect(got.some((l) => l.id === other)).toBe(false)
      expect(got.map((l) => l.id).sort()).toEqual([w.live, w.next].sort())
    }
  })

  it('blocked either direction refuses both actors', async () => {
    const w = await directWorld()
    await as(w.dave)('messages.block', { threadId: w.threadId })
    await expect(as(w.dave)('messages.threadLocations', { threadId: w.threadId }))
      .rejects.toMatchObject({ details: { reason: 'blocked_pair' } })
    await expect(as(w.coach)('messages.threadLocations', { threadId: w.threadId }))
      .rejects.toMatchObject({ details: { reason: 'blocked_pair' } })
  })

  it('coach-blocked family refuses both actors', async () => {
    const w = await directWorld()
    await as(w.coach)('messages.block', { threadId: w.threadId })
    await expect(as(w.dave)('messages.threadLocations', { threadId: w.threadId }))
      .rejects.toMatchObject({ details: { reason: 'blocked_pair' } })
    await expect(as(w.coach)('messages.threadLocations', { threadId: w.threadId }))
      .rejects.toMatchObject({ details: { reason: 'blocked_pair' } })
  })

  it('direct thread with no coords venues is empty', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [s1] } = await makeSeries(coach, {
      title: 'Clinic', kind: 'group', capacity: 4, audience: 'all', methods: [], priceCents: 0, repeatWeekdays: [1],
    })
    const zed = await makeUser('Zed Fox')
    await as(zed)('bookings.create', { sessionId: s1 })
    const t = (await as(zed)('messages.start', { providerId: coach.providerId })).threadId as string
    expect(locs(await as(zed)('messages.threadLocations', { threadId: t }))).toEqual([])
  })
})
