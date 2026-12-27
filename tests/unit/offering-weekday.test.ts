import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { weekdayOf } from '@/lib/time'

const form = readFileSync('src/components/offering-form.tsx', 'utf8')

describe('weekly class weekday follows the start', () => {
  it('reads Thu and Sat off the dates', () => {
    expect(weekdayOf('2026-12-10')).toBe(4)
    expect(weekdayOf('2026-12-12')).toBe(6)
  })

  it('Starting moves the weekday until the coach picks one', () => {
    expect(form).toContain('!offering && !weekdaysTouched')
    expect(form).toContain("set('repeatWeekdays', [weekdayOf(v)])")
    expect(form).toContain('setWeekdaysTouched(true)')
  })
})
