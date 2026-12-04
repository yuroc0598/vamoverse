import { isSessionChanged } from './thread-poll'

export interface Hit { messageId: string; text: string; mentionSpans?: unknown; sentAt: string | Date; sender: { label: string; shownAs: string; mine: boolean } }

export type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'results'; hits: Hit[]; next: string | null; more: 'idle' | 'loading' | 'failed' }
  | { kind: 'failed' }
  | { kind: 'unavailable' }
  | { kind: 'ended' }

export function failurePhase(error: unknown): Phase {
  if (isSessionChanged(error)) return { kind: 'ended' }
  const status = error && typeof error === 'object' ? (error as { status?: unknown }).status : undefined
  if (status === 404 || status === 403) return { kind: 'unavailable' }
  return { kind: 'failed' }
}

export function appendHits(current: Hit[], page: Hit[]): Hit[] {
  const seen = new Set(current.map((h) => h.messageId))
  return [...current, ...page.filter((h) => !seen.has(h.messageId))]
}

export function moreFailed(hits: Hit[], next: string | null, error: unknown): Phase {
  const outcome = failurePhase(error)
  return outcome.kind === 'failed' ? { kind: 'results', hits, next, more: 'failed' } : outcome
}
