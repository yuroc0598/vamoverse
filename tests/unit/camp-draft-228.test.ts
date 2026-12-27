import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { campPreviewSentence } from '@/lib/camp-form-price'

const form = readFileSync('src/components/events/event-form.tsx', 'utf8')

describe('228 camp draft (web)', () => {
  it('previews the mock sentence with real days', () => {
    expect(campPreviewSentence({
      days: ['2026-12-28', '2026-12-29', '2026-12-30'], startTime: '09:00', endTime: '12:00',
      free: false, mode: 'per_day', figureCents: 8500, fullRefundDaysBefore: 7, lateRefundPct: 50,
    })).toBe('3 days · Mon, Dec 28 – Wed, Dec 30 · 9 AM–12 PM · $255 for all 3 days ($85 a day). Free to cancel until 7 days before the first day. After that, the late fee is half the price: $127.50. The rest comes back.')
  })

  it('ends the preview after the time without a price', () => {
    expect(campPreviewSentence({
      days: ['2026-12-28', '2026-12-29', '2026-12-30'], startTime: '09:00', endTime: '12:00',
      free: false, mode: 'per_day', figureCents: null, fullRefundDaysBefore: 7, lateRefundPct: 50,
    })).toBe('3 days · Mon, Dec 28 – Wed, Dec 30 · 9 AM–12 PM.')
  })

  it('draft flow drops html required from days, times and spots', () => {
    expect(form).toContain('label="First day" type="date" required={!draftFlow}')
    expect(form).toContain('label="Starts" type="time" required={!draftFlow}')
    expect(form).toContain('label="Spots" inputMode="numeric" required={!draftFlow}')
  })

  it('reopens a draft with its saved weekdays', () => {
    expect(form).toContain('[...new Set(initial.days.map(weekdayOf))].sort((a, b) => a - b)')
  })

  it('names each missing field in the mock words', () => {
    for (const line of ['Add a camp name and place.', 'Add a camp name.', 'Pick the first and last day.', 'Set the start and end time.', 'Pick a place.', 'Set the number of spots.', 'Set the price.', 'Add a camp name to save a draft.']) {
      expect(form).toContain(line)
    }
  })

  it('draft edit shows Publish above Save as draft', () => {
    expect(form).toContain("'Publish'}</Button>")
    expect(form).toContain('Save as draft')
  })

  it('forwards publish-missing keys to the edit form', () => {
    const actions = readFileSync('src/app/(app)/events/event-actions.tsx', 'utf8')
    expect(actions).toContain('&keys=')
    const edit = readFileSync('src/app/(app)/events/[id]/edit/page.tsx', 'utf8')
    expect(edit).toContain('missingKeys={keys ? keys.split')
  })

  it('camps start with 9 AM to noon, even day-less drafts', () => {
    expect(form).toContain("startTime: isMatch ? initial?.startTime ?? '09:00' : initial?.startTime || '09:00'")
    expect(form).toContain("endTime: isMatch ? initial?.endTime ?? '12:00' : initial?.endTime || '12:00'")
  })

  it('days with an emptied time are not sent', () => {
    expect(form).toContain("f.startDate !== '' && f.endDate !== '' && (f.startTime === '' || f.endTime === '')")
  })

  it('preview without a time shows days only', () => {
    expect(campPreviewSentence({
      days: ['2026-12-28', '2026-12-29', '2026-12-30'], startTime: '', endTime: '12:00',
      free: false, mode: 'per_day', figureCents: null, fullRefundDaysBefore: 7, lateRefundPct: 50,
    })).toBe('3 days · Mon, Dec 28 – Wed, Dec 30.')
  })
})
