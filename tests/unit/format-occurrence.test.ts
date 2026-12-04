import { describe, expect, it } from 'vitest'
import { formatOccurrence, formatSessionRange, zonedToUtc } from '@/lib/time'

const LA = 'America/Los_Angeles'
const at = (date: string, time: string, zone = LA) => zonedToUtc(date, time, zone)
const occ = (date: string, from: string, to: string, zone = LA) => formatOccurrence(at(date, from, zone), at(date, to, zone), zone)

describe('formatOccurrence: one compact line for a single-day opening', () => {
  it('shares the meridiem and drops :00', () => {
    expect(occ('2026-12-05', '07:00', '08:00')).toBe('Sat, Dec 5 · 7–8 AM')
    expect(occ('2026-12-05', '17:00', '18:00')).toBe('Sat, Dec 5 · 5–6 PM')
    expect(occ('2026-12-05', '09:00', '10:30')).toBe('Sat, Dec 5 · 9–10:30 AM')
    expect(occ('2026-12-05', '07:30', '08:30')).toBe('Sat, Dec 5 · 7:30–8:30 AM')
    expect(occ('2026-12-05', '12:00', '13:00')).toBe('Sat, Dec 5 · 12–1 PM')
  })

  it('keeps both meridiems when the two ends differ', () => {
    expect(occ('2026-12-05', '11:00', '12:00')).toBe('Sat, Dec 5 · 11 AM–12 PM')
    expect(occ('2026-12-05', '11:30', '12:30')).toBe('Sat, Dec 5 · 11:30 AM–12:30 PM')
    expect(occ('2026-12-05', '00:00', '01:00')).toBe('Sat, Dec 5 · 12–1 AM')
    expect(occ('2026-12-05', '11:00', '13:00')).toBe('Sat, Dec 5 · 11 AM–1 PM')
  })

  it('uses the slot’s own timezone, never the machine’s', () => {
    expect(occ('2026-12-05', '07:00', '08:00', 'America/New_York')).toBe('Sat, Dec 5 · 7–8 AM')
    expect(occ('2026-07-04', '18:00', '19:00', 'Pacific/Honolulu')).toBe('Sat, Jul 4 · 6–7 PM')
    const start = new Date('2026-12-05T15:00:00Z')
    expect(formatOccurrence(start, new Date('2026-12-05T16:00:00Z'), LA)).toBe('Sat, Dec 5 · 7–8 AM')
    expect(formatOccurrence(start, new Date('2026-12-05T16:00:00Z'), 'America/New_York')).toBe('Sat, Dec 5 · 10–11 AM')
    expect(formatOccurrence('2026-12-05T15:00:00Z', '2026-12-05T16:00:00Z', LA)).toBe('Sat, Dec 5 · 7–8 AM')
  })

  it('names the weekday and date of the START in the slot zone, even when UTC is already the next day', () => {
    expect(formatOccurrence(new Date('2026-12-06T03:00:00Z'), new Date('2026-12-06T04:00:00Z'), LA)).toBe('Sat, Dec 5 · 7–8 PM')
  })
})

describe('formatOccurrence: dates and zones stay true when the compact form would lie', () => {
  it('a slot that ends on another local day shows both dates', () => {
    expect(formatOccurrence(at('2026-12-05', '23:00'), at('2026-12-06', '00:30'), LA)).toBe('Sat, Dec 5 · 11 PM – Sun, Dec 6 · 12:30 AM')
    expect(formatOccurrence(at('2026-12-05', '09:00'), at('2026-12-07', '12:00'), LA)).toBe('Sat, Dec 5 · 9 AM – Mon, Dec 7 · 12 PM')
  })

  it('spring-forward shows the real wall times of the real instants', () => {
    expect(formatOccurrence(new Date('2027-03-14T09:30:00Z'), new Date('2027-03-14T10:30:00Z'), LA)).toBe('Sun, Mar 14 · 1:30–3:30 AM')
  })

  it('a repeated fall-back hour says which one, with the offset on each end', () => {
    const start = new Date('2026-11-01T08:30:00Z')
    const end = new Date('2026-11-01T09:30:00Z')
    expect(formatOccurrence(start, end, LA)).toBe('Sun, Nov 1 · 1:30 AM GMT−7 – 1:30 AM GMT−8')
    expect(formatOccurrence(new Date('2026-11-01T10:30:00Z'), new Date('2026-11-01T11:30:00Z'), LA)).toBe('Sun, Nov 1 · 2:30–3:30 AM')
  })

  it('no end, an unreadable instant or an end that is not after the start never invents a range', () => {
    expect(formatOccurrence(at('2026-12-05', '07:00'), null, LA)).toBeNull()
    expect(formatOccurrence(at('2026-12-05', '07:00'), undefined, LA)).toBeNull()
    expect(formatOccurrence('not a date', '2026-12-05T16:00:00Z', LA)).toBeNull()
    expect(formatOccurrence(at('2026-12-05', '07:00'), at('2026-12-05', '07:00'), LA)).toBe('Sat, Dec 5 · 7 AM')
    expect(formatOccurrence(at('2026-12-05', '08:00'), at('2026-12-05', '07:00'), LA)).toBe('Sat, Dec 5 · 8 AM')
  })

  it('the existing session range text used by other surfaces is untouched', () => {
    expect(formatSessionRange(at('2026-12-05', '07:00'), at('2026-12-05', '08:00'), LA)).toBe('Sat, Dec 5 · 7:00 AM – 8:00 AM')
  })
})
