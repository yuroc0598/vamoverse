import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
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
    expect(Object.keys(life).sort()).toEqual(['boundary', 'invalidate', 'live'])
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

const A = 'bnd_AAAAAAAAAAAAAAAAAAAA'
const B = 'bnd_BBBBBBBBBBBBBBBBBBBB'

function world() {
  const registry = createBoundaryRegistry()
  const surface = (boundary: string | null) => createSurfaceLife(() => undefined, boundary, registry)
  const commit = (life: ReturnType<typeof surface>) => registry.register(life)
  return { registry, surface, commit }
}

async function pending<T>(live: () => boolean) {
  const work = deferred<T>()
  const then = handlers()
  const run = runWhileLive(live, () => work.promise, then)
  return { work, then, run }
}

describe('registration: a surface commits its boundary in the layout effect (modelled by register)', () => {
  it('creating or rendering surfaces registers nothing, retires nothing, and an unregistered surface is live', () => {
    const w = world()
    const first = w.surface(A)
    w.surface(B)
    expect(w.registry.current()).toBeUndefined()
    expect(w.registry.generation()).toBe(0)
    expect(first.live()).toBe(true)
  })

  it('RETIRES the old surface immediately when a different-boundary surface registers: a completion that resolves right after is dropped (success, error and settle)', async () => {
    for (const outcome of ['success', 'error'] as const) {
      const w = world()
      const old = w.surface(A)
      w.commit(old)
      const p = await pending<{ sent: number }>(old.live)
      const next = w.surface(B)
      w.commit(next)
      expect(old.live()).toBe(false)
      if (outcome === 'success') p.work.resolve({ sent: 1 }); else p.work.reject(new Error('OLD error about Maya'))
      await p.run
      expect(p.then.onSuccess).not.toHaveBeenCalled()
      expect(p.then.onError).not.toHaveBeenCalled()
      expect(p.then.onSettled).not.toHaveBeenCalled()
      expect(next.live()).toBe(true)
    }
  })

  it('the replacement surface\'s own completions run', async () => {
    const w = world()
    w.commit(w.surface(A))
    const next = w.surface(B)
    w.commit(next)
    const p = await pending<string>(next.live)
    p.work.resolve('ok')
    await p.run
    expect(p.then.onSuccess).toHaveBeenCalledWith('ok')
    expect(p.then.onSettled).toHaveBeenCalledTimes(1)
  })
})

describe('A -> B -> A: a returning boundary never revives an older surface', () => {
  it('the first A stays retired after A returns; a request from the first A is dropped and one from the second A runs', async () => {
    const w = world()
    const firstA = w.surface(A)
    w.commit(firstA)
    const fromFirst = await pending<number>(firstA.live)
    const b = w.surface(B)
    w.commit(b)
    expect(firstA.live()).toBe(false)
    const secondA = w.surface(A)
    w.commit(secondA)
    expect(firstA.live()).toBe(false)
    expect(b.live()).toBe(false)
    expect(secondA.live()).toBe(true)
    const fromSecond = await pending<number>(secondA.live)
    fromFirst.work.resolve(1)
    fromSecond.work.resolve(2)
    await Promise.all([fromFirst.run, fromSecond.run])
    expect(fromFirst.then.onSuccess).not.toHaveBeenCalled()
    expect(fromSecond.then.onSuccess).toHaveBeenCalledWith(2)
  })

  it('the generation advances once per different-boundary commit and is captured once per life', () => {
    const w = world()
    const a1 = w.surface(A); w.commit(a1)
    expect(w.registry.generation()).toBe(1)
    const b = w.surface(B); w.commit(b)
    expect(w.registry.generation()).toBe(2)
    const a2 = w.surface(A); w.commit(a2)
    expect(w.registry.generation()).toBe(3)
    expect([a1.live(), b.live(), a2.live()]).toEqual([false, false, true])
  })
})

describe('effect replay (StrictMode, Fast Refresh, a revealed hidden route) is idempotent', () => {
  it('re-registering the CURRENT surface changes nothing', () => {
    const w = world()
    const a = w.surface(A)
    w.commit(a); w.commit(a); w.commit(a)
    expect(w.registry.generation()).toBe(1)
    expect(w.registry.current()).toBe(A)
    expect(a.live()).toBe(true)
  })

  it('re-registering an OLD surface can neither re-adopt a newer generation nor move the registry back', () => {
    const w = world()
    const a = w.surface(A); w.commit(a)
    const b = w.surface(B); w.commit(b)
    w.commit(a)
    expect(a.live()).toBe(false)
    expect(b.live()).toBe(true)
    expect(w.registry.current()).toBe(B)
    expect(w.registry.generation()).toBe(2)
  })

  it('a replay of the current surface after an old-surface replay still leaves exactly the current surface live', () => {
    const w = world()
    const a = w.surface(A); w.commit(a)
    const b = w.surface(B); w.commit(b)
    w.commit(a); w.commit(b); w.commit(a)
    expect([a.live(), b.live()]).toEqual([false, true])
  })
})

