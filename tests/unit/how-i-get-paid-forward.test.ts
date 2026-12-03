import { describe, expect, it } from 'vitest'
import { legacyHowTarget } from '@/lib/how-i-get-paid-forward'

const P = '/money/how-i-get-paid'

describe('legacyHowTarget', () => {
  it('forwards each legacy setup fragment to the same fragment on the new page', () => {
    for (const hash of ['#how', '#card', '#venmo', '#zelle', '#cash']) expect(legacyHowTarget('', hash)).toBe(`${P}${hash}`)
  })

  it('keeps the return parameter with a legacy fragment', () => {
    expect(legacyHowTarget('?returned=1', '#card')).toBe(`${P}?returned=1#card`)
    expect(legacyHowTarget('?month=2026-11&returned=1', '#how')).toBe(`${P}?returned=1#how`)
  })

  it('sends a return with no fragment to the card section', () => {
    expect(legacyHowTarget('?returned=1', '')).toBe(`${P}?returned=1#card`)
  })

  it('leaves ordinary Money, month views and unrelated fragments alone', () => {
    expect(legacyHowTarget('', '')).toBeNull()
    expect(legacyHowTarget('?month=2026-11', '')).toBeNull()
    expect(legacyHowTarget('', '#other')).toBeNull()
    expect(legacyHowTarget('', '#not-paid')).toBeNull()
    expect(legacyHowTarget('?returned=1', '#other')).toBeNull()
    expect(legacyHowTarget('?returned=', '')).toBeNull()
  })
})
