import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isSessionChanged, startThreadPolling } from '@/lib/thread-poll'

type Msg = { id: string }
interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const BOUNDARY = 'bnd_aaaaaaaaaaaaaaaaaaaa'
const reply = (threadId: string, ...ids: string[]) => ({ thread: { id: threadId }, messages: ids.map((id) => ({ id })), chatBoundary: BOUNDARY as string | null })
const replyAs = (boundary: string | null, threadId: string, ...ids: string[]) => ({ ...reply(threadId, ...ids), chatBoundary: boundary })
const denied = (status = 404) => Object.assign(new Error('Conversation not found.'), { status, code: status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'not_found' })

const MS = 5000
function setup(hidden = false) {
  const pending: Deferred<ReturnType<typeof reply>>[] = []
  const seen: string[][] = []
  const onDenied = vi.fn()
  const onSessionChanged = vi.fn()
  const reads: { threadId: string; chatBoundary: string | null }[] = []
  let isHidden = hidden
  const handle = startThreadPolling<Msg>({
    threadId: 'cnv_1', chatBoundary: BOUNDARY, intervalMs: MS,
    read: (threadId, chatBoundary) => { reads.push({ threadId, chatBoundary }); const d = deferred<ReturnType<typeof reply>>(); pending.push(d); return d.promise },
    isHidden: () => isHidden,
    onMessages: (ms) => seen.push(ms.map((m) => m.id)),
    onDenied,
    onSessionChanged,
  })
  return { pending, seen, onDenied, onSessionChanged, reads, handle, stop: handle.stop, hide: (v: boolean) => { isHidden = v } }
}
const tick = async () => { await vi.advanceTimersByTimeAsync(MS) }
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('thread polling: out-of-order and overlapping reads', () => {
  it('applies a newer reply and ignores an older reply that arrives after it', async () => {
    const p = setup()
    await tick(); await tick()
    expect(p.pending).toHaveLength(2)
    p.pending[1].resolve(reply('cnv_1', 'new')); await flush()
    p.pending[0].resolve(reply('cnv_1', 'old')); await flush()
    expect(p.seen).toEqual([['new']])
    p.stop()
  })

  it('an answer that was asked for before my own message is not shown over it (088)', async () => {
    const p = setup()
    await tick()
    p.handle.outdate()
    p.pending[0].resolve(reply('cnv_1', 'before')); await flush()
    expect(p.seen).toEqual([])
    await tick()
    p.pending[1].resolve(reply('cnv_1', 'before', 'mine')); await flush()
    expect(p.seen).toEqual([['before', 'mine']])
    p.stop()
  })

  it('applies replies that arrive in order', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[0].resolve(reply('cnv_1', 'a')); await flush()
    p.pending[1].resolve(reply('cnv_1', 'b')); await flush()
    expect(p.seen).toEqual([['a'], ['b']])
    p.stop()
  })

  it('ignores a reply for another thread', async () => {
    const p = setup()
    await tick()
    p.pending[0].resolve(reply('cnv_2', 'other')); await flush()
    expect(p.seen).toEqual([])
    p.stop()
  })

  it('ignores a transient failure and keeps polling', async () => {
    const p = setup()
    await tick()
    p.pending[0].reject(new TypeError('Failed to fetch')); await flush()
    await tick()
    expect(p.onDenied).not.toHaveBeenCalled()
    expect(p.pending).toHaveLength(2)
    p.pending[1].resolve(reply('cnv_1', 'back')); await flush()
    expect(p.seen).toEqual([['back']])
    p.stop()
  })

  it('does not read while hidden', async () => {
    const p = setup(true)
    await tick(); await tick()
    expect(p.pending).toHaveLength(0)
    p.hide(false)
    await tick()
    expect(p.pending).toHaveLength(1)
    p.stop()
  })

  it('ignores every reply after it was stopped (unmounted or the thread changed)', async () => {
    const p = setup()
    await tick()
    p.stop()
    p.pending[0].resolve(reply('cnv_1', 'late')); await flush()
    await tick()
    expect(p.seen).toEqual([])
    expect(p.pending).toHaveLength(1)
  })
})

describe('thread polling: a current access denial', () => {
  it.each([401, 403, 404])('a current %s calls onDenied once, stops polling, and an older success can no longer restore the snapshot', async (status) => {
    const p = setup()
    await tick(); await tick()
    p.pending[1].reject(denied(status)); await flush()
    expect(p.onDenied).toHaveBeenCalledTimes(1)
    p.pending[0].resolve(reply('cnv_1', 'restore')); await flush()
    expect(p.seen).toEqual([])
    await tick(); await tick()
    expect(p.pending).toHaveLength(2)
    p.stop()
  })

  it('a denial from an earlier request still denies while a newer request is in flight, and the newer reply cannot restore the thread', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[0].reject(denied(403)); await flush()
    expect(p.onDenied).toHaveBeenCalledTimes(1)
    p.pending[1].resolve(reply('cnv_1', 'newer content')); await flush()
    expect(p.seen).toEqual([])
    await tick()
    expect(p.pending).toHaveLength(2)
    p.stop()
  })

  it('with three requests in flight, a denial from the middle one denies and neither the older nor the newer reply is applied', async () => {
    const p = setup()
    await tick(); await tick(); await tick()
    p.pending[1].reject(denied(404)); await flush()
    p.pending[0].resolve(reply('cnv_1', 'oldest')); await flush()
    p.pending[2].resolve(reply('cnv_1', 'newest')); await flush()
    expect(p.onDenied).toHaveBeenCalledTimes(1)
    expect(p.seen).toEqual([])
    p.stop()
  })

  it('a denial for an older request than an already applied reply is stale and is ignored', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[1].resolve(reply('cnv_1', 'fresh')); await flush()
    p.pending[0].reject(denied(403)); await flush()
    expect(p.onDenied).not.toHaveBeenCalled()
    expect(p.seen).toEqual([['fresh']])
    await tick()
    expect(p.pending).toHaveLength(3)
    p.stop()
  })

  it('a repeated denial does not call onDenied twice', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[0].reject(denied(404)); await flush()
    p.pending[1].reject(denied(404)); await flush()
    expect(p.onDenied).toHaveBeenCalledTimes(1)
    p.stop()
  })

  it('a denial after stop does nothing', async () => {
    const p = setup()
    await tick()
    p.stop()
    p.pending[0].reject(denied(401)); await flush()
    expect(p.onDenied).not.toHaveBeenCalled()
  })
})

