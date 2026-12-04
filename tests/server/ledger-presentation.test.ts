import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const ledger = (who: Actor) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const lesson = async () => (await makeSeries(coach, {
    title: 'Open doubles', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null,
  })).sessionIds[0]
  const avatar = (userId: string, file: string) => db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [userId, `/uploads/${file}.png`])
  return { coach, lesson, avatar }
}

describe('ledger rows carry the activity name and the counterparty photo', () => {
  it('the activity is the offering title alone, not the title with the player appended', async () => {
    const { coach, lesson } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    const [row] = (await ledger(coach)).pending
    expect(row).toMatchObject({ side: 'receive', person: 'Maya', what: 'Open doubles' })
    expect(row.what).not.toContain('·')
    const [mine] = (await ledger(maya)).pending
    expect(mine).toMatchObject({ side: 'pay', person: 'Alex', what: 'Open doubles' })
  })

  it('the payer sees the provider’s public photo, and nothing when the provider has none', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    expect((await ledger(maya)).pending[0].photoUrl).toBeNull()
    await avatar(coach.userId, 'alex')
    expect((await ledger(maya)).pending[0].photoUrl).toBe('/uploads/alex.png')
  })

  it('the provider sees the payer’s own photo only for an active adult client', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    expect((await ledger(coach)).pending[0].photoUrl).toBe('/uploads/maya.png')
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1`, [coach.providerId])
    expect((await ledger(coach)).pending[0].photoUrl).toBeNull()
  })

  it('a parent paying for a junior shows no photo at all: neither the child’s nor an unrelated one', async () => {
    const { coach, lesson, avatar } = await world()
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const sessionId = await lesson()
    await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await avatar(dave.userId, 'dave')
    await db.query(`UPDATE players SET avatar_url = '/api/photos/noah' WHERE id = $1`, [noah])
    const [row] = (await ledger(coach)).pending
    expect(row).toMatchObject({ side: 'receive', person: 'Dave' })
    expect(row.photoUrl).toBeNull()
  })

  it('completed rows keep the same activity name and photos after the coach confirms', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    await avatar(coach.userId, 'alex')
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    const received = (await ledger(coach)).completed.flatMap((m) => m.rows)[0]
    expect(received).toMatchObject({ side: 'receive', person: 'Maya', what: 'Open doubles', photoUrl: '/uploads/maya.png' })
    const paid = (await ledger(maya)).completed.flatMap((m) => m.rows)[0]
    expect(paid).toMatchObject({ side: 'pay', person: 'Alex', what: 'Open doubles', photoUrl: '/uploads/alex.png' })
  })
})
