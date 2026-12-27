import { describe, expect, it } from 'vitest'
import { FULL_OPTION_WAITLIST, WAITLIST_NOTHING_CHARGED, waitlistedTitle } from '@/lib/waitlist-line'

describe('camp waitlist words (232)', () => {
  it('says the option is full with no charge before any question', () => {
    expect(FULL_OPTION_WAITLIST).toBe('This option is full. You’re joining the waitlist. Nothing is charged.')
  })

  it('names the child, the camp and the option after joining, with the charge line below', () => {
    expect(waitlistedTitle({ name: 'Noah Kim', eventTitle: 'Winter Junior Camp', optionLabel: 'Mon–Wed' })).toBe(
      'Noah is on the waitlist for Winter Junior Camp, Mon–Wed.',
    )
    expect(WAITLIST_NOTHING_CHARGED).toBe('Nothing was charged.')
  })
})
