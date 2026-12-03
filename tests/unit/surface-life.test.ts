import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ALWAYS_LIVE, createBoundaryRegistry, createSurfaceLife, runWhileLive, tabBoundary } from '@/lib/surface-life'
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

describe('a different authenticated boundary committing in the same tab', () => {
  const surface = (registry: ReturnType<typeof createBoundaryRegistry>, boundary: string | null) => createSurfaceLife(() => undefined, boundary, registry)

  it('suppresses pending UI callbacks from the old boundary once a surface with another marker commits (success, error and settle)', async () => {
    const registry = createBoundaryRegistry()
    const oldSurface = surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    for (const outcome of ['success', 'error'] as const) {
      const work = deferred<{ sent: number }>()
      const then = handlers()
      const run = runWhileLive(oldSurface.live, () => work.promise, then)
      registry.commit('bnd_BBBBBBBBBBBBBBBBBBBB')
      if (outcome === 'success') work.resolve({ sent: 1 }); else work.reject(new Error('OLD error about Maya'))
      await run
      expect(then.onSuccess).not.toHaveBeenCalled()
      expect(then.onError).not.toHaveBeenCalled()
      expect(then.onSettled).not.toHaveBeenCalled()
      registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    }
  })

  it('the new surface (the committed boundary) is live and its own completions run', async () => {
    const registry = createBoundaryRegistry()
    surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    const next = surface(registry, 'bnd_BBBBBBBBBBBBBBBBBBBB')
    registry.commit('bnd_BBBBBBBBBBBBBBBBBBBB')
    const then = handlers()
    await runWhileLive(next.live, () => Promise.resolve('ok'), then)
    expect(then.onSuccess).toHaveBeenCalledWith('ok')
    expect(then.onSettled).toHaveBeenCalledTimes(1)
  })

  it('a surface is not suppressed before any replacement commits: creating or rendering a surface registers nothing', () => {
    const registry = createBoundaryRegistry()
    const first = surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    surface(registry, 'bnd_BBBBBBBBBBBBBBBBBBBB')
    expect(registry.current()).toBeUndefined()
    expect(first.live()).toBe(true)
  })

  it('same-marker navigation keeps pending callbacks live (a committed surface with the same boundary changes nothing)', async () => {
    const registry = createBoundaryRegistry()
    const first = surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    const work = deferred<number>()
    const then = handlers()
    const run = runWhileLive(first.live, () => work.promise, then)
    surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    work.resolve(3)
    await run
    expect(then.onSuccess).toHaveBeenCalledWith(3)
  })

  it('navigating away with no replacement thread leaves callbacks live: nothing is cleared on ordinary unmount', async () => {
    const registry = createBoundaryRegistry()
    const first = surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    const work = deferred<number>()
    const then = handlers()
    const run = runWhileLive(first.live, () => work.promise, then)
    expect(Object.keys(registry).sort()).toEqual(['commit', 'current', 'isCurrent'])
    work.resolve(9)
    await run
    expect(registry.current()).toBe('bnd_AAAAAAAAAAAAAAAAAAAA')
    expect(then.onSuccess).toHaveBeenCalledWith(9)
  })

  it('explicit invalidation still wins even when the boundary is current', () => {
    const registry = createBoundaryRegistry()
    const life = surface(registry, 'bnd_AAAAAAAAAAAAAAAAAAAA')
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    life.invalidate()
    expect(life.live()).toBe(false)
  })

  it('treats a missing marker as a boundary value of its own: null then a marker (or the reverse) supersedes, null then null does not', () => {
    const registry = createBoundaryRegistry()
    const nul = surface(registry, null)
    registry.commit(null)
    expect(nul.live()).toBe(true)
    registry.commit(null)
    expect(nul.live()).toBe(true)
    registry.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    expect(nul.live()).toBe(false)
  })

  it('InviteTo outside a thread surface (the default context) is never suppressed, whatever the tab has committed', () => {
    const before = tabBoundary.current()
    tabBoundary.commit('bnd_AAAAAAAAAAAAAAAAAAAA')
    tabBoundary.commit('bnd_BBBBBBBBBBBBBBBBBBBB')
    expect(ALWAYS_LIVE.live()).toBe(true)
    let seen: boolean | null = null
    const Probe = () => { seen = useThreadSurface().live(); return null }
    renderToStaticMarkup(React.createElement(Probe))
    expect(seen).toBe(true)
    tabBoundary.commit(before ?? null)
  })

  it('server rendering a ThreadSurface (no effects run) does not register its boundary', () => {
    const before = tabBoundary.current()
    const Surface = ThreadSurface as unknown as React.ComponentType<{ chatBoundary: string | null; header: null; children?: React.ReactNode }>
    renderToStaticMarkup(React.createElement(Surface, { chatBoundary: 'bnd_SSRSSRSSRSSRSSRSSRSS', header: null }, null))
    expect(tabBoundary.current()).toBe(before)
  })
})
