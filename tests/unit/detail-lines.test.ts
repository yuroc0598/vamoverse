import { describe, expect, it } from 'vitest'
import { factGroups, NBSP, wrapLine } from '@/lib/detail-lines'

describe('Lessons detail lines are bounded fact groups', () => {
  it('splits at the separators, keeps normal spaces inside a fact, and binds each trailing dot to the fact before it', () => {
    const line = 'Group lesson · weekly · up to 8 players · Sat 6:30–8 PM · $40 per player'
    const groups = factGroups(line)
    expect(groups).toEqual([`Group lesson${NBSP}·`, `weekly${NBSP}·`, `up to 8 players${NBSP}·`, `Sat 6:30–8 PM${NBSP}·`, '$40 per player'])
    expect(groups.join(' ').replace(new RegExp(NBSP, 'g'), ' ')).toBe(line)
    expect(groups.every((g) => !g.startsWith('·'))).toBe(true)
    expect(groups.slice(0, -1).every((g) => g.endsWith(`${NBSP}·`))).toBe(true)
    expect(groups.some((g) => g.slice(0, -2).includes(NBSP))).toBe(false)
  })

  it('leaves a single fact alone, drops nothing for a short line, and marks lines as wrapping', () => {
    expect(factGroups('60 min · $90')).toEqual([`60 min${NBSP}·`, '$90'])
    expect(factGroups('Free to cancel')).toEqual(['Free to cancel'])
    expect(factGroups('')).toEqual([])
    expect(wrapLine('x')).toEqual({ wrap: 'x' })
  })
})