describe('same-marker and normal navigation keep pending feedback', () => {
  it('a second surface with the SAME boundary (another thread, same session) retires nobody: the first surface\'s pending completion still runs', async () => {
    const w = world()
    const first = w.surface(A); w.commit(first)
    const p = await pending<number>(first.live)
    const second = w.surface(A); w.commit(second)
    expect(w.registry.generation()).toBe(1)
    p.work.resolve(3)
    await p.run
    expect(p.then.onSuccess).toHaveBeenCalledWith(3)
    expect(first.live()).toBe(true)
    expect(second.live()).toBe(true)
  })

  it('A -> B -> B: the second B does not retire the first B', () => {
    const w = world()
    w.commit(w.surface(A))
    const b1 = w.surface(B); w.commit(b1)
    const b2 = w.surface(B); w.commit(b2)
    expect([b1.live(), b2.live()]).toEqual([true, true])
  })

  it('navigating away with no replacement thread leaves callbacks live: nothing registers, nothing is cleared, and there is no unregister API', async () => {
    const w = world()
    const first = w.surface(A); w.commit(first)
    const p = await pending<number>(first.live)
    expect(Object.keys(w.registry).sort()).toEqual(['current', 'generation', 'isLive', 'register'])
    p.work.resolve(9)
    await p.run
    expect(p.then.onSuccess).toHaveBeenCalledWith(9)
    expect(w.registry.current()).toBe(A)
  })

  it('the first registration ever retires nobody and sets the boundary', () => {
    const w = world()
    const a = w.surface(A)
    w.commit(a)
    expect(w.registry.current()).toBe(A)
    expect(a.live()).toBe(true)
  })
})

describe('late first registration of an older boundary', () => {
  it('an older boundary that registers for the first time AFTER a newer one retires the newer lives, becomes current, and a later replay of either cannot move or re-adopt the registry', async () => {
    const w = world()
    const older = w.surface(A)
    const newer = w.surface(B)
    w.commit(newer)
    expect(newer.live()).toBe(true)
    expect(w.registry.current()).toBe(B)
    expect(w.registry.generation()).toBe(1)
    const fromNewer = await pending<number>(newer.live)
    w.commit(older)
    expect(w.registry.current()).toBe(A)
    expect(w.registry.generation()).toBe(2)
    expect(newer.live()).toBe(false)
    expect(older.live()).toBe(true)
    w.commit(newer)
    w.commit(older)
    w.commit(newer)
    expect(w.registry.current()).toBe(A)
    expect(w.registry.generation()).toBe(2)
    expect([newer.live(), older.live()]).toEqual([false, true])
    fromNewer.work.resolve(1)
    await fromNewer.run
    expect(fromNewer.then.onSuccess).not.toHaveBeenCalled()
  })

  it('a surface that never registers stays live and is retired by nothing: late registration only affects registered lives', () => {
    const w = world()
    const ghost = w.surface(A)
    const b = w.surface(B)
    w.commit(b)
    w.commit(w.surface(A))
    expect(ghost.live()).toBe(true)
    expect(b.live()).toBe(false)
  })

  it('three boundaries registering out of creation order retire exactly the lives registered before the latest different-boundary commit', () => {
    const w = world()
    const a = w.surface(A)
    const b = w.surface(B)
    const c = w.surface('bnd_CCCCCCCCCCCCCCCCCCCC')
    w.commit(c)
    w.commit(a)
    w.commit(b)
    expect([a.live(), b.live(), c.live()]).toEqual([false, true, false])
    expect(w.registry.generation()).toBe(3)
    expect(w.registry.current()).toBe(B)
  })
})

