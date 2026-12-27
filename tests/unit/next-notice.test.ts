import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepNoticeForNextPage, takeNoticeFromLastPage } from '@/lib/client/next-notice'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('a notice that belongs to the next page', () => {
  it('is told once, and not again after that', () => {
    keepNoticeForNextPage({ text: 'You can finish setup in Me any time.', kind: 'success' })
    expect(takeNoticeFromLastPage()).toEqual({ text: 'You can finish setup in Me any time.', kind: 'success' })
    expect(takeNoticeFromLastPage()).toBeNull()
  })

  it('is left out without an error when the browser keeps nothing', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new Error('private') },
      setItem: () => { throw new Error('private') },
      removeItem: () => { throw new Error('private') },
    })
    expect(() => keepNoticeForNextPage({ text: 'later', kind: 'success' })).not.toThrow()
    expect(takeNoticeFromLastPage()).toBeNull()
  })

  it('is nothing when something else was kept there', () => {
    for (const other of ['{broken', 'null', '3', '{"text":""}', '{"text":4}']) {
      store.set('vv-next-notice', other)
      expect(takeNoticeFromLastPage()).toBeNull()
      expect(store.size).toBe(0)
    }
  })
})
