import { describe, expect, it } from 'vitest'
import { safeFrom } from '@/lib/back'

describe('safeFrom (76-8)', () => {
  it('rejects outside escapes', () => {
    expect(safeFrom('/\\evil.com')).toBeNull()
    expect(safeFrom('//evil.com')).toBeNull()
    expect(safeFrom('https://evil.com')).toBeNull()
    expect(safeFrom('https://evil.com/x')).toBeNull()
    expect(safeFrom('/\\')).toBeNull()
    expect(safeFrom('/foo\\bar')).toBeNull()
    expect(safeFrom('/foo bar')).toBeNull()
    expect(safeFrom('/foo\u0000bar')).toBeNull()
  })

  it('passes legit relative paths through', () => {
    expect(safeFrom('/messages/abc')).toBe('/messages/abc')
    expect(safeFrom('/calendar?date=2026-12-01')).toBe('/calendar?date=2026-12-01')
    expect(safeFrom('/')).toBe('/')
  })

  it('rejects empty and caps length', () => {
    expect(safeFrom(null)).toBeNull()
    expect(safeFrom(undefined)).toBeNull()
    expect(safeFrom('')).toBeNull()
    expect(safeFrom('/' + 'a'.repeat(400))).toHaveLength(300)
  })
})
