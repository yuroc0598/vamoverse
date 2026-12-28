import { call, connect, type Answer, type Operation, type Wish } from '@/lib/api'
import { seed } from './seed'

export interface WebSession {
  cookie: string
  cookieName: string
  boundary: string
  sessionId: string
}

export async function webSession(userId: string, kind = 'web'): Promise<WebSession> {
  const made = (await seed('session', { userId, kind })) as { token: string; cookieName: string; boundary: string; sessionId: string }
  return { cookie: made.token, cookieName: made.cookieName, boundary: made.boundary, sessionId: made.sessionId }
}

const realFetch = globalThis.fetch.bind(globalThis)

interface Init {
  method?: string
  headers?: Record<string, string> | Headers
  body?: string
}

export function pageFetch(cookieHeader: string): typeof fetch {
  const base = process.env.API_URL ?? ''
  return (async (input: string | URL | Request, init?: Init) => {
    let url: string
    const headers = new Headers()
    let method: string | undefined
    let body: string | undefined
    if (typeof input === 'string' || input instanceof URL) {
      url = input.toString()
    } else {
      url = input.url
      input.headers.forEach((value, key) => headers.set(key, value))
      method = input.method
      if (method !== 'GET' && method !== 'HEAD') body = await input.text()
    }
    const given = init?.headers
    if (given) new Headers(given).forEach((value, key) => headers.set(key, value))
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    headers.set('Sec-Fetch-Site', 'same-origin')
    headers.set('cookie', cookieHeader)
    const target = url.startsWith('/') ? `${base}${url}` : url
    return realFetch(target, { method: init?.method ?? method ?? 'POST', headers, body: init?.body ?? body })
  }) as typeof fetch
}

let api: ReturnType<typeof connect> | undefined

export async function postOperation<F extends Operation>(token: string, operation: F, wish: Wish<F>): Promise<Answer<F>> {
  api ??= connect(process.env.API_URL ?? '')
  return call(operation, wish, api, {
    'Content-Type': 'application/json',
    'Sec-Fetch-Site': 'same-origin',
    cookie: `vamo_session=${token}`,
    'Idempotency-Key': crypto.randomUUID(),
  })
}
