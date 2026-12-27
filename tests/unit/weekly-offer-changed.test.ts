import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const panel = readFileSync('src/app/(public)/s/[id]/book-panel.tsx', 'utf8')

describe('a date of a weekly booking fills up while the family is looking', () => {
  const start = panel.indexOf("['amount_changed', 'version_changed'].includes(error.reason ?? '')")
  const branch = panel.slice(start, panel.indexOf("error.reason === 'already_invited'", start))

  it('says so, goes back to the dates and asks for the new offer, or the next tap is refused again', () => {
    expect(start).toBeGreaterThan(0)
    expect(branch).toContain('toast.error(error.message)')
    expect(branch).toContain('if (plan) setQuoteKey((k) => k + 1)')
    expect(branch).toContain("setStep('who')")
    expect(branch).toContain('return')
  })

  it('books with the version of the offer that the first step shows', () => {
    const offer = panel.slice(panel.indexOf("if (step !== 'who' || !signedIn"), panel.indexOf("if (step !== 'pay' || !signedIn"))
    expect(offer).toContain('setWeekQuote({')
    expect(offer).toContain('repeatVersion')
    expect(offer).toContain('quoteKey])')
    expect(panel).toContain('repeatVersion: weekQuote.repeatVersion')
  })
})
