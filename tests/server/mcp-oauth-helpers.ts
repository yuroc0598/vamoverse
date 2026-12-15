import { createHash, randomBytes } from 'crypto'
import { db } from '@/server/db'
import { appUrl } from '@/server/config'
import { OAUTH_BASE_PATH } from '@/server/mcp/oauth/config'
import { getOAuthAuth } from '@/server/mcp/oauth/instance'
import { ensureOAuthUser, createOAuthLoginSession, oauthSessionCookie } from '@/server/mcp/oauth/users'
import type { Actor } from '@/server/modules/users/accounts'

export const TEST_ORIGIN = 'http://localhost:3000'

if (appUrl() !== TEST_ORIGIN) throw new Error(`oauth test helper expects appUrl ${TEST_ORIGIN}`)

let ipCounter = 0
export const uniqueIp = (): string => `203.0.113.${++ipCounter % 250 + 1}`

export interface HandlerResponse {
  status: number
  headers: Headers
  json: unknown
  text: string
}

export async function oauthCall(
  path: string,
  opts: { method?: string; body?: unknown; form?: Record<string, string>; cookie?: string; ip?: string } = {},
): Promise<HandlerResponse> {
  const headers = new Headers()
  const ip = opts.ip ?? uniqueIp()
  headers.set('x-forwarded-for', ip)
  if (opts.cookie) headers.set('cookie', opts.cookie)
  let body: string | undefined
  if (opts.form) {
    headers.set('content-type', 'application/x-www-form-urlencoded')
    body = new URLSearchParams(opts.form).toString()
  } else if (opts.body !== undefined) {
    headers.set('content-type', 'application/json')
    body = JSON.stringify(opts.body)
  }
  const res = await getOAuthAuth().handler(
    new Request(`${TEST_ORIGIN}${OAUTH_BASE_PATH}${path}`, {
      method: opts.method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      body,
    }),
  )
  const text = await res.text()
  let json: unknown = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.status, headers: res.headers, json, text }
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export async function registeredClient(opts: { redirectUri?: string; redirectUris?: string[]; name?: string; ip?: string } = {}) {
  const res = await oauthCall('/oauth2/register', {
    ip: opts.ip,
    body: {
      redirect_uris: opts.redirectUris ?? [opts.redirectUri ?? 'https://client.example.com/callback'],
      client_name: opts.name ?? 'Test Assistant',
      application_type: 'web',
      token_endpoint_auth_method: 'none',
    },
  })
  if (res.status !== 201) throw new Error(`DCR failed (${res.status}): ${res.text}`)
  return (res.json as { client_id: string })?.client_id as string
}

export async function loggedInCookie(actor: Actor): Promise<string> {
  await ensureOAuthUser(db, { id: actor.userId, email: actor.email, name: actor.displayName })
  const session = await createOAuthLoginSession(actor.userId)
  return oauthSessionCookie(session.token)
}

export function authorizeQuery(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}
