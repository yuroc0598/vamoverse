import { describe, expect, it } from 'vitest'
import { isJuniorPlayer } from '@/lib/kid-hit'

const dave = [
  { id: 'ply_dave', guardianUserId: null },
  { id: 'ply_noah', guardianUserId: 'usr_dave' },
  { id: 'ply_leo', guardianUserId: 'usr_dave' },
]
const maya = [{ id: 'ply_maya', guardianUserId: null }]

describe('kid hit', () => {
  it('is false for Maya’s own booking', () => {
    expect(isJuniorPlayer(maya, 'ply_maya')).toBe(false)
  })
  it('is true for Dave’s children', () => {
    expect(isJuniorPlayer(dave, 'ply_noah')).toBe(true)
    expect(isJuniorPlayer(dave, 'ply_leo')).toBe(true)
    expect(isJuniorPlayer(dave, 'ply_dave')).toBe(false)
    expect(isJuniorPlayer(null, 'ply_noah')).toBe(false)
  })
})
