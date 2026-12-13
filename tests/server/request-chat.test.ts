import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { directThread } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const command = 'messages.start'
const unavailable = { code: 'conflict', details: { reason: 'no_reachable_adult' } }
const blocked = { code: 'forbidden', details: { reason: 'blocked_pair' } }
const outOfScope = { code: 'bad_request', details: { reason: 'not_a_hitting_request' } }
const stale = { code: 'conflict', details: { reason: 'request_not_pending' } }

async function setup({ junior = false, kind = 'hitting', priceCents = 4000 } = {}) {
  const hitter = await makeProvider('Sam Hitter', { hitting: true })
  await verifySafety(hitter)
  await as(hitter)('payHow.update', { takesCash: true })
  const { offering, sessionIds: [sessionId] } = await makeSeries(hitter, {
    kind, priceCents, methods: priceCents ? ['cash'] : [], capacity: 1, audience: 'all',
    levelSystem: 'ntrp', levelMin: 3, levelMax: 4,
  })
  const booker = await makeUser('Pat Booker')
  const playerId = junior
    ? (await as(booker)('family.addJunior', { displayName: 'Junior', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })).id
    : booker.playerId
  const { booking } = await as(booker)('bookings.create', { sessionId, playerIds: [playerId], ...(priceCents ? { method: 'cash' as const } : {}) })
  expect(booking.status).toBe('requested')
  return { hitter, booker, playerId, bookingId: booking.id, sessionId, offeringId: offering.id }
}

const noThread = async () => {
  expect(await db.query('SELECT id FROM conversations')).toEqual([])
  expect(await db.query('SELECT user_id FROM conversation_members')).toEqual([])
}

async function describeSideEffects(bookingId: string) {
  return {
    booking: await db.query('SELECT * FROM bookings WHERE id = $1', [bookingId]),
    messages: await db.query('SELECT * FROM messages'),
    notifications: await db.query('SELECT * FROM notifications'),
    connections: await db.query('SELECT * FROM connections'),
    connectionRequests: await db.query('SELECT * FROM connection_requests'),
    payments: await db.query('SELECT * FROM payments'),
  }
}

