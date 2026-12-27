import { createClient, createConfig, type Client } from '@/api/client'
import type { ErrorAnswer } from '@/api/types.gen'

export type Operation = (options: never) => Promise<unknown>
type Options<F extends Operation> = NonNullable<Parameters<F>[0]>
type Said<F extends Operation> = Exclude<Awaited<ReturnType<F>>, undefined>

type NoNulls<Q> = { [K in keyof Q]: Exclude<Q[K], null> }
type Address<F extends Operation> = Options<F> extends { query: infer Q } ? { query: NoNulls<Q> } : Options<F> extends { query?: infer Q } ? { query?: NoNulls<NonNullable<Q>> } : unknown

export type Wish<F extends Operation> = Pick<Options<F>, Extract<keyof Options<F>, 'path' | 'body'>> & Address<F> & {
  headers?: { 'X-Link-Token'?: string | null; 'X-Page-Session'?: string | null }
} & Pick<RequestInit, 'signal' | 'cache' | 'redirect' | 'referrerPolicy'>
export type Answer<F extends Operation> = [Said<F>] extends [void] ? Record<string, never> : Said<F>
export type Wished<F extends Operation> = Record<string, never> extends Wish<F> ? [wish?: Wish<F>] : [wish: Wish<F>]
export type Asked<F extends Operation> = Options<F> extends { headers: { 'Idempotency-Key': string } } ? [onlyThePersonMaySendThis: never] : Wished<F>

const TROUBLE = 'Something went wrong. Please try again.'

export class ApiError extends Error {
  readonly reason?: string
  constructor(message: string, readonly status: number, readonly code: string, readonly details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiError'
    if (typeof details.reason === 'string') this.reason = details.reason
  }
}

export function problemDetails(answer: unknown): Record<string, unknown> {
  const problem = (answer as Partial<ErrorAnswer> | null)?.error
  const raw = problem as unknown as Record<string, unknown> | null | undefined
  return {
    ...(typeof raw?.reason === 'string' ? { reason: raw.reason } : {}),
    ...(raw?.card !== undefined ? { card: raw.card } : {}),
    ...(problem?.details ?? {}),
  }
}

function toApiError(answer: unknown, response?: Response): ApiError {
  const error = (answer as Partial<ErrorAnswer> | null)?.error
  return new ApiError(error?.message ?? TROUBLE, response?.status ?? 0, error?.code ?? 'unavailable', problemDetails(answer))
}

export function connect(baseUrl: string): Client {
  const client = createClient(createConfig({ baseUrl, credentials: 'include', parseAs: 'json', throwOnError: true }))
  client.interceptors.error.use(toApiError)
  return client
}

export function call<F extends Operation>(operation: F, wish: Wish<F> | undefined, client: Client, headers: Record<string, string>): Promise<Answer<F>> {
  return operation({ ...wish, client, headers: { ...headers, ...wish?.headers } } as never) as Promise<Answer<F>>
}
