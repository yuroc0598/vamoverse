import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('src/app/(public)/e/[id]/signup-form.tsx', 'utf8')

describe('waitlist no pay', () => {
  it('hides the pay picker and frees the join button', () => {
    expect(form).toContain('!waitlist && <PayOptionPicker')
    expect(form).toContain('!free && !waitlist && payOptions.length > 1 && !payWith')
    expect(form).toContain('Nothing is charged unless a spot opens.')
  })

  it('reads the joined waitlist from the answer status, not the picked option', () => {
    expect(form).toContain("result.registration.status === 'waitlisted'")
    expect(form).not.toContain('waitlist && !result.checkoutUrl && single')
  })
})
