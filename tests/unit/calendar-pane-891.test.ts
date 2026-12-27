import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('src/app/(app)/calendar/page.tsx', 'utf8')
const tap = readFileSync('src/components/calendar-day/entry-tap.tsx', 'utf8')

describe('the entry pane opens beside the calendar from 891px (pane-891)', () => {
  it('the pane splits beside the calendar only from 891px on', () => {
    expect(page).toContain('min-[891px]:flex min-[891px]:items-start')
    expect(page).toContain('hidden min-w-0 min-[891px]:block min-[891px]:flex-[45]')
    expect(page).not.toContain('md:flex-[45]')
  })
  it('below 891px a tap follows the booking to its own page', () => {
    expect(tap).toContain("matchMedia('(min-width: 891px)')")
    expect(tap).not.toContain('768px')
  })
})
