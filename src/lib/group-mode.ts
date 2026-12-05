export type GroupMode = 'chat' | 'announcement'

export function isGroupMode(value: unknown): value is GroupMode {
  return value === 'chat' || value === 'announcement'
}

export function isDenial(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) return false
  const status = (error as { status: unknown }).status
  return status === 401 || status === 403 || status === 404
}

export class SingleFlight {
  private active = false

  begin(): boolean {
    if (this.active) return false
    this.active = true
    return true
  }

  end(): void {
    this.active = false
  }
}

export type PostingScope = { threadId: string; boundary: string | null; epoch: number }

export function mayComplete(started: PostingScope, current: PostingScope & { mounted: boolean }): boolean {
  return current.mounted && started.threadId === current.threadId && started.boundary === current.boundary && started.epoch === current.epoch
}

export type HeldResult = { mode: GroupMode; stamp: string }

export function verifiedMode(held: HeldResult | null, stamp: string): GroupMode | null {
  return held && held.stamp === stamp ? held.mode : null
}

export function shownMode(served: unknown, held: HeldResult | null, stamp: string): GroupMode | null {
  return verifiedMode(held, stamp) ?? (isGroupMode(served) ? served : null)
}

export function postingLocked(pending: boolean, held: HeldResult | null, stamp: string): boolean {
  return pending || verifiedMode(held, stamp) !== null
}
