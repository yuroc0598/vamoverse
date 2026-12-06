import type { Failure } from '@/lib/autosave'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'
import { CommandError } from './api'

const REJECTED = new Set([400, 409, 422])
const REFUSED = new Set([403, 404, 429])
const SESSION_REASONS = new Set(['session_changed', 'session_expired'])

export function classifyWrite(error: unknown): Failure {
  if (error instanceof CommandError) {
    if (REJECTED.has(error.status)) return { kind: 'rejected', message: error.message.replace(/^[\w.]+: /, '') || PROFILE_FIELD_COPY.failed }
    if (error.status === 401 || (error.reason !== undefined && SESSION_REASONS.has(error.reason))) return { kind: 'session', message: PROFILE_FIELD_COPY.session }
    if (REFUSED.has(error.status)) return { kind: 'failed', message: PROFILE_FIELD_COPY.failed }
    return { kind: 'unconfirmed', message: PROFILE_FIELD_COPY.unconfirmed }
  }
  return { kind: 'unconfirmed', message: PROFILE_FIELD_COPY.unconfirmed }
}
