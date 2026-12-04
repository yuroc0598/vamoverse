import { describe, expect, it } from 'vitest'
import { loadHowIGetPaid } from '@/app/(app)/money/how-i-get-paid/load'

type Call = { name: string; at: 'start' | 'end' }

function fakeRun(log: Call[], card: { before: string; after: string }) {
  let refreshed = false
  const run = async (name: string) => {
    log.push({ name, at: 'start' })
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, name === 'payouts.refresh' ? 15 : 0))
    log.push({ name, at: 'end' })
    if (name === 'provider.settings') return { chargesEnabled: false, payoutsEnabled: false, stripeAccountId: null, payHow: { takesCash: true } }
    if (name === 'payouts.refresh') { refreshed = true; return { chargesEnabled: true, payoutsEnabled: true } }
    if (name === 'payHow.get') return { methods: [{ method: 'card', on: true, summary: refreshed ? card.after : card.before, hasQr: false }] }
    throw new Error(`unexpected ${name}`)
  }
  return run as unknown as Parameters<typeof loadHowIGetPaid>[0]
}

describe('loadHowIGetPaid', () => {
  it('on the return path refreshes first and reads payHow.get only after the refresh has finished, once each', async () => {
    const log: Call[] = []
    const { settings, paid } = await loadHowIGetPaid(fakeRun(log, { before: 'Payouts not connected', after: 'Payouts connected' }), true)
    expect(log.map((c) => `${c.name}:${c.at}`)).toEqual(['provider.settings:start', 'provider.settings:end', 'payouts.refresh:start', 'payouts.refresh:end', 'payHow.get:start', 'payHow.get:end'])
    expect(settings).toMatchObject({ chargesEnabled: true, payoutsEnabled: true })
    expect(paid.methods[0].summary).toBe('Payouts connected')
  })

  it('on the plain path never refreshes, reads each once and stays read-only', async () => {
    const log: Call[] = []
    const { settings, paid } = await loadHowIGetPaid(fakeRun(log, { before: 'Payouts not connected', after: 'Payouts connected' }), false)
    const names = log.filter((c) => c.at === 'start').map((c) => c.name).sort()
    expect(names).toEqual(['payHow.get', 'provider.settings'])
    expect(log.some((c) => c.name === 'payouts.refresh')).toBe(false)
    expect(settings).toMatchObject({ chargesEnabled: false })
    expect(paid.methods[0].summary).toBe('Payouts not connected')
  })
})
