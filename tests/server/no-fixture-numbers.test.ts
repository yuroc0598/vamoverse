import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { AUTH_COPY, AUTH_FLOW_COPY } from '@/lib/format'

// CTO 12:01: user-facing example numbers must be 555-01XX and must never be a
// seeded fixture number (e.g. Alex's +14155550101).
const root = join(__dirname, '..', '..')
const seed = readFileSync(join(root, 'scripts', 'seed-data.ts'), 'utf8')
const fixtureNumbers = [...seed.matchAll(/\+1(\d{10})/g)].map((m) => m[1])
const serverCopy = [
  readFileSync(join(root, 'src', 'lib', 'format.ts'), 'utf8'),
  readFileSync(join(root, 'docs', 'api', 'strings.json'), 'utf8'),
]
const digitsOf = (s: string) => s.replace(/\D/g, '')

describe('no fixture phone numbers in user-facing copy', () => {
  it('auth placeholders use the (555) 010-0123 example', () => {
    expect(AUTH_COPY.phonePlaceholder).toBe('(555) 010-0123')
    expect(AUTH_FLOW_COPY.phonePlaceholder).toBe('(555) 010-0123')
  })

  it('no seeded fixture number appears in server copy or the catalog', () => {
    expect(fixtureNumbers.length).toBeGreaterThan(0)
    for (const n of fixtureNumbers) {
      for (const [i, text] of serverCopy.entries()) {
        expect(digitsOf(text).includes(n), `fixture number ${n} in copy[${i}]`).toBe(false)
      }
    }
  })
})
