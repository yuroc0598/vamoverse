import { describe, expect, it } from 'vitest'
import { playHubRow, sessionRow } from '@/lib/sessions-hub'

const session = { id: 'ses_1', startsAt: new Date('2026-12-10T18:00:00Z'), endsAt: new Date('2026-12-10T19:00:00Z'), timezone: 'America/Los_Angeles' }
const now = new Date('2026-12-17T00:00:00Z').getTime()

describe('Build 82 D#12: cancelled status surfaces on Sessions rows', () => {
  it('marks cancelled and late-cancelled play rows, never active ones', async () => {
    const mine = (status: string) => ({ id: 'bkg_1', sessionId: 'ses_1', status, session: { providerName: 'Alex Rivera', kind: 'private' as const, ...session } })
    const cancelled = playHubRow(mine('cancelled'), now)
    expect(cancelled).toMatchObject({ cancelled: true, side: 'play', bookingId: 'bkg_1' })
    expect(cancelled.kindLabel).toMatch(/Cancelled/)
    const late = playHubRow(mine('late_cancelled'), now)
    expect(late.cancelled).toBe(true)
    const active = playHubRow(mine('confirmed'), now)
    expect(active).toMatchObject({ cancelled: false, kindLabel: 'Private lesson' })
  })

  it('keeps offer rows uncancelled by default (additive opts)', async () => {
    const row = sessionRow('offer', 'offer:ses_1', 'Clinic', 'group', { ...session, seatsTaken: 1 }, null, null, now)
    expect(row).toMatchObject({ cancelled: false })
  })
})
