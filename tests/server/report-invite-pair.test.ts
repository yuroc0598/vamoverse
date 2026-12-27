import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

// CTO rule 3 (16f-7): coach-side invites refuse REPORT pairs with the neutral
// blocked_pair, while plain blocks keep requireCanReach's existing copy.
async function reportedWorld() {
  const alex = await makeProvider('Alex Rivera', { coaching: true })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(alex) })
  const { threadId } = await as(maya)('messages.start', { providerId: alex.providerId })
  await as(alex)('messages.send', { threadId, body: 'hey Maya' })
  const msgs = await db.query<{ id: string; sender: string }>(
    `SELECT id, sender_user_id AS sender FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [threadId])
  const alexMsg = msgs.find((m) => m.sender === alex.userId)!
  const rep = await as(maya)('messages.report', { threadId, reason: 'spam', evidenceMessageIds: [alexMsg.id] })
  expect(rep).toMatchObject({ reported: true, blocked: true })
  return { alex, maya, threadId }
}

async function sessionFor(alex: ProviderActor) {
  const created = await as(alex)('offerings.create', {
    kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
    startDate: daysFromToday(12), startTime: '19:00', durationMinutes: 60,
  } as never)
  return created.sessionId as string
}

describe('report-pair invite gate (rule 3)', () => {
  it('bookings.invite refuses a reported pair with blocked_pair', async () => {
    const { alex, maya } = await reportedWorld()
    const player = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId]))[0]
    await expect(as(alex)('bookings.invite', { sessionId: await sessionFor(alex), playerId: player.id }))
      .rejects.toMatchObject({ details: expect.objectContaining({ reason: 'blocked_pair' }) })
  })

  it('bookings.invite refuses a plain block with the same neutral blocked_pair (sweep supersedes the old named copy)', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(alex) })
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, alex.userId])
    const player = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId]))[0]
    await expect(as(alex)('bookings.invite', { sessionId: await sessionFor(alex), playerId: player.id }))
      .rejects.toMatchObject({ code: 'forbidden', message: 'This isn’t available right now.', details: expect.objectContaining({ reason: 'blocked_pair' }) })
  })

  it('unblock restores bookings.invite (report stays, gate passes)', async () => {
    const { alex, maya, threadId } = await reportedWorld()
    await as(maya)('messages.unblock', { threadId })
    const player = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId]))[0]
    const done = await as(alex)('bookings.invite', { sessionId: await sessionFor(alex), playerId: player.id })
    expect(done).toMatchObject({ status: 'invited' })
    const reps = await db.query(`SELECT id FROM message_reports WHERE reporter_user_id = $1`, [maya.userId])
    expect(reps.length).toBe(1)
  })
})
