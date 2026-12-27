import { describe, expect, it } from 'vitest'
import { prepaidLines } from '@/lib/prepaid-view'
import type { PackagePurchase } from '@/api/types.gen'

const buy = (over: Partial<PackagePurchase>): PackagePurchase => ({
  creditsTotal: 10, creditsUsed: 4, durationMinutes: 60, expiresAt: new Date('2026-06-01T00:00:00Z'),
  id: 'pur_1', kinds: ['private'], name: '10 private lessons', ownerUserId: 'u_1', packageId: 'p_1',
  providerId: 'pr_1', providerName: 'Alex Rivera', status: 'active', ...over,
})

describe('prepaid lessons left (48)', () => {
  it('lists usable packs with lessons left and use-by, soonest first', () => {
    const rows = prepaidLines([
      buy({ id: 'later', name: 'Later pack', expiresAt: new Date('2026-12-01T00:00:00Z') }),
      buy({ id: 'sooner', name: 'Sooner pack', expiresAt: new Date('2026-03-01T00:00:00Z'), creditsUsed: 9 }),
    ])
    expect(rows.map((r) => r.id)).toEqual(['sooner', 'later'])
    expect(rows[0]).toMatchObject({ left: 1, total: 10, providerName: 'Alex Rivera' })
  })

  it('leaves out used-up, pending and refunded packs', () => {
    expect(prepaidLines([
      buy({ id: 'empty', creditsUsed: 10 }),
      buy({ id: 'waiting', status: 'pending' }),
      buy({ id: 'back', status: 'refunded' }),
      buy({ id: 'gone', status: 'canceled' }),
    ])).toEqual([])
  })
})
