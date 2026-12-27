import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const row = readFileSync('src/app/(app)/events/[id]/days/[dayId]/day-player-row.tsx', 'utf8')

describe('day player menu', () => {
  it('offers remind, mark paid and remove', () => {
    expect(row).toContain('PAYMENT_REMINDER_COPY.sendReminder')
    expect(row).toContain('PAY_COPY.markPaidButton')
    expect(row).toContain('TakeoffFlow')
    expect(row).toContain("aria-label={`${playerFirst}'s menu`")
  })
})
