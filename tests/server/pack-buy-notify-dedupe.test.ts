import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const pack = (await as(coach)('packages.save', { name: '10 group sessions', credits: 10, priceCents: 50000, kinds: ['group'] })) as { id: string }
  const player = await makeUser('Maya Chen')
  return { coach, player, packId: pack.id }
}

describe('pack buy: coach notice + duplicate-tap guard', () => {
  it('a venmo buy tells the coach once', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'venmo', requestId: 'pack-req-notice-1' })) as { purchase: { id: string } }
    const notes = await db.query<{ kind: string; title: string }>(
      `SELECT kind, title FROM notifications WHERE user_id = $1 AND kind = 'package.sold' ORDER BY created_at`, [coach.userId])
    expect(notes).toEqual([{ kind: 'package.sold', title: 'Pack sold: 10 group sessions' }])
    expect(bought.purchase.id).toBeTruthy()
  })

  it('a second tap with the same request id makes no second purchase', async () => {    const { coach, player, packId } = await world()
    const first = (await as(player)('packages.buy', { packageId: packId, method: 'venmo', requestId: 'pack-req-dup-1234' })) as { purchase: { id: string } }
    const second = (await as(player)('packages.buy', { packageId: packId, method: 'venmo', requestId: 'pack-req-dup-1234' })) as { purchase: { id: string }; message: string }
    expect(second.purchase.id).toBe(first.purchase.id)
    expect(second.message).toMatch(/already recorded/i)
    const count = await db.query<{ n: number }>(
      `SELECT count(*) AS n FROM package_purchases WHERE owner_user_id = $1 AND request_id = 'pack-req-dup-1234'`, [player.userId])
    expect(Number(count[0].n)).toBe(1)
    const notes = await db.query<{ n: number }>(
      `SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'package.sold'`, [coach.userId])
    expect(Number(notes[0].n)).toBe(1)
  })

  it('packages.mine lists the pending pack and clears after Got-it', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'venmo', requestId: 'pack-req-mine-1' })) as { purchase: { id: string } }
    const mine = (await as(player)('packages.mine', {})) as unknown as { id: string; name: string; status: string; payMethod: string; providerName: string; priceCents: number }[]
    expect(mine).toMatchObject([{ id: bought.purchase.id, name: '10 group sessions', status: 'pending', payMethod: 'venmo', providerName: 'Alex Rivera', priceCents: 50000 }])
    await as(coach)('packages.markPaid', { purchaseId: bought.purchase.id })
    expect(await as(player)('packages.mine', {})).toEqual([])
  })
})