describe('Message from a paid hitting join request', () => {
  it('returns the exact adult’s existing 1:1, never the other requester in the same session, without writes to the request or Chat activity', async () => {
    const { hitter, booker, bookingId, sessionId } = await setup()
    const other = await makeUser('Another Booker')
    const { booking: otherBooking } = await as(other)('bookings.create', { sessionId, method: 'cash' })
    const otherThreadId = await directThread(db, hitter.providerId, other.userId)
    const expected = await directThread(db, hitter.providerId, booker.userId)
    const todo = await as(hitter)('todo.list', {})
    const row = todo.cards.find((c) => c.id === `request:${bookingId}`)!
    expect(row.actions.map(({ label, style }) => [label, style])).toEqual([
      ['Let in', 'primary'], ['Decline', 'secondary'], ['Message', 'secondary'],
    ])
    expect(row.actions.find((a) => a.key === 'approve')).toMatchObject({ command: 'bookings.approve', input: { bookingId } })
    expect(row.actions.find((a) => a.key === 'decline')).toMatchObject({ command: 'bookings.decline', input: { bookingId }, confirm: expect.anything() })
    const message = row.actions.find((a) => a.key === 'message')!
    expect(message).toMatchObject({ command, input: { bookingId }, confirm: null, path: null })
    expect(message.input).toEqual({ bookingId })
    const before = await describeSideEffects(bookingId)
    expect(await as(hitter)(command, { bookingId })).toEqual({ threadId: expected })
    expect(await as(hitter)(command, { bookingId: otherBooking.id })).toEqual({ threadId: otherThreadId })
    expect(await describeSideEffects(bookingId)).toEqual(before)
    expect((await as(hitter)('todo.list', {})).cards).toContainEqual(row)
  })

  it('opens only the adult guardian’s 1:1 for a junior and creates no messages or approval changes', async () => {
    const { hitter, booker, playerId, bookingId } = await setup({ junior: true })
    await noThread()
    const before = await describeSideEffects(bookingId)
    const { threadId } = await as(hitter)(command, { bookingId })
    expect(await db.query(`SELECT id, direct_user_id, kind FROM conversations`)).toEqual([{ id: threadId, direct_user_id: booker.userId, kind: 'direct' }])
    expect(await db.query(`SELECT user_id FROM conversation_members WHERE conversation_id = $1`, [threadId]))
      .toEqual(expect.arrayContaining([{ user_id: hitter.userId }, { user_id: booker.userId }]))
    expect(await db.query(`SELECT user_id FROM conversation_members WHERE user_id = $1`, [playerId])).toEqual([])
    expect(await describeSideEffects(bookingId)).toEqual(before)
    expect(await as(hitter)(command, { bookingId })).toEqual({ threadId })
  })

  it('rejects unauthenticated, non-provider, unrelated and mismatched actors and fields outside bookingId', async () => {
    const { hitter, booker, bookingId } = await setup()
    const stranger = await makeProvider('Other Hitter', { hitting: true })
    await expect(as(null)(command, { bookingId })).rejects.toMatchObject({ code: 'unauthorized' })
    await expect(as(booker)(command, { bookingId })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(stranger)(command, { bookingId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as({ ...stranger, providerId: hitter.providerId })(command, { bookingId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(hitter)(command, { bookingId: 'missing' })).rejects.toMatchObject({ code: 'not_found' })
    for (const field of ['userId', 'playerId', 'recipientId', 'groupId', 'threadId']) {
      await expect(as(hitter)(command, { bookingId, [field]: booker.userId })).rejects.toMatchObject({ code: 'bad_request' })
    }
    await noThread()
  })

  it.each([{ kind: 'private' }, { priceCents: 0 }])('never offers Message for out-of-scope requests (%j)', async (opts) => {
    const { hitter, bookingId } = await setup(opts)
    const { cards } = await as(hitter)('todo.list', {})
    expect(cards.find((c) => c.id === `request:${bookingId}`)?.actions.map((a) => a.label)).toEqual(['Let in', 'Decline'])
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(outOfScope)
    await noThread()
  })

  it('rechecks pending state after Decline', async () => {
    const { hitter, bookingId } = await setup()
    await as(hitter)('bookings.decline', { bookingId })
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(stale)
    await noThread()
  })

  it('refuses a request after the session starts', async () => {
    const { hitter, bookingId, sessionId } = await setup()
    await startSession(sessionId)
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(stale)
    await noThread()
  })

  it('rechecks the current paid-hitting role', async () => {
    const { hitter, bookingId } = await setup()
    await db.query('UPDATE providers SET offers_hitting = false WHERE id = $1', [hitter.providerId])
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject({ code: 'forbidden' })
    await noThread()
  })

  it.each(['user_out', 'user_in', 'provider_out', 'provider_in'])('checks both directions of blocks (%s)', async (block) => {
    const { hitter, booker, bookingId } = await setup()
    if (block === 'provider_out') {
      await db.query('INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)', [hitter.providerId, booker.userId])
    } else if (block === 'provider_in') {
      const provider = await makeProvider('Another Hitter', { hitting: true })
      await db.query('UPDATE providers SET user_id = $1 WHERE id = $2', [booker.userId, provider.providerId])
      await db.query('INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)', [provider.providerId, hitter.userId])
    } else {
      const pair = block === 'user_out' ? [hitter.userId, booker.userId] : [booker.userId, hitter.userId]
      await db.query('INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)', pair)
    }
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(blocked)
    await noThread()
  })

  it('does not treat a booking by a former guardian as current entitlement', async () => {
    const { hitter, playerId, bookingId } = await setup({ junior: true })
    const other = await makeUser('New Guardian')
    await db.query('UPDATE players SET guardian_user_id = $2 WHERE id = $1', [playerId, other.userId])
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(unavailable)
    await noThread()
  })

  it.each([
    ['missing adult confirmation', 'UPDATE users SET adult_confirmed_at = NULL WHERE id = $1'],
    ['deleted adult', 'UPDATE users SET deleted_at = now() WHERE id = $1'],
    ['missing messaging entitlement', 'DELETE FROM connections WHERE user_a = $1 OR user_b = $1'],
  ])('refuses %s without creating a conversation', async (_label, sql) => {
    const { hitter, booker, bookingId } = await setup()
    await db.query(sql, [booker.userId])
    await expect(as(hitter)(command, { bookingId })).rejects.toMatchObject(unavailable)
    await noThread()
  })
})
