import { describe, expect, it } from 'vitest'
import { safeNext } from '@/lib/navigation'

describe('safeNext (review #8)', () => {
  it('keeps same-site paths with their query and hash', () => {
    expect(safeNext('/today')).toBe('/today')
    expect(safeNext('/b/bkg_1?t=abc#pay')).toBe('/b/bkg_1?t=abc#pay')
  })

  it('refuses anything that could leave the site', () => {
    for (const bad of ['/\t/evil.com/today', '/\n/evil.com', '//evil.com', '/\\evil.com', '\\\\evil.com', 'https://evil.com', 'javascript:alert(1)', ' /today', '/ /evil.com', '/.//evil.com', '/..//evil.com', '/%2e//evil.com', '/%2E%2E//evil.com', '/a/..//evil.com', '']) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/today')
    }
    expect(safeNext(null, '/x')).toBe('/x')
  })
})
