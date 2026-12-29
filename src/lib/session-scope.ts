import { AppError } from '@/web/errors'

// Series deny passthrough: a forbidden series.view renders its message as a
// deny page — it must never escape to the error boundary.
export function seriesDenied(error: unknown): string | null {
  return error instanceof AppError && error.code === 'forbidden' ? error.message : null
}

export const SESSION_SCOPE_COPY = {
  viewClass: 'View class',
} as const
