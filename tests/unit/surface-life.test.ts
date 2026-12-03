import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ALWAYS_LIVE, createSurfaceLife, runWhileLive } from '@/lib/surface-life'
import { ThreadSurface, useThreadSurface } from '@/components/chat/thread-surface'

interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function handlers() {
  return { onSuccess: vi.fn(), onError: vi.fn(), onSettled: vi.fn() }
}

describe('createSurfaceLife', () => {
  it('is live until invalidated, flips synchronously, and tells the surface exactly once', () => {
    const seen: boolean[] = []
    const onInvalid = vi.fn()
    const life = createSurfaceLife(() => { seen.push(life.live()); onInvalid() })
    expect(life.live()).toBe(true)
    life.invalidate()
    expect(life.live()).toBe(false)
    expect(seen).toEqual([false])
    life.invalidate()
    expect(onInvalid).toHaveBeenCalledTimes(1)
  })

  it('has no teardown that flips it: unmounting is not invalidation', () => {
    const life = createSurfaceLife(() => undefined)
    expect(Object.keys(life).sort()).toEqual(['invalidate', 'live'])
    expect(life.live()).toBe(true)
  })

  it('each surface has its own life: invalidating one never affects another', () => {
    const a = createSurfaceLife(() => undefined)
    const b = createSurfaceLife(() => undefined)
    a.invalidate()
    expect(a.live()).toBe(false)
    expect(b.live()).toBe(true)
  })

  it('outside any thread surface the default is always live and ignores invalidation (InviteTo on the people page is unaffected)', () => {
    ALWAYS_LIVE.invalidate()
    expect(ALWAYS_LIVE.live()).toBe(true)
    let seen: boolean | null = null
    const Probe = () => { seen = useThreadSurface().live(); return null }
    renderToStaticMarkup(React.createElement(Probe))
    expect(seen).toBe(true)
  })

  it('inside a thread surface the probe sees a live surface that is a different object from the default', () => {
    let life: ReturnType<typeof useThreadSurface> | null = null
    const Probe = () => { life = useThreadSurface(); return null }
    const Surface = ThreadSurface as unknown as React.ComponentType<{ header: null; children?: React.ReactNode }>
    renderToStaticMarkup(React.createElement(Surface, { header: null }, React.createElement(Probe)))
    expect(life).not.toBeNull()
    expect(life).not.toBe(ALWAYS_LIVE)
    expect(life!.live()).toBe(true)
  })
})

describe('runWhileLive: late completions', () => {
  it('SUCCESS after invalidation: no success callback, no settle (no navigation, no toast, no stale state update)', async () => {
    const life = createSurfaceLife(() => undefined)
    const work = deferred<{ threadId: string }>()
    const then = handlers()
    const run = runWhileLive(life.live, () => work.promise, then)
    life.invalidate()
    work.resolve({ threadId: 'cnv_new' })
    await run
    expect(then.onSuccess).not.toHaveBeenCalled()
    expect(then.onError).not.toHaveBeenCalled()
    expect(then.onSettled).not.toHaveBeenCalled()
  })

  it('ERROR after invalidation: no error callback (no old error toast) and no settle', async () => {
    const life = createSurfaceLife(() => undefined)
    const work = deferred<never>()
    const then = handlers()
    const run = runWhileLive(life.live, () => work.promise, then)
    life.invalidate()
    work.reject(new Error('Maya Chen is already invited'))
    await run
    expect(then.onSuccess).not.toHaveBeenCalled()
    expect(then.onError).not.toHaveBeenCalled()
    expect(then.onSettled).not.toHaveBeenCalled()
  })

  it('invalidation flipping synchronously BEFORE the response resolves is enough, even when the response is already queued', async () => {
    const life = createSurfaceLife(() => undefined)
    const then = handlers()
    const run = runWhileLive(life.live, () => Promise.resolve('ready'), then)
    life.invalidate()
    await run
    expect(then.onSuccess).not.toHaveBeenCalled()
  })

  it('CONTROL, success while live: success then settle run, in order', async () => {
    const life = createSurfaceLife(() => undefined)
    const order: string[] = []
    await runWhileLive(life.live, () => Promise.resolve({ threadId: 'cnv_new' }), {
      onSuccess: (v) => order.push(`success:${v.threadId}`), onError: () => order.push('error'), onSettled: () => order.push('settled'),
    })
    expect(order).toEqual(['success:cnv_new', 'settled'])
  })

  it('CONTROL, error while live: the error callback and settle run (today\'s toast and draft/pending behavior)', async () => {
    const life = createSurfaceLife(() => undefined)
    const order: string[] = []
    await runWhileLive(life.live, () => Promise.reject(new Error('boom')), {
      onSuccess: () => order.push('success'), onError: (e) => order.push(`error:${(e as Error).message}`), onSettled: () => order.push('settled'),
    })
    expect(order).toEqual(['error:boom', 'settled'])
  })

  it('CONTROL, ordinary navigation/unmount (no invalidation): the completion still runs its callbacks, so an invite toast after leaving the thread survives', async () => {
    const life = createSurfaceLife(() => undefined)
    const work = deferred<{ sent: number }>()
    const then = handlers()
    const run = runWhileLive(life.live, () => work.promise, then)
    work.resolve({ sent: 1 })
    await run
    expect(then.onSuccess).toHaveBeenCalledWith({ sent: 1 })
    expect(then.onSettled).toHaveBeenCalledTimes(1)
  })

  it('CONTROL, a success handler that throws while live is reported through the error path exactly as before', async () => {
    const life = createSurfaceLife(() => undefined)
    const then = handlers()
    then.onSuccess.mockImplementation(() => { throw new Error('push failed') })
    await runWhileLive(life.live, () => Promise.resolve(1), then)
    expect(then.onError).toHaveBeenCalledTimes(1)
  })

  it('a completion that lands after the invalidation of ANOTHER surface still runs (no cross-talk)', async () => {
    const mine = createSurfaceLife(() => undefined)
    const other = createSurfaceLife(() => undefined)
    const work = deferred<number>()
    const then = handlers()
    const run = runWhileLive(mine.live, () => work.promise, then)
    other.invalidate()
    work.resolve(7)
    await run
    expect(then.onSuccess).toHaveBeenCalledWith(7)
  })
})
