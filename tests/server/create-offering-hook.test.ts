import { beforeEach, describe, expect, it } from 'vitest'
import { db, inTransaction } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { createOffering, offeringInput } from '@/server/modules/schedule/offerings'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coach() {
  const c = await makeProvider('Alex Rivera')
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  return c
}

const spec = () => offeringInput.parse({
  kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: daysFromToday(3), startTime: '10:00', durationMinutes: 60,
})
const offeringCount = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings`))[0].n

describe('createOffering beforeInsert hook', () => {
  it('runs inside the offering transaction before anything is inserted, then the booking hook runs in the same transaction', async () => {
    const c = await coach()
    const seen: string[] = []
    const made = await createOffering(db, c.providerId, spec(), async (t, offering) => {
      seen.push(`after:${inTransaction(t)}:${offering.id}`)
      return null
    }, async (t) => {
      seen.push(`before:${inTransaction(t)}:${(await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM offerings`))[0].n}`)
    })
    expect(seen).toEqual(['before:true:0', `after:true:${made.offering.id}`])
    expect(await offeringCount()).toBe(1)
  })

  it('a refusal in the hook rolls everything back: no offering, no sessions', async () => {
    const c = await coach()
    await expect(createOffering(db, c.providerId, spec(), undefined, async () => { throw new Error('slot taken') })).rejects.toThrow('slot taken')
    expect(await offeringCount()).toBe(0)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions`))[0].n).toBe(0)
  })

  it('an error after the booking hook (same transaction) also rolls the offering back, and omitting the hook changes nothing', async () => {
    const c = await coach()
    await expect(createOffering(db, c.providerId, spec(), async () => { throw new Error('place failed') }, async () => undefined)).rejects.toThrow('place failed')
    expect(await offeringCount()).toBe(0)
    const plain = await createOffering(db, c.providerId, spec())
    expect(plain.sessionsCreated).toBe(1)
    expect(await offeringCount()).toBe(1)
  })
})
