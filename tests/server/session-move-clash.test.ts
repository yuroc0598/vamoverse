import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const sam = await makeProvider('Sam', { coaching: true, hitting: true })
  const { sessionIds: [busy] } = await makeSeries(sam, { kind: 'hitting', capacity: 1, startTime: '16:00', priceCents: 0 })
  const { sessionIds: [mover] } = await makeSeries(sam, { kind: 'hitting', capacity: 1, startTime: '18:00', priceCents: 0 })
  const dave = await makeUser('Dave Kim')
  await as(dave)('bookings.create', { sessionId: busy })
  return { sam, busy, mover }
}

const startsAt = async (id: string) => (await db.query<{ starts_at: Date }>(`SELECT starts_at FROM sessions WHERE id = $1`, [id]))[0].starts_at

describe('moving a hitting session onto a booked time', () => {
  it('sessions.move answers 409 with the clashing lesson name and time, and moves nothing', async () => {
    const { sam, mover } = await world()
    const before = await startsAt(mover)
    const err = await as(sam)('sessions.move', { sessionId: mover, startTime: '16:30' }).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict', details: { reason: 'overlap_booked' } })
    expect(err.message).toMatch(/with Dave Kim at .+ Pick another time\./)
    expect(await startsAt(mover)).toEqual(before)
  })

  it('sessions.update and the move preview answer the same clash', async () => {
    const { sam, mover } = await world()
    const before = await startsAt(mover)
    await expect(as(sam)('sessions.update', { sessionId: mover, startTime: '16:30' })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'overlap_booked' },
    })
    await expect(as(sam)('sessions.movePreview', { sessionId: mover, startTime: '16:30' })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'overlap_booked' },
    })
    expect(await startsAt(mover)).toEqual(before)
  })

  it('an empty overlapping time asks with overlap_empty, and Move anyway lands', async () => {
    const { sam, mover } = await world()
    const { sessionIds: [open] } = await makeSeries(sam, { capacity: 4, startTime: '14:00', priceCents: 0 })
    const err = await as(sam)('sessions.move', { sessionId: mover, startTime: '14:30' }).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict', details: { reason: 'overlap_empty', emptySessionIds: [open] } })
    const done = await as(sam)('sessions.move', { sessionId: mover, startTime: '14:30', allowOverlap: true, removeEmpty: true })
    expect(done).toMatchObject({ moved: true })
  })
})
