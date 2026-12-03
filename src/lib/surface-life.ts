export interface SurfaceLife {
  live: () => boolean
  invalidate: () => void
}

export interface BoundaryLife extends SurfaceLife {
  boundary: string | null
}

export interface BoundaryRegistry {
  register: (life: BoundaryLife) => void
  generation: () => number
  current: () => string | null | undefined
  isLive: (life: BoundaryLife) => boolean
}

export function createBoundaryRegistry(): BoundaryRegistry {
  let boundary: string | null | undefined
  let generation = 0
  const captures = new WeakMap<BoundaryLife, number>()
  return {
    register(life) {
      if (captures.has(life)) return
      if (boundary === undefined || boundary !== life.boundary) {
        boundary = life.boundary
        generation += 1
      }
      captures.set(life, generation)
    },
    generation: () => generation,
    current: () => boundary,
    isLive(life) {
      const taken = captures.get(life)
      return taken === undefined || taken === generation
    },
  }
}

export const tabBoundary = createBoundaryRegistry()

export const ALWAYS_LIVE: SurfaceLife = { live: () => true, invalidate: () => undefined }

export function createSurfaceLife(onInvalid: () => void, boundary: string | null = null, registry: BoundaryRegistry = tabBoundary): BoundaryLife {
  let alive = true
  const life: BoundaryLife = {
    boundary,
    live: () => alive && registry.isLive(life),
    invalidate() {
      if (!alive) return
      alive = false
      onInvalid()
    },
  }
  return life
}

export async function runWhileLive<T>(live: () => boolean, work: () => Promise<T>, then: { onSuccess: (value: T) => void; onError: (error: unknown) => void; onSettled?: () => void }): Promise<void> {
  try {
    const value = await work()
    if (live()) then.onSuccess(value)
  } catch (error) {
    if (live()) then.onError(error)
  } finally {
    if (live()) then.onSettled?.()
  }
}
