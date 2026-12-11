import { describe, expect, it } from 'vitest'
import { openClaimLabel } from '@/lib/order-status-label'

const base = { side: 'pay', state: 'sent', held: false, label: 'You paid $120 · waiting for Alex' } as const

describe('openClaimLabel', () => {
  it('returns the authorized payer-side sent label verbatim', () => {
    expect(openClaimLabel(base)).toBe('You paid $120 · waiting for Alex')
    expect(openClaimLabel({ ...base, label: 'You paid $270 · waiting for Alex' })).toBe('You paid $270 · waiting for Alex')
  })

  it('leaves every other state to the existing headline', () => {
    expect(openClaimLabel({ ...base, state: 'due', label: 'To pay' })).toBeNull()
    expect(openClaimLabel({ ...base, state: 'failed', label: 'To pay' })).toBeNull()
    expect(openClaimLabel({ ...base, held: true })).toBeNull()
  })

  it('never replaces coach copy', () => {
    expect(openClaimLabel({ ...base, side: 'receive', label: 'Sent by Venmo · waiting for you' })).toBeNull()
  })

  it('falls back to the existing headline when there is no status or no label', () => {
    expect(openClaimLabel(null)).toBeNull()
    expect(openClaimLabel(undefined)).toBeNull()
    expect(openClaimLabel({ ...base, label: '' })).toBeNull()
    expect(openClaimLabel({ ...base, label: '   ' })).toBeNull()
  })
})
