import { describe, expect, it } from 'vitest'
import { movedWording } from '@/server/modules/messaging/group-events'

const NOW = new Date('2026-12-01T20:00:00Z')
const tz = 'America/Los_Angeles'
const at = (iso: string) => new Date(iso)

describe('generated Group move wording', () => {
  it('drops a repeated meridiem and whole-hour minutes on the same day, using the weekday inside a week', () => {
    expect(movedWording(at('2026-12-02T23:30:00Z'), at('2026-12-03T00:30:00Z'), tz, NOW)).toEqual({ day: 'Wed', from: '3:30', to: '4:30 PM' })
    expect(movedWording(at('2026-12-02T23:00:00Z'), at('2026-12-03T01:00:00Z'), tz, NOW)).toEqual({ day: 'Wed', from: '3', to: '5 PM' })
    expect(movedWording(at('2026-12-02T19:00:00Z'), at('2026-12-02T23:30:00Z'), tz, NOW)).toEqual({ day: 'Wed', from: '11 AM', to: '3:30 PM' })
  })

  it('names the original day, both clock times and the new date for a move to another day, and the date when more than a week away', () => {
    expect(movedWording(at('2026-12-02T23:30:00Z'), at('2026-12-04T01:00:00Z'), tz, NOW)).toEqual({ day: 'Wed', from: '3:30 PM', to: 'Thu, Dec 3 at 5 PM' })
    expect(movedWording(at('2026-12-18T23:30:00Z'), at('2026-12-19T00:30:00Z'), tz, NOW)).toEqual({ day: 'Fri, Dec 18', from: '3:30', to: '4:30 PM' })
  })
})
