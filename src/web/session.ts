import { cache } from 'react'
import { headers } from 'next/headers'
import type { SessionAccount } from '@/api/types.gen'
import type { AssistantScope } from './oauth'
import { apiUrl, internalSecret } from './config'
import { AppError, ServerDownError } from './errors'

export type SessionKind = 'app' | 'web'

export function bearerToken(authorization: string | null): string | undefined {
  const match = authorization?.match(/^Bearer(?:\s+(.*))?$/i)
  return match ? (match[1] ?? '').trim() : undefined
}

export interface Auth { actor: SessionAccount; kind: SessionKind; via: 'cookie' | 'bearer'; authSessionKey: string }

async function internal<T>(path: string, init: { method: string; body?: unknown; cookie?: string }): Promise<T | null> {
  const head = await headers()
  const authorization = head.get('authorization')
  const jar = init.cookie ?? head.get('cookie')
  let response: Response
  try {
    response = await fetch(`${apiUrl()}${path}`, {
      method: init.method,
      headers: {
        'Content-Type': 'application/json',
        'x-vamo-internal-key': internalSecret(),
        'x-request-id': head.get('x-request-id') || crypto.randomUUID(),
        ...(authorization ? { Authorization: authorization } : jar ? { Cookie: jar } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(60000),
    })
  } catch {
    throw new ServerDownError()
  }
  const payload = await response.json().catch(() => null) as { data?: T | null } | null
  if (!response.ok || !payload || !('data' in payload)) throw new AppError('unavailable', 'The Vamoverse server is not answering. Try again.')
  return payload.data ?? null
}

export const resolveAuth = cache(async (): Promise<Auth | null> => internal<Auth>('/api/internal/session', { method: 'GET' }))

export const currentActor = cache(async (): Promise<SessionAccount | null> => (await resolveAuth())?.actor ?? null)

export interface ConsentClient { clientId: string; clientName: string; redirectUris: string[]; scopes: AssistantScope[] }

export type McpRole = 'coach' | 'player' | 'parent' | 'hitter'

export interface ConsentResult { client: ConsentClient; roles: McpRole[]; redirect: string | null }

export function consent(clientId: string, oauthQuery: string | undefined, cookie: string): Promise<ConsentResult | null> {
  return internal<ConsentResult>('/api/internal/oauth/consent', { method: 'POST', body: { clientId, oauthQuery, cookie } })
}

export interface ClientView { clientName: string; redirectUris: string[] }

export function clients(ids: string[]): Promise<Record<string, ClientView | null>> {
  return internal<Record<string, ClientView | null>>('/api/internal/oauth/clients', { method: 'POST', body: { ids } }).then((data) => data ?? {})
}

export interface SimulationPayment { id: string; purpose: string; amountCents: number; processingFeeCents: number; bookingId: string | null }

export interface SimulationGroup { amount: number; fee: number; names: string[] }

export interface SimulationResult { payment: SimulationPayment | null; group: SimulationGroup | null; setupText: string | null; cancelUrl: string | null }

export function simulation(id: string): Promise<SimulationResult | null> {
  return internal<SimulationResult>(`/api/internal/dev/payment/${encodeURIComponent(id)}`, { method: 'GET' })
}
