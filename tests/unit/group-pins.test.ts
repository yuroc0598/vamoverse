import { describe, expect, it } from 'vitest'
import { clampPinIndex, nextPinIndex, pinCounter, pinIdByMessage, pinnable, type PinItem } from '@/lib/group-pins'

const pin = (id: string, messageId: string | null): PinItem => ({ id, kind: 'message', label: 'Pinned message', text: id, sentAt: new Date('2026-12-04T07:00:00.000Z'), author: { label: 'Alex', photoUrl: null, coach: true, shownAs: 'real' }, jump: messageId ? { messageId } : null })

describe('group pin helpers', () => {
  it('maps a message to its pin and ignores pins without a source message', () => {
    const map = pinIdByMessage([pin('p1', 'm1'), pin('p2', null), pin('p3', 'm3'), pin('p4', 'm1')])
    expect([...map]).toEqual([['m1', 'p1'], ['m3', 'p3']])
  })

  it('cycles through the pins and wraps after the last', () => {
    expect([0, 1, 2].map((i) => nextPinIndex(i, 3))).toEqual([1, 2, 0])
    expect(nextPinIndex(0, 1)).toBe(0)
    expect(nextPinIndex(5, 0)).toBe(0)
  })

  it('keeps the shown index inside the list when pins are removed', () => {
    expect([clampPinIndex(4, 2), clampPinIndex(-1, 2), clampPinIndex(1, 2), clampPinIndex(3, 0)]).toEqual([1, 0, 1, 0])
  })

  it('formats the counter from the template', () => {
    expect(pinCounter('Pin {i} of {n} ›', 0, 3)).toBe('Pin 1 of 3 ›')
    expect(pinCounter('Pin {i} of {n} ›', 2, 3)).toBe('Pin 3 of 3 ›')
  })

  it('offers Pin only to a coach on a group text message', () => {
    expect(pinnable(true, 'text', true)).toBe(true)
    expect(pinnable(false, 'text', true)).toBe(false)
    expect(pinnable(true, 'system', true)).toBe(false)
    expect(pinnable(true, 'text', false)).toBe(false)
    expect(pinnable(true, 'card', true)).toBe(false)
  })
})
