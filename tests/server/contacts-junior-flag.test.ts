import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Student = { label: string; target: { playerId?: string }; junior: boolean }

describe('messages.contacts junior flag (79-7 share safety)', () => {
  it('a junior-only family is flagged junior, a mixed family is not', async () => {
    const coach = await makeProvider('Alex Rivera')
    await makeSeries(coach)
    const dave = await makeUser('Dave Kim')
    const kid = await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: kid.id })
    const sam = await makeUser('Sam Lee')
    await as(sam)('clients.join', { code: await inviteCode(coach) })
    const contacts = (await as(coach)('messages.contacts', {})) as unknown as { students: Student[] }
    const juniors = contacts.students.filter((s) => s.junior)
    const adults = contacts.students.filter((s) => !s.junior)
    expect(juniors.length).toBe(1)
    expect(adults.length).toBe(1)
    // The flagged entry really points at a junior player.
    const [p] = await db.query<{ junior: boolean }>(
      `SELECT guardian_user_id IS NOT NULL AS junior FROM players WHERE id = $1`, [juniors[0].target.playerId!])
    expect(p.junior).toBe(true)
    // Sharing the flagged entry is refused server-side.
    const { threadId } = (await as(coach)('messages.start', { playerId: juniors[0].target.playerId! })) as unknown as { threadId: string }
    await expect(as(coach)('messages.send', { threadId, contact: { playerId: juniors[0].target.playerId! } }))
      .rejects.toMatchObject({ details: { reason: 'contact_junior' } })
  })
})
