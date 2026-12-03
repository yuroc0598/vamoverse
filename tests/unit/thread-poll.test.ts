import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startThreadPolling } from '@/lib/thread-poll'

type Msg = { id: string }
interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const reply = (threadId: string, ...ids: string[]) => ({ thread: { id: threadId }, messages: ids.map((id) => ({ id })) })
const denied = (status = 404) => Object.assign(new Error('Conversation not found.'), { status, code: status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'not_found' })

const MS = 5000
function setup(hidden = false) {
  const pending: Deferred<ReturnType<typeof reply>>[] = []
  const seen: string[][] = []
  const onDenied = vi.fn()
  let isHidden = hidden
  const stop = startThreadPolling<Msg>({
    threadId: 'cnv_1', intervalMs: MS,
    read: () => { const d = deferred<ReturnType<typeof reply>>(); pending.push(d); return d.promise },
    isHidden: () => isHidden,
    onMessages: (ms) => seen.push(ms.map((m) => m.id)),
    onDenied,
  })
  return { pending, seen, onDenied, stop, hide: (v: boolean) => { isHidden = v } }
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
