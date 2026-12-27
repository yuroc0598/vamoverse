import { describe, expect, it } from 'vitest'
import { certificationLabel } from '@/lib/format'

describe('certification label', () => {
  it('shows the name alone when no level or year was entered', () => {
    expect(certificationLabel({ name: 'USPTA', level: null, yearEarned: null, expiresOn: null })).toBe('USPTA')
  })
  it('adds level and year only when present', () => {
    expect(certificationLabel({ name: 'USPTA', level: 'Elite', yearEarned: 2019, expiresOn: null })).toBe('USPTA · Elite · 2019')
    expect(certificationLabel({ name: 'USPTA', level: 'Elite', yearEarned: null, expiresOn: null })).toBe('USPTA · Elite')
  })
})
