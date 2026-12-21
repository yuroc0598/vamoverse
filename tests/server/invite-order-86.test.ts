import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { postUpdate } from '@/server/modules/messaging/updates'

beforeEach(resetDb)

// #37: the server read path orders by (created_at, id), so rapid series
// invites render in one deterministic order on every load — no shuffle.
describe('#37: series-invite read order is deterministic', () => {
  it('five rapid invite posts read back in the same order twice', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 4, methods: ['cash'], priceCents: 9000 })
    await as(maya)('bookings.create', { sessionId: sid, method: 'cash' })
    const direct = (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
    await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [direct])
    for (let i = 1; i <= 5; i++) {
      const r = await postUpdate(db, { kind: 'invite', eventKey: `invite:bkg_${i}:t1`, actor: 'coach',
        target: { direct: { providerId: coach.providerId, familyUserId: maya.userId } },
        params: { coach: 'Alex', family: 'Maya', item: `Clinic ${i}`, who: 'you' },
        subject: { type: 'booking', id: `bkg_${i}` } })
      expect(r.posted.length).toBeGreaterThan(0)
    }
    const read = async () => ((await as(maya)('messages.read', { threadId: direct })) as unknown as {
      messages: { id: string; update: { kind: string } | null }[] }).messages
      .filter((m) => m.update?.kind === 'invite').map((m) => m.id)
    const first = await read()
    expect(first).toHaveLength(5)
    expect(await read()).toEqual(first)
    const ordered = await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'others' ORDER BY created_at, id`, [direct])
    expect(first).toEqual(ordered.map((r) => r.id))
  })
})
