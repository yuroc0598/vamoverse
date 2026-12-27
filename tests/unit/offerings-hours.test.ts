import { describe, expect, it } from 'vitest'
import { blocksToCells, cellsToBlocks, cellKey, hoursWords, presetCells } from '@/lib/offerings-hours'

describe('offerings hours', () => {
  it('reads whole-hour blocks into cells and keeps the rest', () => {
    const { cells, outside } = blocksToCells([
      { weekday: 1, startTime: '15:00', endTime: '17:00', courtId: null },
      { weekday: 2, startTime: '09:30', endTime: '10:30', courtId: null },
      { weekday: 3, startTime: '05:00', endTime: '06:00', courtId: null },
    ])
    expect(cells).toEqual(new Set([cellKey(1, 15), cellKey(1, 16)]))
    expect(outside.map((h) => h.weekday)).toEqual([2, 3])
  })

  it('merges cells back into contiguous blocks with the picked court', () => {
    const blocks = cellsToBlocks(new Set([cellKey(1, 15), cellKey(1, 16), cellKey(1, 18), cellKey(6, 8)]), 'crt_1')
    expect(blocks).toEqual([
      { weekday: 1, startTime: '15:00', endTime: '17:00', courtId: 'crt_1' },
      { weekday: 1, startTime: '18:00', endTime: '19:00', courtId: 'crt_1' },
      { weekday: 6, startTime: '08:00', endTime: '09:00', courtId: 'crt_1' },
    ])
  })

  it('says the hours in words', () => {
    expect(hoursWords(presetCells([1, 2, 3, 4, 5], 15, 20))).toBe('Mon–Fri 3–8 PM')
    expect(hoursWords(presetCells([6], 8, 12))).toBe('Sat 8 AM–12 PM')
    expect(hoursWords(new Set([cellKey(0, 9), cellKey(1, 15), cellKey(1, 16)]))).toBe('Mon 3–5 PM, Sun 9–10 AM')
    expect(hoursWords(new Set())).toBe('')
  })
})
