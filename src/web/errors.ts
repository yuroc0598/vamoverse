import { ERROR_REASONS } from '@/lib/format'

export type ErrorCode =
  | 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict'
  | 'payment_required' | 'rate_limited' | 'unavailable' | 'invalid_input' | 'internal'

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409,
  payment_required: 402, rate_limited: 429, unavailable: 503, invalid_input: 400, internal: 500,
}

export class AppError extends Error {
  readonly status: number
  constructor(readonly code: ErrorCode, message: string, readonly details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.status = STATUS[code]
  }
}

export class ServerDownError extends AppError {
  constructor() {
    super('unavailable', 'The Vamoverse server is not answering. Try again.')
    this.name = 'ServerDownError'
  }
}

export type Reason = { reason: string } & Record<string, unknown>

export const fail = {
  badRequest: (message: string, details?: unknown) => new AppError('bad_request', message, details),
  unauthorized: (message = 'Please sign in.', details?: Reason) => new AppError('unauthorized', message, details),
  forbidden: (message = "You don't have access to that.", details?: Reason) => new AppError('forbidden', message, details),
  notFound: (what: string) => new AppError('not_found', `${what} not found.`),
  conflict: (message: string, details?: Reason) => new AppError('conflict', message, details),
  paymentRequired: (message: string, details?: Reason) => new AppError('payment_required', message, details),
  rateLimited: (details?: Reason, message?: string) => new AppError('rate_limited', message || (details && ERROR_REASONS[details.reason]) || 'Too many requests. Try again shortly.', details),
  unavailable: (message: string, details?: Reason) => new AppError('unavailable', message, details),
}
