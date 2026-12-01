import { describe, expect, it } from 'vitest'
import { firstRound, nextPowerOfTwo, roundLabel, roundRobin, scoreLabel, seedOrder, standings } from '@/server/modules/events/bracket'

describe('draw maths (R1.3)', () => {
  it('places seeds so the top two only meet in the final, for every size from 2 to 128', () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6])
    for (let n = 2; n <= 128; n++) {
      const size = nextPowerOfTwo(n)
      expect(size).toBeGreaterThanOrEqual(n)
      expect(size / 2).toBeLessThan(n)
      const seeds = Array.from({ length: n }, (_, i) => i + 1)
      const pairs = firstRound(seeds)
      expect(pairs).toHaveLength(size / 2)
      const flat = pairs.flat()
      expect(flat.filter((x) => x !== null).sort((a, b) => a! - b!)).toEqual(seeds)
      const byes = pairs.filter(([a, b]) => a === null || b === null)
      expect(byes).toHaveLength(size - n)
      for (const [a, b] of byes) expect((a ?? b)!).toBeLessThanOrEqual(size - n)
      expect(pairs.some(([a, b]) => a === null && b === null)).toBe(false)
      const half = flat.slice(0, size / 2)
      expect(half.includes(1) !== half.includes(2)).toBe(true)
    }
  })

  it('makes round-robin rounds where everyone plays everyone once, odd and even', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8]) {
      const rounds = roundRobin(Array.from({ length: n }, (_, i) => i))
      expect(rounds).toHaveLength(n % 2 ? n : n - 1)
      const seen = new Set<string>()
      for (const round of rounds) {
        const inRound = round.flat()
        expect(new Set(inRound).size).toBe(inRound.length)
        for (const [a, b] of round) seen.add([a, b].sort().join('-'))
      }
      expect(seen.size).toBe((n * (n - 1)) / 2)
    }
  })

  it('labels rounds and scores', () => {
    expect([1, 2, 3, 4].map((r) => roundLabel('single_elimination', r, 4))).toEqual(['Round of 16', 'Quarterfinal', 'Semifinal', 'Final'])
    expect(roundLabel('round_robin', 2, 5)).toBe('Round 2')
    expect(scoreLabel('completed', 'a', [{ a: 6, b: 4 }, { a: 3, b: 6 }], { a: 10, b: 8 })).toBe('6-4 3-6 [10-8]')
    expect(scoreLabel('completed', 'b', [{ a: 6, b: 7, tiebreak: 5 }, { a: 3, b: 6 }], null)).toBe('7-6(5) 6-3')
    expect(scoreLabel('retired', 'a', [{ a: 6, b: 2 }, { a: 3, b: 1 }], null)).toBe('6-2 3-1 ret.')
    expect(scoreLabel('walkover', 'b', null, null)).toBe('W/O')
    expect(scoreLabel('default', 'a', null, null)).toBe('Def.')
    expect(scoreLabel('bye', 'a', null, null)).toBe('Bye')
    expect(scoreLabel(null, null, null, null)).toBeNull()
  })

  it('orders standings by wins, then head-to-head for two, then set % and game %', () => {
    const w = (a: string, b: string, sets: [number, number][]) => ({ a, b, winner: 'a' as const, sets: sets.map(([x, y]) => ({ a: x, b: y })), matchTiebreak: null })
    const three = standings(['A', 'B', 'C'], [w('A', 'B', [[6, 0], [6, 0]]), w('B', 'C', [[6, 4], [4, 6], [6, 4]]), w('C', 'A', [[7, 5], [7, 5]])])
    expect(three.map((s) => s.key)).toEqual(['C', 'A', 'B'])
    const four = standings(['A', 'B', 'C', 'D'], [
      w('B', 'A', [[7, 6], [4, 6], [7, 6]]), w('A', 'C', [[6, 0], [6, 0]]), w('A', 'D', [[6, 0], [6, 0]]),
      w('B', 'C', [[6, 4], [3, 6], [7, 5]]), w('D', 'B', [[6, 0], [6, 0]]), w('C', 'D', [[6, 0], [6, 0]]),
    ])
    expect(four.slice(0, 2).map((s) => s.key)).toEqual(['B', 'A'])
    expect(four[0]).toMatchObject({ played: 3, wins: 2, losses: 1, rank: 1 })
  })
})
