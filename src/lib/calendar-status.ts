import { AppError } from '@/server/errors'

export const CALENDAR_STATUS_COPY = {
  loading: 'Loading calendar…',
  loadFailed: 'Couldn’t load the calendar.',
  availabilityFailed: 'Couldn’t load availability.',
  retry: 'Retry',
  nothingBooked: 'Nothing booked.',
} as const

const DENIALS = new Set(['unauthorized', 'forbidden', 'not_found'])

export function mustRethrow(error: unknown): boolean {
  if (error instanceof AppError) return DENIALS.has(error.code)
  const digest = error && typeof error === 'object' ? (error as { digest?: unknown }).digest : undefined
  return typeof digest === 'string' && (digest.startsWith('NEXT_') || digest === 'DYNAMIC_SERVER_USAGE')
}
