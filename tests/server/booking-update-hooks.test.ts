import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '@/server/db'
import { CHAT_UPDATE_KINDS } from '@/lib/format'
import { threadEvents } from '@/server/modules/messaging/thread-events'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function privateWorld() {
  const coach = await makeProvider('Alex Rivera')
  const { sessionIds: [first] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['cash'], priceCents: 5000, startTime: '10:00' })
  const { sessionIds: [second] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['cash'], priceCents: 5000, startTime: '14:00' })
  const maya = await makeUser('Maya Chen')
  return { coach, maya, first, second }
}

async function book(coach: ProviderActor, maya: Actor, sessionId: string) {
  return (await as(maya)('bookings.create', { sessionId, method: 'cash' }) as unknown as { booking: { id: string } }).booking
}

async function startThread(maya: Actor, coach: ProviderActor) {
  return (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
}

const updateRows = (threadId: string) => db.query<{ kind: string | null; audience: string | null; key: string | null }>(
  `SELECT update_kind AS kind, audience, event_key AS key FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience`, [threadId])
const systemRows = (threadId: string) => db.query<{ kind: string | null }>(
  `SELECT system_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'system'`, [threadId])
const readUpdates = async (who: Actor | ProviderActor, threadId: string) =>
  ((await as(who)('messages.read', { threadId })) as unknown as { messages: { update: { kind: string; title: string; action: unknown } | null }[] }).messages

describe('booking engine posts typed chat updates', () => {
  it('books into an existing direct thread: typed update rows, visible to coach and family, no second system line', async () => {
    const { coach, maya, first, second } = await privateWorld()
    await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    await book(coach, maya, second)
    const rows = await updateRows(threadId)
    expect(rows.map((r) => [r.kind, r.audience])).toEqual([
      ['booking_confirmed', 'coach'], ['booking_confirmed', 'others'],
    ])
    expect((await systemRows(threadId)).map((r) => r.kind)).toEqual(['booked'])
    expect((await readUpdates(maya, threadId)).filter((m) => m.update)).toHaveLength(1)
    expect((await readUpdates(coach, threadId)).filter((m) => m.update)).toHaveLength(1)
    expect((await readUpdates(maya, threadId)).find((m) => m.update)?.update?.kind).toBe('booking_confirmed')
  })

  it('books with no direct thread yet: keeps the system booked line and posts no update rows', async () => {
    const { coach, maya, first } = await privateWorld()
    await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    expect(await updateRows(threadId)).toEqual([])
    expect((await systemRows(threadId)).map((r) => r.kind)).toEqual(['booked'])
  })

  it('coach addPlayer invite posts the invite update', async () => {
    const { coach, maya, first, second } = await privateWorld()
    await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    const [player] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId])
    const added = await as(coach)('bookings.addPlayer', { sessionId: second, playerId: player.id }) as unknown as { results: { status: string }[] }
    expect(added.results[0]?.status).toBe('invited')
    expect((await updateRows(threadId)).map((r) => r.kind)).toContain('invite')
  })

  it('coach move of a private session posts booking_moved', async () => {
    const { coach, maya, first } = await privateWorld()
    await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    const moved = await as(coach)('sessions.move', { sessionId: first, startTime: '19:30' }) as unknown as { moved: boolean }
    expect(moved.moved).toBe(true)
    const kinds = (await updateRows(threadId)).map((r) => r.kind)
    expect(kinds).toContain('booking_moved')
  })

  it('coach session cancel posts booking_cancelled; family cancel posts nothing', async () => {
    const { coach, maya, first, second } = await privateWorld()
    const mine = await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    await as(maya)('bookings.cancel', { bookingId: mine.id })
    expect((await updateRows(threadId)).map((r) => r.kind)).not.toContain('booking_cancelled')
    await book(coach, maya, second)
    await as(coach)('sessions.cancel', { sessionId: second })
    expect((await updateRows(threadId)).map((r) => r.kind)).toContain('booking_cancelled')
  })

  it('family markSent posts payment_sent to the coach audience only', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1`, [coach.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['venmo'], priceCents: 5000 })
    const ravi = await makeUser('Ravi Shah')
    const created = await as(ravi)('bookings.create', { sessionId, method: 'venmo' }) as unknown as { booking: { id: string } }
    const threadId = await startThread(ravi, coach)
    await as(ravi)('bookings.markSent', { bookingId: created.booking.id, method: 'venmo' })
    expect(await updateRows(threadId)).toContainEqual({ kind: 'payment_sent', audience: 'coach', key: `payment_sent:${created.booking.id}:sent` })
  })

  it('threadEvents recap carries the View booking action with the session path', async () => {
    const { coach, maya, first, second } = await privateWorld()
    await book(coach, maya, first)
    const threadId = await startThread(maya, coach)
    await book(coach, maya, second)
    const seen = await as(maya)('messages.threadEvents', { threadId }) as unknown as {
      todayCount: number; recap: { title: string; action: { label: string; path: string } | null }[] }
    expect(seen.todayCount).toBe(1)
    expect(seen.recap).toHaveLength(1)
    expect(seen.recap[0]?.action).toMatchObject({ label: 'View booking' })
    expect(seen.recap[0]?.action?.path).toMatch(/^\/sessions\//)
  })
})

describe('chat update kind coverage guard', () => {
  it('every CHAT_UPDATE_COPY kind has a production postUpdate caller', () => {
    const ALLOWED_PENDING: readonly string[] = ['camp_day_plan']
    const roots = ['src/server/modules', 'src/server/commands', 'src/server/jobs.ts']
    const sources: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.ts')) sources.push(readFileSync(full, 'utf8'))
      }
    }
    for (const root of roots) {
      const full = join(process.cwd(), root)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else sources.push(readFileSync(full, 'utf8'))
    }
    const missing = CHAT_UPDATE_KINDS.filter((kind) => !ALLOWED_PENDING.includes(kind) && !sources.some((src) => src.includes(`kind: '${kind}'`)))
    expect(missing).toEqual([])
  })
})
