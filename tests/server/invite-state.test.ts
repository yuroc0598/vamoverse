import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (2): invite cards carry state; buttons only while waiting; cancel
// clears both calendars.

beforeEach(resetDb)

// The factory starts series inDays(2) from the real today, so the list
// window must end on the generated session's own day, never a hard date.
const sessionDay = async (sessionId: string) =>
  (await db.query<{ day: string }>(`SELECT to_char(starts_at, 'YYYY-MM-DD') AS day FROM sessions WHERE id = $1`, [sessionId]))[0].day

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const mk = (title: string) => makeSeries(coach, { title, kind: 'group', capacity: 4, audience: 'all' })
  const a = (((await mk('Group A')).sessionIds) as string[])[0]
  const b = (((await mk('Group B')).sessionIds) as string[])[0]
  const c = (((await mk('Group C')).sessionIds) as string[])[0]
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const thread = await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
  const updates = async () =>
    ((await as(maya)('messages.read', { threadId: thread.threadId })) as unknown as {
      messages: { update: { kind: string; inviteState: string | null; action: unknown; secondAction: unknown } | null }[]
    }).messages.map((m) => m.update).filter((u) => u?.kind === 'invite')
  return { coach, maya, a, b, c, updates }
}

describe('inviteState on invite updates', () => {
  it('waiting with Decline while pending; accepted with no Decline after Accept', async () => {
    const w = await world()
    const done = await as(w.coach)('bookings.invite', { sessionId: w.a, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    let [u] = await w.updates()
    expect(u!.inviteState).toBe('waiting')
    expect(u!.secondAction).toMatchObject({ label: 'Decline' })
    await as(w.maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    ;[u] = (await w.updates()).slice(-1)
    expect(u!.inviteState).toBe('accepted')
    expect(u!.secondAction).toBeNull()
  })

  it('declined after Decline; cancelled after coach cancel with no buttons', async () => {
    const w = await world()
    const d1 = await as(w.coach)('bookings.invite', { sessionId: w.b, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    await as(w.maya)('bookings.declineInvite', { bookingId: d1.bookingId })
    const d2 = await as(w.coach)('bookings.invite', { sessionId: w.c, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    const cancelled = await as(w.coach)('bookings.cancel', { bookingId: d2.bookingId }) as unknown as { message: string }
    expect(cancelled.message).toBe('Invite cancelled.')
    const lines = (await w.updates())
    const states = lines.map((u) => [u!.inviteState, u!.secondAction] as const)
    expect(states).toContainEqual(['declined', null])
    expect(states).toContainEqual(['cancelled', null])
    // The withdraw posts the invite-cancel line (not the generic cancel line).
    const bodies = ((await as(w.maya)('messages.read', { threadId: (await as(w.maya)('messages.start', { providerId: w.coach.providerId }) as unknown as { threadId: string }).threadId })) as unknown as { messages: { body: string; update: { kind: string } | null }[] }).messages.filter((m) => m.update?.kind === 'invite').map((m) => m.body)
    expect(bodies.some((b) => b.includes('cancelled the invite'))).toBe(true)
    expect(bodies.some((b) => b.includes('cancelled ') && b.includes(' on '))).toBe(false)
  })

  it('expired after the hold lapses; distinct from cancelled', async () => {
    const w = await world()
    const e = await as(w.coach)('bookings.invite', { sessionId: w.a, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    await db.query(`UPDATE bookings SET status = 'expired' WHERE id = $1`, [e.bookingId])
    const c = await as(w.coach)('bookings.invite', { sessionId: w.b, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    await as(w.coach)('bookings.cancel', { bookingId: c.bookingId })
    const states = (await w.updates()).map((u) => u!.inviteState)
    expect(states).toContain('expired')
    expect(states).toContain('cancelled')
  })

  it('cancelled invite leaves the invitee calendar', async () => {
    const w = await world()
    const done = await as(w.coach)('bookings.invite', { sessionId: w.c, playerId: w.maya.playerId }) as unknown as { bookingId: string }
    const to = await sessionDay(w.c)
    const has = async () =>
      ((await as(w.maya)('calendar.list', { from: '2026-11-25', to })) as unknown as { items: { id: string }[] }).items
    expect((await has()).some((i) => i.id === `booking:${done.bookingId}`)).toBe(true)
    await as(w.coach)('bookings.cancel', { bookingId: done.bookingId })
    expect((await has()).filter((i) => i.id === `booking:${done.bookingId}`)).toEqual([])
  })
})
