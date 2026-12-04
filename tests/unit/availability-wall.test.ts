import { describe, expect, it } from 'vitest'
import { ambiguousOffset, dayBounds, wallToInstant } from '@/server/modules/availability/wall'

const NY = 'America/New_York'
const BERLIN = 'Europe/Berlin'
const SYDNEY = 'Australia/Sydney'
const at = (date: string, time: string, zone: string) => wallToInstant(date, time, zone).toISOString()

describe('wall time to instant', () => {
  it('clamps a nonexistent spring-forward time to the transition instant in both hemispheres', () => {
    expect(at('2026-03-08', '01:59', NY)).toBe('2026-03-08T06:59:00.000Z')
    expect(at('2026-03-08', '02:00', NY)).toBe('2026-03-08T07:00:00.000Z')
    expect(at('2026-03-08', '02:30', NY)).toBe('2026-03-08T07:00:00.000Z')
    expect(at('2026-03-08', '03:00', NY)).toBe('2026-03-08T07:00:00.000Z')
    expect(at('2026-03-29', '02:30', BERLIN)).toBe('2026-03-29T01:00:00.000Z')
    expect(at('2026-10-04', '02:30', SYDNEY)).toBe('2026-10-03T16:00:00.000Z')
  })

  it('picks the first occurrence of a repeated time whichever side of UTC the zone is on', () => {
    expect(at('2026-11-01', '01:00', NY)).toBe('2026-11-01T05:00:00.000Z')
    expect(at('2026-11-01', '01:30', NY)).toBe('2026-11-01T05:30:00.000Z')
    expect(at('2026-11-01', '02:00', NY)).toBe('2026-11-01T07:00:00.000Z')
    expect(at('2026-10-25', '02:30', BERLIN)).toBe('2026-10-25T00:30:00.000Z')
    expect(at('2026-10-25', '03:00', BERLIN)).toBe('2026-10-25T02:00:00.000Z')
    expect(at('2026-04-05', '02:30', SYDNEY)).toBe('2026-04-04T15:30:00.000Z')
  })

  it('matches ordinary days', () => {
    expect(at('2026-06-01', '09:00', NY)).toBe('2026-06-01T13:00:00.000Z')
    expect(at('2026-01-15', '09:00', NY)).toBe('2026-01-15T14:00:00.000Z')
  })

  it('measures wall spans in real minutes across both transitions', () => {
    const minutes = (date: string, a: string, b: string) => (wallToInstant(date, b, NY).getTime() - wallToInstant(date, a, NY).getTime()) / 60_000
    expect(minutes('2026-03-08', '01:00', '04:00')).toBe(120)
    expect(minutes('2026-11-01', '00:00', '03:00')).toBe(240)
    expect(minutes('2026-11-01', '01:00', '02:00')).toBe(120)
    expect(minutes('2026-06-01', '01:00', '04:00')).toBe(180)
    expect(minutes('2026-03-08', '09:00', '17:00')).toBe(480)
  })

  it('gives 23 and 25 hour days', () => {
    const hours = (date: string) => { const b = dayBounds(date, NY); return (b.endsAt.getTime() - b.startsAt.getTime()) / 3_600_000 }
    expect(hours('2026-03-08')).toBe(23)
    expect(hours('2026-11-01')).toBe(25)
    expect(hours('2026-06-01')).toBe(24)
  })

  it('labels an offset only on a time that happens twice', () => {
    expect(ambiguousOffset(Date.parse('2026-11-01T05:30:00Z'), NY)).toBe('-04:00')
    expect(ambiguousOffset(Date.parse('2026-11-01T06:30:00Z'), NY)).toBe('-05:00')
    expect(ambiguousOffset(Date.parse('2026-11-01T07:30:00Z'), NY)).toBeNull()
    expect(ambiguousOffset(Date.parse('2026-11-01T04:30:00Z'), NY)).toBeNull()
    expect(ambiguousOffset(Date.parse('2026-03-08T06:30:00Z'), NY)).toBeNull()
    expect(ambiguousOffset(Date.parse('2026-06-01T13:00:00Z'), NY)).toBeNull()
    expect(ambiguousOffset(Date.parse('2026-10-25T00:30:00Z'), BERLIN)).toBe('+02:00')
    expect(ambiguousOffset(Date.parse('2026-10-25T01:30:00Z'), BERLIN)).toBe('+01:00')
  })
})
