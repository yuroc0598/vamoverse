import { ApiError } from '@/lib/api'
import { AUTH_COPY, AUTH_FLOW_COPY } from '@/lib/format'
import type { SingleFlight } from '@/lib/group-mode'

export type Next = 'setup' | 'done' | 'setPassword'

export type ChooseOutcome =
  | { kind: 'busy' }
  | { kind: 'missing' }
  | { kind: 'invalid'; message: string }
  | { kind: 'done'; next: 'setup' | 'done' }
  | { kind: 'refused'; message: string }
  | { kind: 'again'; message: string }
  | { kind: 'signin' }

export interface ChooseIo {
  set: (input: { password: string; chatBoundary: string }) => Promise<unknown>
  reread: () => Promise<{ userId?: string; next: Next } | null>
}

const refused = (error: unknown): error is ApiError => error instanceof ApiError

const unanswered = (error: unknown): boolean =>
  !refused(error) || error.status === 0 || error.status === 408 || error.status >= 500 || error.reason === 'current_password_required'

const ended = (error: unknown): boolean =>
  refused(error) && (error.status === 401 || error.reason === 'session_changed' || error.reason === 'session_expired')

export async function choosePassword(flight: SingleFlight, io: ChooseIo, password: string, boundary: string | null, expectedUser: string): Promise<ChooseOutcome> {
  if (!boundary || !expectedUser) return { kind: 'missing' }
  if (!flight.begin()) return { kind: 'busy' }
  try {
    if (password.length < 8) return { kind: 'invalid', message: AUTH_FLOW_COPY.passwordShort }
    try {
      const out = (await io.set({ password, chatBoundary: boundary })) as { next?: Next } | null | undefined
      if (out && (out.next === 'setup' || out.next === 'done')) return { kind: 'done', next: out.next }
      return await settled(io, expectedUser)
    } catch (error) {
      if (ended(error)) return { kind: 'signin' }
      if (unanswered(error)) return await settled(io, expectedUser)
      const message = error instanceof Error ? error.message.replace(/^[\w.]+: /, '') : AUTH_FLOW_COPY.fallback
      return { kind: 'refused', message: message || AUTH_COPY.passwordRule }
    }
  } finally {
    flight.end()
  }
}

async function settled(io: ChooseIo, expectedUser: string): Promise<ChooseOutcome> {
  try {
    const actor = await io.reread()
    if (!actor || actor.userId !== expectedUser) return { kind: 'signin' }
    if (actor.next === 'setup' || actor.next === 'done') return { kind: 'done', next: actor.next }
    return { kind: 'again', message: AUTH_FLOW_COPY.fallback }
  } catch (error) {
    if (ended(error)) return { kind: 'signin' }
    return { kind: 'again', message: AUTH_FLOW_COPY.fallback }
  }
}
