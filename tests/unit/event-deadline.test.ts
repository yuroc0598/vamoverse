import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NewEventDefaults } from '@/api/types.gen'
import { EventForm, type EventFormInitial } from '@/components/events/event-form'
import { deadlineField, deadlineInstant } from '@/lib/event-deadline'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))

const LA = 'America/Los_Angeles'
const NINE_PM = '2026-12-16T05:00:00.000Z'

const defaults = {
  timezone: LA, timezoneText: 'Pacific', courts: [], defaultCourtId: null, methodChoices: [{ value: 'venmo', allowed: true, label: 'Venmo' }],
  limits: { maxOptions: 12, maxCapacity: 500 }, camp: null, audiences: [], levelSystems: [],
} as unknown as NewEventDefaults

const camp = (signupDeadline: string | null, timezone = LA): EventFormInitial => ({
  eventId: 'evt_1', timezone, kind: 'camp', title: 'Winter Junior Camp', description: null, audience: 'juniors', courtId: null, locationName: 'Fremont', locationNote: null,
  methods: ['venmo'], capacity: 20, ageMin: null, ageMax: null, level: null, signupDeadline, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, listed: true,
  days: ['2026-12-21', '2026-12-23'], startTime: '09:00', endTime: '12:00', bring: null, pricing: { mode: 'full', figureCents: 30000 }, status: 'published', options: [],
})

const shown = (initial: EventFormInitial) => {
  const html = renderToStaticMarkup(createElement(EventForm, { defaults, initial, today: '2026-11-30' }))
  return /<input[^>]*type="datetime-local"[^>]*>/.exec(html)?.[0].match(/value="([^"]*)"/)?.[1]
}

describe('sign-up deadline of a camp or tournament', () => {
  it('the edit form shows the time that was saved, in the time zone of the camp', () => {
    expect(shown(camp(NINE_PM))).toBe('2026-12-15T21:00')
    expect(shown(camp(NINE_PM, 'America/New_York'))).toBe('2026-12-16T00:00')
    expect(shown(camp(null))).toBe('')
  })

  it('saving again never moves it', () => {
    let saved: string | null = NINE_PM
    for (let i = 0; i < 4; i++) saved = deadlineInstant(deadlineField(saved, LA), saved, LA)
    expect(saved).toBe(NINE_PM)
  })

  it('what the coach types is in the time zone of the camp, wherever the browser is', () => {
    const before = process.env.TZ
    try {
      for (const zone of ['UTC', LA, 'Asia/Tokyo']) {
        process.env.TZ = zone
        expect(deadlineInstant('2026-12-15T21:00', null, LA)).toBe(NINE_PM)
        expect(deadlineInstant('2026-07-15T21:00', null, LA)).toBe('2026-07-16T04:00:00.000Z')
        expect(deadlineField(NINE_PM, LA)).toBe('2026-12-15T21:00')
      }
    } finally {
      process.env.TZ = before
    }
  })

  it('holds on the days the clocks change', () => {
    for (const [field, instant] of [
      ['2027-03-13T21:00', '2027-03-14T05:00:00.000Z'], ['2027-03-14T21:00', '2027-03-15T04:00:00.000Z'],
      ['2026-10-31T21:00', '2026-11-01T04:00:00.000Z'], ['2026-11-01T21:00', '2026-11-02T05:00:00.000Z'],
    ]) {
      expect(deadlineInstant(field, null, LA)).toBe(instant)
      expect(deadlineField(instant, LA)).toBe(field)
    }
  })

  it('keeps seconds and the second hour of the night the clocks go back when nothing was changed', () => {
    for (const saved of ['2026-12-16T07:59:59.000Z', '2026-11-01T09:30:00.000Z', '2026-11-01T08:30:00.000Z']) expect(deadlineInstant(deadlineField(saved, LA), saved, LA)).toBe(saved)
    expect(deadlineInstant('', NINE_PM, LA)).toBeNull()
    expect(deadlineInstant('2026-12-16T21:00', NINE_PM, LA)).toBe('2026-12-17T05:00:00.000Z')
  })

  it('the form fills the field and sends it through the same zone', () => {
    const form = readFileSync('src/components/events/event-form.tsx', 'utf8')
    expect(form).toContain('deadline: deadlineField(initial?.signupDeadline, zone)')
    expect(form).toContain('signupDeadline: deadlineInstant(f.deadline, initial?.signupDeadline, zone)')
    expect(form).toContain('const zone = initial?.timezone ?? defaults.timezone')
  })
})
