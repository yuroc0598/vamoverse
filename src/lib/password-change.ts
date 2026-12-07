import { CommandError } from '@/lib/client/api'
import { ACCOUNT_COPY } from '@/lib/format'
import type { SingleFlight } from '@/lib/group-mode'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

export type PasswordField = 'currentPassword' | 'password' | 'confirm'
export interface PasswordForm { currentPassword: string; password: string; confirm: string }
export type PasswordOutcome =
  | { kind: 'busy' }
  | { kind: 'missing' }
  | { kind: 'invalid'; field: PasswordField; message: string }
  | { kind: 'done' }
  | { kind: 'session'; message: string }
  | { kind: 'refused'; field: PasswordField | null; message: string }

export interface PasswordIo {
  setPassword: (input: { password: string; currentPassword: string; chatBoundary: string }) => Promise<unknown>
}

export async function changePassword(flight: SingleFlight, io: PasswordIo, form: PasswordForm, boundary: string | null): Promise<PasswordOutcome> {
  if (!boundary) return { kind: 'missing' }
  if (!flight.begin()) return { kind: 'busy' }
  try {
    if (form.password.length < 8) return { kind: 'invalid', field: 'password', message: ACCOUNT_COPY.passwordTooShort }
    if (form.password !== form.confirm) return { kind: 'invalid', field: 'confirm', message: ACCOUNT_COPY.passwordMismatch }
    await io.setPassword({ password: form.password, currentPassword: form.currentPassword, chatBoundary: boundary })
    return { kind: 'done' }
  } catch (failure) {
    if (failure instanceof CommandError && (failure.status === 401 || failure.reason === 'session_changed' || failure.reason === 'session_expired')) {
      return { kind: 'session', message: PROFILE_FIELD_COPY.session }
    }
    const field = failure instanceof CommandError ? failure.details?.field : null
    const message = failure instanceof Error ? failure.message : 'Something went wrong.'
    const named = field === 'currentPassword' || field === 'password' ? field : failure instanceof CommandError && failure.reason === 'weak_password' ? 'password' : null
    return { kind: 'refused', field: named, message }
  } finally {
    flight.end()
  }
}
