export interface SurfaceLife {
  live: () => boolean
  invalidate: () => void
}

export interface BoundaryRegistry {
  commit: (boundary: string | null) => void
  isCurrent: (boundary: string | null) => boolean
  current: () => string | null | undefined
}

export function createBoundaryRegistry(): BoundaryRegistry {
  let committed: string | null | undefined
  return {
    commit(boundary) {
      committed = boundary
    },
    isCurrent: (boundary) => committed === undefined || committed === boundary,
    current: () => committed,
  }
}

export const tabBoundary = createBoundaryRegistry()

export const ALWAYS_LIVE: SurfaceLife = { live: () => true, invalidate: () => undefined }

export function createSurfaceLife(onInvalid: () => void, boundary: string | null = null, registry: BoundaryRegistry = tabBoundary): SurfaceLife {
  let alive = true
  return {
    live: () => alive && registry.isCurrent(boundary),
    invalidate() {
      if (!alive) return
      alive = false
      onInvalid()
    },
  }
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
