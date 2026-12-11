import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function coachWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

async function privateSession(coach: Awaited<ReturnType<typeof makeProvider>>, startTime = '18:00') {
  const r = await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['cash', 'venmo'], priceCents: 9000, startTime,
  })
  return (r.sessionIds as string[])[0]
}

const updateRows = (threadId: string) => db.query<{ kind: string; key: string }>(
  `SELECT DISTINCT update_kind AS kind, event_key AS key FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY key`, [threadId])

const threadOf = async (coachId: string, familyUserId: string) =>
  (await db.query<{ id: string }>(`SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coachId, familyUserId]))[0].id

const readAs = (viewer: Parameters<typeof as>[0], threadId: string) => as(viewer)('messages.read', { threadId }) as Promise<{ messages: { kind: string; update: { kind: string; title: string; action: { label: string; path: string } | null } | null }[] }>

describe('booking engine posts chat updates in-transaction', () => {
  it('first booking posts the system line, later bookings post typed booking_confirmed', async () => {
    const coach = await coachWorld()
    const maya = await makeUser('Maya Chen')
    const s1 = await privateSession(coach)
    const first = await as(maya)('bookings.create', { sessionId: s1, method: 'cash' }) as unknown as { booking: { id: string; status: string } }
    expect(first.booking.status).toBe('confirmed')
    const threadId = await threadOf(coach.providerId, maya.userId)
    expect(await updateRows(threadId)).toEqual([])
    const sys = await db.query<{ kind: string }>(`SELECT system_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'system'`, [threadId])
    expect(sys.map((r) => r.kind)).toEqual(['booked'])
    const s2 = await privateSession(coach, '19:30')
    const second = await as(maya)('bookings.create', { sessionId: s2, method: 'cash' }) as unknown as { booking: { id: string } }
    expect(await updateRows(threadId)).toMatchObject([{ kind: 'booking_confirmed', key: `booking_confirmed:${second.booking.id}:confirmed` }])
    for (const viewer of [coach, maya]) {
      const read = await readAs(viewer, threadId)
      const line = read.messages.find((m) => m.kind === 'system' && m.update?.kind === 'booking_confirmed')
      expect(line?.update).toMatchObject({ kind: 'booking_confirmed', action: { label: 'View booking', path: `/sessions/${s2}` } })
    }
    const events = await as(maya)('messages.threadEvents', { threadId }) as unknown as { todayCount: number }
    expect(events.todayCount).toBeGreaterThanOrEqual(1)
  })

  it('coach invite posts invite with the guardian as recipient, family cancel posts nothing', async () => {
    const coach = await coachWorld()
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', {
      displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: kid })
    const sessionId = await privateSession(coach)
    const done = await as(coach)('bookings.addPlayer', { sessionId, playerId: kid }) as unknown as { results: { status: string; bookingId: string }[] }
    expect(done.results[0].status).toBe('invited')
    const threadId = await threadOf(coach.providerId, dave.userId)
    expect(await updateRows(threadId)).toMatchObject([{ kind: 'invite', key: `invite:${done.results[0].bookingId}:invited` }])
    await as(dave)('bookings.cancel', { bookingId: done.results[0].bookingId })
    const kinds = (await updateRows(threadId)).map((r) => r.kind)
    expect(kinds).toContain('invite')
    expect(kinds).not.toContain('booking_cancelled')
  })

  it('coach cancel and move post their updates', async () => {
    const coach = await coachWorld()
    const maya = await makeUser('Maya Mover')
    const b1 = await as(maya)('bookings.create', { sessionId: await privateSession(coach), method: 'cash' }) as unknown as { booking: { id: string } }
    await as(coach)('bookings.cancel', { bookingId: b1.booking.id })
    const b2 = await as(maya)('bookings.create', { sessionId: await privateSession(coach), method: 'cash' }) as unknown as { booking: { id: string } }
    const [s2] = await db.query<{ sessionId: string }>(`SELECT session_id AS "sessionId" FROM bookings WHERE id = $1`, [b2.booking.id])
    await as(coach)('sessions.move', { sessionId: s2.sessionId, startTime: '19:30' })
    const threadId = await threadOf(coach.providerId, maya.userId)
    const kinds = (await updateRows(threadId)).map((r) => r.kind)
    expect(kinds).toContain('booking_cancelled')
    expect(kinds).toContain('booking_moved')
    const moved = (await updateRows(threadId)).find((r) => r.kind === 'booking_moved')!
    expect(moved.key).toMatch(new RegExp(`^booking_moved:${b2.booking.id}:to\\d+$`))
  })

  it('family markSent posts payment_sent', async () => {
    const coach = await coachWorld()
    const maya = await makeUser('Maya Payer')
    const made = await as(maya)('bookings.create', { sessionId: await privateSession(coach), method: 'venmo' }) as unknown as { booking: { id: string; status: string } }
    await as(maya)('bookings.markSent', { bookingId: made.booking.id, method: 'venmo' })
    const threadId = await threadOf(coach.providerId, maya.userId)
    expect(await updateRows(threadId)).toMatchObject([{ kind: 'payment_sent', key: `payment_sent:${made.booking.id}:sent` }])
  })
})