const changed = (status = 401, reason: string | null = 'session_changed') => Object.assign(new Error('You were signed out. Please sign in again.'), { status, code: 'unauthorized', details: reason ? { reason } : undefined })

describe('thread polling: the session boundary', () => {
  it('sends the mounted marker with every read', async () => {
    const p = setup()
    await tick(); await tick()
    expect(p.reads).toEqual([{ threadId: 'cnv_1', chatBoundary: BOUNDARY }, { threadId: 'cnv_1', chatBoundary: BOUNDARY }])
    p.stop()
  })

  it('a reply carrying a different marker is discarded, the mounted view is told once, polling stops, and an older success cannot restore it', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[1].resolve(replyAs('bnd_bbbbbbbbbbbbbbbbbbbb', 'cnv_1', 'other viewer')); await flush()
    expect(p.onSessionChanged).toHaveBeenCalledTimes(1)
    expect(p.seen).toEqual([])
    p.pending[0].resolve(reply('cnv_1', 'restore')); await flush()
    expect(p.seen).toEqual([])
    expect(p.handle.live()).toBe(false)
    await tick(); await tick()
    expect(p.pending).toHaveLength(2)
    expect(p.onDenied).not.toHaveBeenCalled()
    p.stop()
  })

  it('a missing marker in the reply (null or absent) is a mismatch for a marked page', async () => {
    for (const bad of [null, undefined] as const) {
      const p = setup()
      await tick()
      p.pending[0].resolve({ ...reply('cnv_1', 'x'), chatBoundary: bad as unknown as string | null }); await flush()
      expect(p.onSessionChanged).toHaveBeenCalledTimes(1)
      expect(p.seen).toEqual([])
      p.stop()
    }
  })

  it('a typed 401 session_changed from a poll invalidates through the same latch, even when a newer reply was already applied', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[1].resolve(reply('cnv_1', 'fresh')); await flush()
    p.pending[0].reject(changed()); await flush()
    expect(p.onSessionChanged).toHaveBeenCalledTimes(1)
    expect(p.onDenied).not.toHaveBeenCalled()
    await tick()
    expect(p.pending).toHaveLength(2)
    p.stop()
  })

  it('an ordinary 401 (session_expired or no reason) is the existing denial path, not the session-boundary state', async () => {
    for (const reason of ['session_expired', null]) {
      const p = setup()
      await tick()
      p.pending[0].reject(changed(401, reason)); await flush()
      expect(p.onSessionChanged).not.toHaveBeenCalled()
      expect(p.onDenied).toHaveBeenCalledTimes(1)
      p.stop()
    }
  })

  it('a late successful poll after invalidation is ignored, and so is a second invalidation', async () => {
    const p = setup()
    await tick(); await tick()
    p.pending[0].reject(changed()); await flush()
    p.pending[1].resolve(reply('cnv_1', 'late')); await flush()
    p.handle.invalidate()
    expect(p.seen).toEqual([])
    expect(p.onSessionChanged).toHaveBeenCalledTimes(1)
    p.stop()
  })

  it('invalidate() from the Send path closes the latch for the poll too: later and older replies are ignored and nothing more is read', async () => {
    const p = setup()
    await tick()
    expect(p.handle.live()).toBe(true)
    p.handle.invalidate()
    expect(p.handle.live()).toBe(false)
    expect(p.onSessionChanged).toHaveBeenCalledTimes(1)
    p.pending[0].resolve(reply('cnv_1', 'late')); await flush()
    await tick(); await tick()
    expect(p.seen).toEqual([])
    expect(p.pending).toHaveLength(1)
    p.stop()
  })

  it('stop() makes the handle not live and invalidate() after stop does nothing', async () => {
    const p = setup()
    p.stop()
    expect(p.handle.live()).toBe(false)
    p.handle.invalidate()
    expect(p.onSessionChanged).not.toHaveBeenCalled()
  })

  it('a page that was rendered without a marker (null) accepts replies that also carry none', async () => {
    const seen: string[][] = []
    const onSessionChanged = vi.fn()
    const h = startThreadPolling<Msg>({
      threadId: 'cnv_1', chatBoundary: null, intervalMs: MS,
      read: async () => ({ thread: { id: 'cnv_1' }, messages: [{ id: 'm' }], chatBoundary: null }),
      isHidden: () => false, onMessages: (ms) => seen.push(ms.map((m) => m.id)), onDenied: vi.fn(), onSessionChanged,
    })
    await tick()
    expect(seen).toEqual([['m']])
    expect(onSessionChanged).not.toHaveBeenCalled()
    h.stop()
  })
})

describe('isSessionChanged', () => {
  it('is only a 401 whose reason is session_changed', () => {
    expect(isSessionChanged(changed())).toBe(true)
    for (const e of [changed(401, 'session_expired'), changed(401, null), changed(403), changed(404), { status: 401 }, { details: { reason: 'session_changed' } }, new TypeError('x'), null, undefined, 'session_changed']) expect(isSessionChanged(e)).toBe(false)
  })
})
