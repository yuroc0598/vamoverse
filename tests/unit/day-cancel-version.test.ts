import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { keepingKeys } from '@/lib/client/wishes'
import { dayCancelBody, freshDayPreview, isVersionChanged } from '@/lib/day-cancel'

const changed = (preview: unknown) =>
  new ApiError('Something changed. Check the list again.', 409, 'conflict', { reason: 'version_changed', preview })

describe('dayCancelBody', () => {
  it('sends the reason with the shown version', () => {
    expect(dayCancelBody('rain', 'v1')).toEqual({ reason: 'rain', version: 'v1' })
    expect(dayCancelBody(null, 'v2')).toEqual({ reason: null, version: 'v2' })
  })
})

describe('isVersionChanged', () => {
  it('matches conflict with the version_changed reason only', () => {
    expect(isVersionChanged(changed(null))).toBe(true)
    expect(isVersionChanged(new ApiError('x', 409, 'conflict', { reason: 'other' }))).toBe(false)
    expect(isVersionChanged(new ApiError('x', 409, 'conflict', {}))).toBe(false)
    expect(isVersionChanged(new ApiError('x', 409, 'version_changed', {}))).toBe(false)
    expect(isVersionChanged(new Error('x'))).toBe(false)
  })
})

describe('freshDayPreview', () => {
  const preview = { version: 'v2', dayText: 'Mon', items: [], text: '', told: 1, lessons: 1, campDays: 0, names: [], cardRefunds: {}, directRefunds: [], sessionsText: '', question: null }
  it('takes the fresh day preview from a changed answer', () => {
    expect(freshDayPreview(changed(preview))).toEqual(preview)
  })
  it('ignores anything else', () => {
    expect(freshDayPreview(changed(null))).toBeNull()
    expect(freshDayPreview(changed({ version: 'v2' }))).toBeNull()
    expect(freshDayPreview(new ApiError('x', 409, 'conflict', { reason: 'other', preview }))).toBeNull()
    expect(freshDayPreview(new Error('x'))).toBeNull()
  })
})

describe('keepingKeys', () => {
  it('repeats a failed wish with the same key', async () => {
    const keys: (string | undefined)[] = []
    const post = vi.fn(async (options: { headers: Record<string, string> }) => {
      keys.push(options.headers['Idempotency-Key'])
      if (keys.length === 1) throw new ApiError('lost', 0, 'unavailable', {})
      return options
    })
    const client = keepingKeys({ post } as never)
    const wish = { url: '/v1/coach/days/{date}/cancel', path: { date: '2026-12-21' }, body: { version: 'v1' }, headers: {} }
    await expect(client.post(wish)).rejects.toThrow()
    await client.post({ ...wish, headers: {} })
    expect(post).toHaveBeenCalledTimes(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
  })
  it('sends a changed wish with a new key', async () => {
    const keys: (string | undefined)[] = []
    const post = vi.fn(async (options: { headers: Record<string, string> }) => {
      keys.push(options.headers['Idempotency-Key'])
      return options
    })
    const client = keepingKeys({ post } as never)
    await client.post({ url: '/v1/coach/days/{date}/cancel', body: { version: 'v1' }, headers: {} })
    await client.post({ url: '/v1/coach/days/{date}/cancel', body: { version: 'v2' }, headers: {} })
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[1]).not.toBe(keys[0])
  })
})
