import { devToolsEnabled } from './config'

const KEEP_MS = 10 * 60_000
const store = globalThis as typeof globalThis & { vamoDevRequests?: Map<string, number[]> }

function calls(): Map<string, number[]> {
  store.vamoDevRequests ??= new Map()
  return store.vamoDevRequests
}

export function noteDevRequest(userId: string): void {
  if (!devToolsEnabled()) return
  const now = Date.now()
  calls().set(userId, [...(calls().get(userId) ?? []).filter((t) => now - t < KEEP_MS), now])
}

export function countDevRequests(userId: string, seconds: number): number {
  const since = Date.now() - seconds * 1000
  return (calls().get(userId) ?? []).filter((t) => t >= since).length
}
