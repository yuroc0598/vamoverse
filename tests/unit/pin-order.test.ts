import { describe, expect, test } from 'vitest'
import { pinMoveTarget } from '@/lib/pin-order'

describe('pinned-chat move targets (build 83 reorder)', () => {
  const ids = ['a', 'b', 'c']
  test('move up swaps with the row above', () => {
    expect(pinMoveTarget(ids, 'b', 'up')).toEqual({ before: 'a' })
    expect(pinMoveTarget(ids, 'c', 'up')).toEqual({ before: 'b' })
    expect(pinMoveTarget(ids, 'a', 'up')).toBeNull()
  })
  test('move down drops below the row beneath', () => {
    expect(pinMoveTarget(ids, 'a', 'down')).toEqual({ before: 'c' })
    expect(pinMoveTarget(ids, 'b', 'down')).toEqual({ before: null })
    expect(pinMoveTarget(ids, 'c', 'down')).toBeNull()
  })
  test('unknown rows never move', () => {
    expect(pinMoveTarget(ids, 'z', 'up')).toBeNull()
    expect(pinMoveTarget(ids, 'z', 'down')).toBeNull()
  })
})
