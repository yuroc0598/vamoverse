import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coachWithCourts() {
  const c = await makeProvider('Coach')
  const a = await as(c)('courts.save', { name: 'Zebra Park' })
  const b = await as(c)('courts.save', { name: 'Acorn Park' })
  const d = await as(c)('courts.save', { name: 'Mango Courts' })
  return { c, ids: [a.id, b.id, d.id] }
}

describe('courts.reorder (Settings → Coaching → Home courts)', () => {
  it('lists courts in sort order and appends new courts at the end', async () => {
    const { c, ids } = await coachWithCourts()
    expect((await as(c)('courts.list', {})).map((x) => x.id)).toEqual(ids)
    const added = await as(c)('courts.save', { name: 'First Alphabetically' })
    expect((await as(c)('courts.list', {})).map((x) => x.id)).toEqual([...ids, added.id])
  })

  it('reorders every court and returns the new order', async () => {
    const { c, ids } = await coachWithCourts()
    const [a, b, d] = ids
    const reordered = await as(c)('courts.reorder', { courtIds: [d, a, b] })
    expect(reordered.map((x) => x.id)).toEqual([d, a, b])
    expect((await as(c)('courts.list', {})).map((x) => x.id)).toEqual([d, a, b])
  })

  it('refuses a partial list, an unknown id, a duplicate, and another coach’s court', async () => {
    const { c, ids } = await coachWithCourts()
    const [a, b] = ids
    await expect(as(c)('courts.reorder', { courtIds: [a, b] })).rejects.toMatchObject({ details: { reason: 'courts_reorder_mismatch' } })
    await expect(as(c)('courts.reorder', { courtIds: [...ids, 'crt_missing'] })).rejects.toMatchObject({ details: { reason: 'courts_reorder_mismatch' } })
    await expect(as(c)('courts.reorder', { courtIds: [a, a, b] })).rejects.toMatchObject({ details: { reason: 'courts_reorder_mismatch' } })
    const other = await makeProvider('Other')
    const theirs = await as(other)('courts.save', { name: 'Theirs' })
    await expect(as(c)('courts.reorder', { courtIds: [...ids.slice(0, 2), theirs.id] })).rejects.toMatchObject({ details: { reason: 'courts_reorder_mismatch' } })
    expect((await as(c)('courts.list', {})).map((x) => x.id)).toEqual(ids)
  })

  it('keeps the order after a delete and a rename', async () => {
    const { c, ids } = await coachWithCourts()
    const [a, b, d] = ids
    await as(c)('courts.reorder', { courtIds: [d, a, b] })
    await as(c)('courts.delete', { courtId: a })
    expect((await as(c)('courts.list', {})).map((x) => x.id)).toEqual([d, b])
    await as(c)('courts.save', { id: b, name: 'Renamed Park' })
    expect((await as(c)('courts.list', {})).map((x) => [x.id, x.name])).toEqual([[d, 'Mango Courts'], [b, 'Renamed Park']])
  })

  it('exposes sortOrder on every court', async () => {
    const { c } = await coachWithCourts()
    for (const court of await as(c)('courts.list', {})) expect(typeof court.sortOrder).toBe('number')
  })
})
