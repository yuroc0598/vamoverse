import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) ? [full] : []
  })
}

const OPTION_ONLY: Record<string, { tokens: string[]; why: string }> = {
  'src/server/modules/events/coverage.ts': { tokens: ['day_ids', 'day_ids'], why: 'the shared registration day expression itself' },
  'src/server/modules/events/events.ts': {
    tokens: ['day_ids', 'day_ids', 'o.day_ids', 'o.day_ids'],
    why: 'option definitions only: keepCapacities reads an option’s own days, saveOptions writes event_options.day_ids',
  },
  'src/server/modules/events/views.ts': { tokens: ['o.day_ids'], why: 'listOptions returns an option’s own days; its seatsLeft is computed from the per-day seatsTaken that follows the registration expression' },
  'src/server/modules/events/registrations.ts': {
    tokens: ['day_ids', 'o.day_ids', 'r.day_ids', 'r.day_ids'],
    why: 'admitSize is the option-level waitlist cap (a chosen-day registration is never waitlisted); the two r.day_ids are refuseSelectedDayCancellation reading the registration column; the bare day_ids is cancelSignupDay persisting the remaining days after a per-day cancel (CTO 206)',
  },
}

describe('every remaining day_ids read in the source is a named option-only exception or the shared registration expression', () => {
  it('pins the exact tokens per file, so a new option-day read anywhere fails until it is classified', () => {
    const found: Record<string, string[]> = {}
    for (const file of walk('src')) {
      const tokens = [...readFileSync(file, 'utf8').matchAll(/(?<![A-Za-z0-9_])(?:[a-z][a-z0-9]*\.)?day_ids\b/g)].map((m) => m[0]).sort()
      if (tokens.length) found[file] = tokens
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(OPTION_ONLY).map(([file, v]) => [file, [...v.tokens].sort()])))
    for (const v of Object.values(OPTION_ONLY)) expect(v.why.length).toBeGreaterThan(20)
  })

  it('no read-side module outside events/ reads an option’s days directly: Calendar, availability, To pay, Money, claims, students, progress and cancel-day all use the shared expression', () => {
    const outside = walk('src/server').filter((file) => !file.startsWith('src/server/modules/events/'))
    const offenders = outside.filter((file) => /\bo2?\.day_ids\b|\beo\.day_ids\b/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
    const users = outside.filter((file) => readFileSync(file, 'utf8').includes('regDaysSql('))
    expect(users.sort()).toEqual([
      'src/server/modules/availability/derive.ts', 'src/server/modules/bookings/everyone-came.ts', 'src/server/modules/calendar/coach.ts', 'src/server/modules/calendar/feed.ts', 'src/server/modules/calendar/list.ts', 'src/server/modules/calendar/todo-list.ts',
      'src/server/modules/clients/clients.ts', 'src/server/modules/messaging/group-events.ts', 'src/server/modules/messaging/messages.ts', 'src/server/modules/payments/claims-list.ts', 'src/server/modules/payments/ledger.ts', 'src/server/modules/payments/order-status.ts',
      'src/server/modules/payments/to-pay.ts', 'src/server/modules/progress/progress.ts', 'src/server/modules/schedule/day-cancel.ts',
    ])
  })
})
