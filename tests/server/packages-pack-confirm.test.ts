import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { creditBalance } from '@/server/modules/packages/packages'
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

const pending = async (who: Parameters<typeof as>[0]) =>
  ((await as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })) as { pending: { ref: string; kind: string; side: string; label: string; actions: { key: string; command: string; input: Record<string, string> }[] }[] }).pending
const statusOf = async (id: string) =>
  (await db.query<{ status: string }>(`SELECT status FROM package_purchases WHERE id = $1`, [id]))[0].status
const notices = (userId: string) =>
  db.query<{ kind: string; title: string }>(`SELECT kind, title FROM notifications WHERE user_id = $1 ORDER BY created_at`, [userId])

describe('packs paid outside the app stay locked until the coach confirms', () => {
  it('locked: venmo buy stays pending with no usable credits, and both Money rows show', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'venmo' })) as { purchase: { id: string }; checkoutUrl: null }
    expect(bought.checkoutUrl).toBeNull()
    expect(await statusOf(bought.purchase.id)).toBe('pending')
    expect(await creditBalance(db, player.userId, coach.providerId, { kind: 'group', durationMinutes: null })).toBe(0)

    const mine = await pending(player)
    expect(mine.map((r) => r.ref)).toEqual([bought.purchase.id])
    expect(mine[0]).toMatchObject({ kind: 'purchase', side: 'pay', label: 'Waiting for Alex to confirm payment · 10 lessons locked', actions: [] })

    const theirs = await pending(coach)
    expect(theirs.map((r) => r.ref)).toEqual([bought.purchase.id])
    expect(theirs[0]).toMatchObject({ kind: 'purchase', side: 'receive' })
    expect(theirs[0].actions).toEqual([
      { key: 'gotIt', command: 'packages.markPaid', input: { purchaseId: bought.purchase.id }, confirm: expect.stringContaining('10 group sessions') },
      { key: 'notReceived', command: 'packages.markNotReceived', input: { purchaseId: bought.purchase.id }, confirm: expect.any(String) },
    ])
  })

  it('got-it: credits unlock, the player is told, and the rows clear', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'cash' })) as { purchase: { id: string } }
    const done = (await as(coach)('packages.markPaid', { purchaseId: bought.purchase.id })) as { purchase: { status: string } }
    expect(done.purchase.status).toBe('active')
    expect(await statusOf(bought.purchase.id)).toBe('active')
    expect(await creditBalance(db, player.userId, coach.providerId, { kind: 'group', durationMinutes: null })).toBe(10)
    expect(await notices(player.userId)).toEqual([{ kind: 'payment.received', title: 'Pack confirmed: 10 group sessions' }])
    expect(await pending(player)).toEqual([])
    expect(await pending(coach)).toEqual([])
  })

  it('not-received: the purchase cancels, the player is told, and nobody else can settle it', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'zelle' })) as { purchase: { id: string } }
    const done = (await as(coach)('packages.markNotReceived', { purchaseId: bought.purchase.id })) as { purchase: { status: string } }
    expect(done.purchase.status).toBe('canceled')
    expect(await statusOf(bought.purchase.id)).toBe('canceled')
    expect(await creditBalance(db, player.userId, coach.providerId, { kind: 'group', durationMinutes: null })).toBe(0)
    expect(await notices(player.userId)).toEqual([{ kind: 'payment.canceled', title: 'Pack purchase canceled: 10 group sessions' }])
    expect(await pending(player)).toEqual([])
    expect(await pending(coach)).toEqual([])
    await expect(as(coach)('packages.markPaid', { purchaseId: bought.purchase.id })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(player)('packages.markPaid', { purchaseId: bought.purchase.id })).rejects.toMatchObject({ status: 403 })
  })

  it('card path unchanged: checkout still issued, purchase pending, no coach row', async () => {
    const { coach, player, packId } = await world()
    const bought = (await as(player)('packages.buy', { packageId: packId, method: 'card' })) as { purchase: { id: string }; checkoutUrl: string }
    expect(typeof bought.checkoutUrl).toBe('string')
    expect(await statusOf(bought.purchase.id)).toBe('pending')
    expect(await pending(coach)).toEqual([])
    expect(await pending(player)).toEqual([])
  })
})
