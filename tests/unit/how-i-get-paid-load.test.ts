import { describe, expect, it, vi } from 'vitest'
import { ask } from '@/web/ask'
import { getCoachSettings, getPayMethods, refreshPayouts } from '@/api/sdk.gen'
import { loadHowIGetPaid } from '@/app/(app)/money/how-i-get-paid/load'

vi.mock('@/web/ask', () => ({ ask: vi.fn() }))

const askMock = vi.mocked(ask as (...args: never[]) => Promise<unknown>)

const calls: unknown[] = []
function fakeAsk(card: { before: string; after: string }) {
  let refreshed = false
  askMock.mockImplementation(async (operation: unknown) => {
    calls.push(operation)
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, operation === refreshPayouts ? 15 : 0))
    if (operation === getCoachSettings) return { chargesEnabled: false, payoutsEnabled: false, stripeAccountId: null, payHow: { takesCash: true } }
    if (operation === refreshPayouts) { refreshed = true; return { chargesEnabled: true, payoutsEnabled: true } }
    if (operation === getPayMethods) return { methods: [{ method: 'card', on: true, summary: refreshed ? card.after : card.before, hasQr: false }] }
    throw new Error('unexpected operation')
  })
}

describe('loadHowIGetPaid', () => {
  it('on the return path refreshes first and reads payHow.get only after the refresh has finished, once each', async () => {
    calls.length = 0
    fakeAsk({ before: 'Payouts not connected', after: 'Payouts connected' })
    const { settings, paid } = await loadHowIGetPaid(true)
    expect(calls).toEqual([getCoachSettings, refreshPayouts, getPayMethods])
    expect(settings).toMatchObject({ chargesEnabled: true, payoutsEnabled: true })
    expect(paid.methods[0].summary).toBe('Payouts connected')
  })

  it('on the plain path never refreshes, reads each once and stays read-only', async () => {
    calls.length = 0
    fakeAsk({ before: 'Payouts not connected', after: 'Payouts connected' })
    const { settings, paid } = await loadHowIGetPaid(false)
    expect([...calls].sort()).toEqual([getCoachSettings, getPayMethods].sort())
    expect(calls).not.toContain(refreshPayouts)
    expect(settings).toMatchObject({ chargesEnabled: false })
    expect(paid.methods[0].summary).toBe('Payouts not connected')
  })
})
