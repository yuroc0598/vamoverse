import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const findable = async (name: string) => {
  const who = await makeUser(name)
  await as(who)('account.update', { findVisibility: 'everyone' })
  return who
}

beforeEach(resetDb)

describe('invitations: per-user delete', () => {
  it('hiding a pending invitation removes it for you only; answering still works', async () => {
    const [maya, dana] = [await findable('Maya Lee'), await findable('Dana Cruz')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId, note: 'Hit Saturday?' })
    expect(await as(dana)('connections.hideInvitation', { requestId })).toEqual({ hidden: true })
    expect(await as(dana)('connections.hideInvitation', { requestId })).toEqual({ hidden: true })
    expect(await as(dana)('connections.requests', {})).toMatchObject({ incoming: [], past: [] })
    expect((await as(maya)('connections.requests', {})).outgoing).toMatchObject([{ requestId }])
    const { threadId } = await as(dana)('connections.accept', { requestId })
    expect(threadId).toMatch(/^cnv_/)
  })

  it('accepted and declined invitations land in past until each user deletes their own copy', async () => {
    const [maya, dana, sam] = [await findable('Maya Lee'), await findable('Dana Cruz'), await findable('Sam Hill')]
    const kept = await as(maya)('connections.request', { userId: dana.userId, note: 'Hit Saturday?' })
    const dropped = await as(sam)('connections.request', { userId: dana.userId, note: 'Sunday?' })
    await as(dana)('connections.accept', { requestId: kept.requestId })
    await as(dana)('connections.decline', { requestId: dropped.requestId })
    expect(await as(dana)('connections.requests', {})).toMatchObject({
      incoming: [],
      past: [
        { requestId: dropped.requestId, status: 'declined', direction: 'incoming', note: 'Sunday?' },
        { requestId: kept.requestId, status: 'accepted', direction: 'incoming', note: 'Hit Saturday?' },
      ],
    })
    expect((await as(dana)('connections.requests', {})).past[0].person).toMatchObject({ name: 'Sam Hill' })
    expect((await as(maya)('connections.requests', {})).past).toMatchObject([
      { requestId: kept.requestId, status: 'accepted', direction: 'outgoing' },
    ])
    expect((await as(sam)('connections.requests', {})).past).toEqual([])
    expect((await as(sam)('connections.requests', {})).outgoing).toMatchObject([{ requestId: dropped.requestId }])
    await as(dana)('connections.hideInvitation', { requestId: dropped.requestId })
    expect((await as(dana)('connections.requests', {})).past.map((p) => p.requestId)).toEqual([kept.requestId])
    expect((await as(sam)('connections.requests', {})).outgoing).toMatchObject([{ requestId: dropped.requestId }])
    await as(maya)('connections.hideInvitation', { requestId: kept.requestId })
    expect((await as(maya)('connections.requests', {})).past).toEqual([])
    expect((await as(dana)('connections.requests', {})).past.map((p) => p.requestId)).toEqual([kept.requestId])
  })

  it('a declined-then-lapsed invitation moves from sent to past, and past never lapses', async () => {
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    await as(dana)('connections.decline', { requestId })
    await db.query(`UPDATE connection_requests SET created_at = now() - interval '31 days', decided_at = now() - interval '60 days' WHERE id = $1`, [requestId])
    expect((await as(maya)('connections.requests', {})).outgoing).toEqual([])
    expect((await as(maya)('connections.requests', {})).past).toEqual([])
    expect(await as(dana)('connections.requests', {})).toMatchObject({
      incoming: [],
      past: [{ requestId, status: 'declined', direction: 'incoming' }],
    })
  })

  it('a stranger cannot hide someone else’s invitation, and unknown ids are not found', async () => {
    const [maya, dana, sam] = [await findable('Maya'), await findable('Dana'), await findable('Sam')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    await expect(as(sam)('connections.hideInvitation', { requestId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(maya)('connections.hideInvitation', { requestId: 'crq_doesnotexist' })).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(dana)('connections.requests', {})).incoming).toMatchObject([{ requestId }])
  })

  it('hiding never changes the request row itself: block and report still see it', async () => {
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId, note: 'buy now' })
    await as(dana)('connections.hideInvitation', { requestId })
    expect(await as(dana)('connections.report', { requestId, reason: 'Selling' })).toEqual({ reported: true, blocked: true })
    expect(await db.query(`SELECT status FROM connection_requests WHERE id = $1`, [requestId])).toEqual([{ status: 'declined' }])
  })
})
