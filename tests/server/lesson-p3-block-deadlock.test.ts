import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import { db, tx } from '@/server/db'
import { block } from '@/server/modules/clients/blocks'
import { lessonSaveNote } from '@/server/modules/progress/lessons'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const outcomeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: { status?: number; code?: string; message?: string }) => `${e.status ?? ''}:${e.code ?? e.message}`)

beforeEach(resetDb)

describe.skipIf(!real)('P3 block deadlock canary: a coach write and a concurrent business block take their locks in the same order', () => {
  it('a coach write on a session where the family has a participant booking and a sibling’s waitlisted booking finishes without a deadlock while a business block runs, and the refused write leaves no rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2013-05-05', guardianConsent: true, level: { tier: 'green_ball' } })
    const kids = await db.query<{ id: string; name: string }>(`SELECT id, display_name AS name FROM players WHERE guardian_user_id = $1`, [dave.userId])
    const leo = kids.find((k) => k.name === 'Leo Kim')!.id
    const noah = kids.find((k) => k.name === 'Noah Kim')!.id
    const code = await inviteCode(coach)
    await as(dave)('clients.join', { code, playerId: leo })
    await as(dave)('clients.join', { code, playerId: noah })
    const session = (await makeSeries(coach, { kind: 'group', title: 'Juniors', capacity: 1, audience: 'all', repeatWeekdays: null })).sessionIds[0]
    await as(dave)('bookings.create', { sessionId: session, playerIds: [leo] })
    await as(dave)('bookings.create', { sessionId: session, playerIds: [noah] })
    const before = await db.query<{ player_id: string; status: string }>(`SELECT player_id, status FROM bookings WHERE session_id = $1 ORDER BY player_id`, [session])
    expect(before.find((b) => b.player_id === leo)?.status).toBe('confirmed')
    expect(before.find((b) => b.player_id === noah)?.status).toBe('waitlisted')
    const original = Client.prototype.query as unknown as (...args: unknown[]) => unknown
    let reached!: () => void
    let release!: () => void
    const seen = new Promise<void>((resolve) => { reached = resolve })
    const gate = new Promise<void>((resolve) => { release = resolve })
    let armed = true
    Client.prototype.query = async function (this: Client, ...args: unknown[]) {
      const out = await (original.apply(this, args) as Promise<unknown>)
      const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? ''
      if (armed && /FOR SHARE OF s/.test(text)) { armed = false; reached(); await gate }
      return out
    } as never
    try {
      const write = outcomeOf(lessonSaveNote(db, coach, session, leo, 'a note on a lesson that has not happened'))
      await seen
      const blocked = outcomeOf(tx((t) => block(t, coach.providerId, dave.userId)))
      await sleep(1200)
      release()
      const [writeOutcome, blockOutcome] = await Promise.all([write, blocked])
      expect(`${writeOutcome} ${blockOutcome}`).not.toMatch(/deadlock|40P01/i)
      expect(writeOutcome).toBe('409:conflict')
      expect(blockOutcome).toBe('ok')
      expect(await db.query(`SELECT 1 FROM lesson_notes`)).toHaveLength(0)
      expect(await db.query(`SELECT 1 FROM session_focus`)).toHaveLength(0)
      const after = await db.query<{ player_id: string; status: string }>(`SELECT player_id, status FROM bookings WHERE session_id = $1 ORDER BY player_id`, [session])
      expect(after.find((b) => b.player_id === leo)?.status).toBe('confirmed')
      expect(after.find((b) => b.player_id === noah)?.status).toBe('cancelled')
      expect(await db.query(`SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [coach.providerId, dave.userId])).toHaveLength(1)
    } finally {
      Client.prototype.query = original as never
      release()
    }
  }, 60_000)
})
