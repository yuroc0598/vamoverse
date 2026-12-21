import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { postUpdate } from '@/server/modules/messaging/updates'
import { threadNeedsAction } from '@/server/modules/messaging/messages'

beforeEach(resetDb)

type UpdateMsg = { update: { kind: string; action: { label: string } | null; secondAction: { label: string } | null } | null }

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const { sessionIds: [sid] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all', methods: ['cash'], priceCents: 9000 })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const inv = await as(coach)('bookings.invite', { sessionId: sid, playerId: (maya as unknown as { playerId: string }).playerId }) as unknown as { bookingId: string }
  await as(coach)('sessions.move', { sessionId: sid, startTime: '10:30' })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
  await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [direct])
  const target = { direct: { providerId: coach.providerId, familyUserId: maya.userId } }
  await postUpdate(db, { kind: 'invite', eventKey: `invite:${inv.bookingId}:t1`, actor: 'coach', target,
    params: { coach: 'Alex', family: 'Maya', item: 'Tuesday Clinic', who: 'you' }, subject: { type: 'booking', id: inv.bookingId } })
  await postUpdate(db, { kind: 'booking_moved', eventKey: `booking_moved:${inv.bookingId}:t1`, actor: 'coach', target,
    params: { item: 'Clinic', coach: 'Alex', from: '9 AM', to: '10:30 AM', day: 'Tue, Dec 22', date: ' Tue, Dec 22', mine: 'your Clinic' },
    subject: { type: 'booking', id: inv.bookingId } })
  return { coach, maya, bookingId: inv.bookingId, direct, sid }
}

async function buttons(viewer: { userId: string }, threadId: string, kind: string) {
  const r = await as(viewer as never)('messages.read', { threadId }) as unknown as { messages: (UpdateMsg & { kind: string })[] }
  const m = r.messages.find((x) => x.update?.kind === kind)!
  expect(m).toBeTruthy()
  return { action: m.update!.action?.label ?? null, second: m.update!.secondAction?.label ?? null }
}

describe('#68: invite is the single answer path while pending', () => {
  it('chat shows invite Decline but no move OK/Cant, no dot, todo invite-only', async () => {
    const w = await world()
    expect(await buttons(w.maya, w.direct, 'invite')).toEqual({ action: 'View booking', second: 'Decline' })
    expect(await buttons(w.maya, w.direct, 'booking_moved')).toEqual({ action: 'View booking', second: null })
    expect(await threadNeedsAction(db, w.maya.userId, w.direct)).toBe(true)
    const cards = (await as(w.maya)('todo.list', {})) as unknown as { cards: { kind: string }[] }
    expect(cards.cards.map((c) => c.kind)).toEqual(['invite'])
  })

  it('invite detail carries the move ask as context (pending, not actionable server-side)', async () => {
    const w = await world()
    const detail = await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as unknown as {
      change: { state: string }; moveAsk: { text: string } | null; session: { startsAt: string } }
    expect(detail.change.state).toBe('pending')
    expect(detail.moveAsk!.text).toMatch(/10:30/)
    expect(detail.moveAsk!.text).toMatch(/from .* to /)
  })

  it('after accept, the shown change is settled — no second answer', async () => {
    const w = await world()
    await as(w.maya)('bookings.acceptInvite', { bookingId: w.bookingId })
    expect(await buttons(w.maya, w.direct, 'invite')).toEqual({ action: 'View booking', second: null })
    expect(await buttons(w.maya, w.direct, 'booking_moved')).toEqual({ action: 'View booking', second: null })
    const cards = (await as(w.maya)('todo.list', {})) as unknown as { cards: { kind: string }[] }
    expect(cards.cards.some((c) => c.kind === 'move_ok')).toBe(false)
    expect(await threadNeedsAction(db, w.maya.userId, w.direct)).toBe(false)
    const detail = await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as unknown as {
      change: { state: string }; moveAsk: { text: string } | null }
    expect(detail.change.state).toBe('accepted')
    expect(detail.moveAsk).toBeNull()
  })

  it('after declineInvite, move controls stay gone', async () => {
    const w = await world()
    await as(w.maya)('bookings.declineInvite', { bookingId: w.bookingId })
    expect(await buttons(w.maya, w.direct, 'booking_moved')).toEqual({ action: 'View booking', second: null })
    expect(await threadNeedsAction(db, w.maya.userId, w.direct)).toBe(false)
  })

  it('move alerts skip the invitee but reach confirmed bookers on the same session', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sid] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all', methods: ['cash'], priceCents: 9000 })
    const maya = await makeUser('Maya Chen')
    const dave = await makeUser('Dave Kim')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await as(coach)('bookings.invite', { sessionId: sid, playerId: (maya as unknown as { playerId: string }).playerId })
    await as(dave)('bookings.create', { sessionId: sid, method: 'cash' })
    await as(coach)('sessions.move', { sessionId: sid, startTime: '10:30' })
    const mayaAlerts = await db.query(`SELECT id FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])
    expect(mayaAlerts).toHaveLength(0)
    const daveAlerts = await db.query(`SELECT id FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [dave.userId])
    expect(daveAlerts).toHaveLength(1)
  })

  it('a later move after accept pends normally with one answer', async () => {
    const w = await world()
    await as(w.maya)('bookings.acceptInvite', { bookingId: w.bookingId })
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '11:30' })
    expect(await buttons(w.maya, w.direct, 'booking_moved')).toEqual({ action: 'OK', second: 'Can\u2019t make it' })
    const cards = (await as(w.maya)('todo.list', {})) as unknown as { cards: { kind: string }[] }
    expect(cards.cards.filter((c) => c.kind === 'move_ok')).toHaveLength(1)
    expect(await threadNeedsAction(db, w.maya.userId, w.direct)).toBe(true)
    const detail = await as(w.maya)('bookings.get', { bookingId: w.bookingId }) as unknown as {
      change: { state: string }; moveAsk: { text: string } | null }
    expect(detail.change.state).toBe('pending')
    expect(detail.moveAsk!.text).toMatch(/11:30/)
  })
})
