import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import { db, tx } from '@/server/db'
import { blockUser } from '@/server/modules/clients/blocks'
import { lessonSaveNote } from '@/server/modules/progress/lessons'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

beforeEach(resetDb)

describe.skipIf(!real)('P3 block race: a person block and a coach write are serialized, never interleaved', () => {
  it('a block taken while the coach’s write is between its block check and its commit waits for the write, and the write then succeeds', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const code = await inviteCode(coach)
    await as(maya)('clients.join', { code, playerId: maya.playerId })
    const session = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null })).sessionIds[0]
    await as(maya)('bookings.create', { sessionId: session })
    await startSession(session, 3)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE status = 'confirmed'`)
    const original = Client.prototype.query as unknown as (...args: unknown[]) => unknown
    let reached!: () => void
    let release!: () => void
    const seen = new Promise<void>((resolve) => { reached = resolve })
    const gate = new Promise<void>((resolve) => { release = resolve })
    let armed = true
    Client.prototype.query = async function (this: Client, ...args: unknown[]) {
      const out = await (original.apply(this, args) as Promise<unknown>)
      const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? ''
      if (armed && /SELECT 1 WHERE EXISTS \(SELECT 1 FROM user_blocks/.test(text)) { armed = false; reached(); await gate }
      return out
    } as never
    try {
      const write = lessonSaveNote(db, coach, session, maya.playerId, 'written before the block').then(() => 'written', (e: { status?: number; code?: string }) => `${e.status}:${e.code}`)
      await seen
      const block = tx((t) => blockUser(t, maya.userId, coach.userId)).then(() => 'blocked', () => 'error')
      const early = await Promise.race([block, sleep(1200).then(() => 'waiting')])
      expect(early).toBe('waiting')
      release()
      const outcome = await write
      expect(await block).toBe('blocked')
      expect(outcome).toBe('written')
      expect((await db.query<{ note: string }>(`SELECT note FROM lesson_notes`))[0].note).toBe('written before the block')
      expect(await as(coach)('lessons.past', { sessionId: session, playerId: maya.playerId }).then(() => 'ok', (e: { status?: number; code?: string }) => `${e.status}:${e.code}`)).toBe('404:not_found')
    } finally {
      Client.prototype.query = original as never
      release()
    }
  })
})
