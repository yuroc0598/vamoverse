import { describe, expect, it } from 'vitest'
import { signupOptionLabel } from '@/lib/signup-lines'

describe('signup option price words', () => {
  it('says per player for an adult, per child for a child', () => {
    const open = { label: 'Open doubles', currentPriceCents: 3000, full: false }
    expect(signupOptionLabel(open, false, 'division', { guardianUserId: null })).toBe('Open doubles · $30 per player')
    expect(signupOptionLabel(open, false, 'division', { guardianUserId: 'u1' })).toBe('Open doubles · $30 per child')
  })

  it('keeps groups, free and waitlist as today', () => {
    const group = { label: 'Red ball', currentPriceCents: 3000, full: false }
    expect(signupOptionLabel(group, false, 'group', { guardianUserId: 'u1' })).toBe('Red ball · $30')
    expect(signupOptionLabel(group, true, 'group', { guardianUserId: 'u1' })).toBe('Red ball')
    const full = { label: 'Open doubles', currentPriceCents: 3000, full: true }
    expect(signupOptionLabel(full, false, 'division', { guardianUserId: null })).toBe('Open doubles · $30 per player · waitlist')
  })
})
