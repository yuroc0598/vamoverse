import { createHash, randomBytes } from 'crypto'
import type { Actor } from '../helpers/factories'
import { seed } from '../helpers/seed'

export const TEST_ORIGIN = 'http://localhost:3000'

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
  headers.set('x-forwarded-for', opts.ip ?? uniqueIp())
  if (opts.cookie) headers.set('cookie', opts.cookie)
  let body: string | undefined
  if (opts.form) {
    headers.set('content-type', 'application/x-www-form-urlencoded')
    body = new URLSearchParams(opts.form).toString()
  } else if (opts.body !== undefined) {
    headers.set('content-type', 'application/json')
    body = JSON.stringify(opts.body)
  }
  const res = await fetch(`${process.env.API_URL ?? ''}/api/oauth${path}`, {
    method: opts.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    body,
  })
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
  const made = (await seed('oauthLogin', { userId: actor.userId })) as { cookie: string }
  return made.cookie
}

export function authorizeQuery(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}
