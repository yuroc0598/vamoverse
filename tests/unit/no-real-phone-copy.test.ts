import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { AUTH_COPY, AUTH_FLOW_COPY } from '@/lib/format'

// Pin: no user-facing placeholder/copy may contain a real phone number.
// The only phone-like strings allowed in shipped copy are the reserved
// 555-01XX fictional range (sign-in placeholders). Seeded fixture numbers
// live in scripts/*-fixture*.ts / seed-*.ts and must never render in UI copy.
const PHONE_RE = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g
const RESERVED_RE = /^(\(415\) 555-01\d\d|\(555\) 010-\d{4})$/

const walk = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(n)) out.push(p)
  }
  return out
}

describe('no real phone number in user-facing copy', () => {
  it('sign-in placeholders are reserved-range fictional numbers (decoupled from catalog wording)', () => {
    expect(AUTH_COPY.phonePlaceholder).toMatch(/^(\(415\) 555-01\d\d|\(555\) 010-\d{4})$/)
    expect(AUTH_FLOW_COPY.phonePlaceholder).toMatch(/^(\(415\) 555-01\d\d|\(555\) 010-\d{4})$/)
  })

  it('every phone-like string in shipped copy is reserved-range', () => {
    const bad: string[] = []
    for (const f of walk('src/lib').concat(walk('src/app'))) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(PHONE_RE)) {
        if (!RESERVED_RE.test(m[0])) bad.push(`${f}: ${m[0]}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('seeded fixture numbers never appear in shipped copy', () => {
    const seeds = walk('scripts').concat(walk('tests/helpers'))
    const fixtureNumbers = new Set<string>()
    for (const f of seeds) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\+1(\d{10})/g)) fixtureNumbers.add(m[1])
    }
    expect(fixtureNumbers.size).toBeGreaterThan(0)
    const shipped = walk('src/lib').concat(walk('src/app')).map((f) => readFileSync(f, 'utf8')).join('\n')
    const leaked = [...fixtureNumbers].filter((n) => {
      const area = n.slice(0, 3), local = `${n.slice(3, 6)}-${n.slice(6)}`
      return shipped.includes(`+1${n}`) || shipped.includes(local) || shipped.includes(`(${area}) ${local}`)
    })
    // The two approved placeholders use fixture-range numbers by design.
    expect(leaked.filter((n) => !['4155550100', '4155550101'].includes(n))).toEqual([])
  })
})
