export type ErrorCode =
  | 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict'
  | 'payment_required' | 'rate_limited' | 'unavailable' | 'invalid_input' | 'internal'

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409,
  payment_required: 402, rate_limited: 429, unavailable: 503, invalid_input: 422, internal: 500,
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
