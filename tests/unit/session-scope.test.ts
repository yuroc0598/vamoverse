import { describe, expect, it } from 'vitest'
import { seriesDenied } from '@/lib/session-scope'
import { AppError } from '@/web/errors'

describe('per-date session scope (78-2)', () => {
  it('turns a series forbidden into a deny message and lets everything else throw', () => {
    expect(seriesDenied(new AppError('forbidden', 'This series is by invitation from the coach.'))).toBe('This series is by invitation from the coach.')
    expect(seriesDenied(new AppError('not_found', 'Series not found.'))).toBeNull()
    expect(seriesDenied(new Error('boom'))).toBeNull()
  })
})
