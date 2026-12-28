import { describe, expect, it } from 'vitest'
import { sessionRow } from '@/lib/sessions-hub'

const session = { id: 'ses_1', startsAt: new Date('2026-12-10T18:00:00Z'), endsAt: new Date('2026-12-10T19:00:00Z'), timezone: 'America/Los_Angeles' }
const now = new Date('2026-12-17T00:00:00Z').getTime()

describe('Build 82 D#12: cancelled status surfaces on Sessions rows', () => {

  it('keeps offer rows uncancelled by default (additive opts)', async () => {
    const row = sessionRow('offer', 'offer:ses_1', 'Clinic', 'group', { ...session, seatsTaken: 1 }, null, null, now)
    expect(row).toMatchObject({ cancelled: false })
  })
})
