export interface SurfaceLife {
  live: () => boolean
  invalidate: () => void
}

export const ALWAYS_LIVE: SurfaceLife = { live: () => true, invalidate: () => undefined }

export function createSurfaceLife(onInvalid: () => void): SurfaceLife {
  let alive = true
  return {
    live: () => alive,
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
