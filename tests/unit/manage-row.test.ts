import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')

describe('manage row', () => {
  it('links Camp details to Sign-ups & exports', () => {
    expect(page).toContain('<Section title="Manage">')
    expect(page).toContain('href={`/events/${e.id}/signups`}')
    expect(page).toContain('Sign-ups & exports')
  })
})