describe('recreation under the same boundary retires nothing', () => {
  it('a surface recreated (remounted) under the SAME boundary leaves the earlier surface live, even after the earlier one was unmounted without any unregister', async () => {
    const w = world()
    const first = w.surface(A)
    w.commit(first)
    const p = await pending<number>(first.live)
    const recreated = w.surface(A)
    w.commit(recreated)
    expect(w.registry.generation()).toBe(1)
    expect([first.live(), recreated.live()]).toEqual([true, true])
    p.work.resolve(4)
    await p.run
    expect(p.then.onSuccess).toHaveBeenCalledWith(4)
  })

  it('recreation under the same boundary after other boundaries does not retire the current surface, only the older ones the different boundary already retired', () => {
    const w = world()
    const a1 = w.surface(A); w.commit(a1)
    const b1 = w.surface(B); w.commit(b1)
    const b2 = w.surface(B); w.commit(b2)
    const b3 = w.surface(B); w.commit(b3)
    expect(w.registry.generation()).toBe(2)
    expect([a1.live(), b1.live(), b2.live(), b3.live()]).toEqual([false, true, true, true])
  })

  it('recreating the same surface many times keeps the generation constant', () => {
    const w = world()
    for (let i = 0; i < 25; i++) w.commit(w.surface(A))
    expect(w.registry.generation()).toBe(1)
    expect(w.registry.current()).toBe(A)
  })
})

describe('null (app-kind) boundaries, explicit invalidation, and the default context', () => {
  it('null versus a marker is a different boundary, null versus null is the same', () => {
    const w = world()
    const n1 = w.surface(null); w.commit(n1)
    const n2 = w.surface(null); w.commit(n2)
    expect([n1.live(), n2.live()]).toEqual([true, true])
    const a = w.surface(A); w.commit(a)
    expect([n1.live(), n2.live(), a.live()]).toEqual([false, false, true])
  })

  it('explicit invalidation still wins on the current surface', () => {
    const w = world()
    const a = w.surface(A); w.commit(a)
    a.invalidate()
    expect(a.live()).toBe(false)
  })

  it('a stale surface can suppress feedback the user would still want (documented trade-off): once retired it stays retired even if its own session returns', async () => {
    const w = world()
    const first = w.surface(A); w.commit(first)
    const p = await pending<number>(first.live)
    w.commit(w.surface(B))
    w.commit(w.surface(A))
    p.work.resolve(5)
    await p.run
    expect(p.then.onSuccess).not.toHaveBeenCalled()
  })

  it('InviteTo outside a thread surface (the default context) is never suppressed, whatever the tab has registered', () => {
    tabBoundary.register(createSurfaceLife(() => undefined, A))
    tabBoundary.register(createSurfaceLife(() => undefined, B))
    expect(ALWAYS_LIVE.live()).toBe(true)
    let seen: boolean | null = null
    const Probe = () => { seen = useThreadSurface().live(); return null }
    renderToStaticMarkup(React.createElement(Probe))
    expect(seen).toBe(true)
  })
})

describe('source anchors for the layout-effect registration', () => {
  const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('ThreadSurface registers its life in useLayoutEffect keyed on the life, with no cleanup, and has no passive useEffect', () => {
    const text = source('src/components/chat/thread-surface.tsx')
    expect(text).toMatch(/useLayoutEffect\(\(\) => \{ tabBoundary\.register\(life\) \}, \[life\]\)/)
    expect(text).not.toMatch(/useEffect/)
    expect(text).not.toMatch(/return \(\) =>/)
  })

  it('the registry is only written from register(): the thread page and the call sites never touch it', () => {
    for (const path of ['src/app/(app)/messages/[id]/page.tsx', 'src/app/(app)/messages/[id]/conversation.tsx', 'src/components/chat/invite-to.tsx']) {
      expect(source(path)).not.toMatch(/tabBoundary/)
    }
    expect(source('src/lib/surface-life.ts')).not.toMatch(/useEffect|useLayoutEffect|window|document/)
  })

  it('current() and generation() are test-only: no source file other than the registry itself calls them', () => {
    const files = ['src/app/(app)/messages/[id]/page.tsx', 'src/app/(app)/messages/[id]/conversation.tsx', 'src/components/chat/invite-to.tsx', 'src/components/chat/thread-surface.tsx', 'src/components/chat/avatar-tap.tsx', 'src/lib/thread-poll.ts']
    for (const path of files) expect(source(path), path).not.toMatch(/\.(current|generation)\(\)/)
    expect(source('src/components/chat/thread-surface.tsx')).toMatch(/tabBoundary\.register\(life\)/)
  })

  it('server rendering a ThreadSurface registers nothing (layout effects do not run on the server)', () => {
    const before = [tabBoundary.current(), tabBoundary.generation()]
    const Surface = ThreadSurface as unknown as React.ComponentType<{ chatBoundary: string | null; header: null; children?: React.ReactNode }>
    renderToStaticMarkup(React.createElement(Surface, { chatBoundary: 'bnd_SSRSSRSSRSSRSSRSSRSS', header: null }, null))
    expect([tabBoundary.current(), tabBoundary.generation()]).toEqual(before)
  })
})
