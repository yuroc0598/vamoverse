import type { Failure } from '@/lib/autosave'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'
import { CommandError } from './api'

const REJECTED = new Set([400, 409, 422])

export function classifyWrite(error: unknown): Failure {
  if (error instanceof CommandError && REJECTED.has(error.status)) {
    return { kind: 'rejected', message: error.message.replace(/^[\w.]+: /, '') || PROFILE_FIELD_COPY.failed }
  }
  return { kind: 'failed', message: PROFILE_FIELD_COPY.failed }
}
