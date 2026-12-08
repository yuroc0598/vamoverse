import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as auth from '@/server/modules/users/auth'
import { bearerToken } from '@/server/auth/session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { createSession } from '@/server/auth/sessions'
import { authForToken } from '@/server/auth/token-actor'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { ensureActor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/login',
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { POST: command } = await import('@/app/api/commands/[name]/route')
const { POST: devSignIn } = await import('@/app/api/auth/dev/route')
const { POST: devNext } = await import('@/app/api/dev/next/route')
const { POST: devRefreshes } = await import('@/app/api/dev/refreshes/route')
const { POST: devRequests } = await import('@/app/api/dev/requests/route')
const dev = async (route: (req: NextRequest) => Promise<Response>, body: object) =>
  (await route(new NextRequest('http://localhost:3000/api/dev', { method: 'POST', body: JSON.stringify(body) }))).json()

async function call(name: string, headers: Record<string, string>, body: object = {}) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
  request.headers = new Headers(all)
  const req = new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) })
  const res = await command(req, { params: Promise.resolve({ name }) })
  return { status: res.status, body: await res.json() }
}

const appToken = async (userId: string) => (await createSession(db, userId, 'app')).token
const webCookie = async (userId: string) => ({ cookie: `${webCookieName()}=${(await createSession(db, userId, 'web')).token}`, origin: 'http://localhost:3000' })
const expire = (token: string) => db.query(`UPDATE auth_sessions SET access_expires_at = now() - interval '1 second' WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token])

beforeEach(resetDb)

describe('bearer header parsing', () => {
  it('only treats the Bearer scheme as a bearer token', () => {
    expect(bearerToken(null)).toBeUndefined()
    expect(bearerToken('Basic abc')).toBeUndefined()
    expect(bearerToken('Bearer abc.def')).toBe('abc.def')
    expect(bearerToken('bearer   abc ')).toBe('abc')
    expect(bearerToken('Bearer')).toBe('')
    expect(bearerToken('Bearer ')).toBe('')
  })
})

describe('bearer auth', () => {
  it('a phone token and a web cookie both resolve the person', async () => {
    const user = await makeUser('Maya')
    const viaBearer = await call('account.get', { authorization: `Bearer ${await appToken(user.userId)}` })
    const viaCookie = await call('account.get', await webCookie(user.userId))
    expect(viaBearer.status).toBe(200)
    expect(viaBearer.body).toEqual(viaCookie.body)
  })

  it('wins over a cookie for a different user', async () => {
    const maya = await makeUser('Maya')
    const sam = await makeUser('Sam')
    const res = await call('account.me', { authorization: `Bearer ${await appToken(maya.userId)}`, ...(await webCookie(sam.userId)) })
    expect(res.body.data.userId).toBe(maya.userId)
  })

  it('answers 401 on every command, public ones too, when the bearer is invalid or expired, even with a valid cookie', async () => {
    const user = await makeUser('Maya')
    const cookie = await webCookie(user.userId)
    const expired = await appToken(user.userId)
    await expire(expired)
    for (const authorization of ['Bearer nope', `Bearer ${expired}`, `Bearer ${await appToken(user.userId)}x`]) {
      for (const name of ['account.get', 'account.me', 'sessions.view']) {
        const res = await call(name, { authorization, ...cookie })
        expect(res.status).toBe(401)
        expect(res.body.error).toMatchObject({ code: 'unauthorized', details: { reason: 'session_expired' } })
      }
    }
  })

  it('treats an empty bearer as a guest', async () => {
    const user = await makeUser('Maya')
    const cookie = await webCookie(user.userId)
    expect((await call('account.me', { authorization: 'Bearer ', ...cookie })).body).toEqual({ data: null })
    expect((await call('account.get', { authorization: 'Bearer ', ...cookie })).status).toBe(401)
  })

  it('signs out the bearer token when the body has none', async () => {
    const user = await makeUser('Maya')
    const token = await appToken(user.userId)
    const signOut = vi.spyOn(auth, 'signOutSession').mockResolvedValue()
    await call('auth.signOut', { authorization: `Bearer ${token}` })
    expect(signOut).toHaveBeenLastCalledWith(expect.anything(), token, null)
    await call('auth.signOut', { authorization: `Bearer ${token}` }, { token: 'from-body' })
    expect(signOut).toHaveBeenLastCalledWith(expect.anything(), 'from-body', null)
    await call('auth.signOut', { authorization: `Bearer ${token}` }, { token: 'from-body', deviceToken: 'a'.repeat(64) })
    expect(signOut).toHaveBeenLastCalledWith(expect.anything(), 'from-body', 'a'.repeat(64))
    signOut.mockRestore()
  })

  it('ignores non-bearer Authorization headers and falls back to the cookie', async () => {
    const user = await makeUser('Maya')
    const res = await call('account.me', { authorization: 'Basic dXNlcjpwYXNz', ...(await webCookie(user.userId)) })
    expect(res.body.data.userId).toBe(user.userId)
  })
})

describe('the web cookie', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('signing in on the web sets an httpOnly cookie and never puts a token in the response', async () => {
    const maya = await makeUser('Maya')
    await auth.setPassword(db, maya, 'longenough')
    const req = new NextRequest('http://localhost:3000/api/commands/auth.signIn', {
      method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ phone: maya.phone, password: 'longenough' }),
    })
    request.headers = new Headers()
    const res = await command(req, { params: Promise.resolve({ name: 'auth.signIn' }) })
    const body = await res.json()
    expect(body.data.session).toBeNull()
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/^vamo_session=[\w-]{43};/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=lax/i)
    expect(cookie).toMatch(/Max-Age=259(1\d{3}|2000);/)
    expect(JSON.stringify(body)).not.toContain(res.cookies.get('vamo_session')!.value)
    const [row] = await db.query<{ kind: string }>(`SELECT kind FROM auth_sessions`)
    expect(row.kind).toBe('web')
  })

  it('is called __Host-vamo_session and Secure in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const { webCookieOptions } = await import('@/server/auth/web-session')
    expect(webCookieName()).toBe('__Host-vamo_session')
    expect(webCookieOptions()).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
  })

  it('refuses a cookie request from another site, or with no origin, or not sent as JSON; the app’s bearer is unaffected', async () => {
    const maya = await makeUser('Maya')
    const { cookie } = await webCookie(maya.userId)
    for (const headers of [{ cookie, origin: 'https://evil.example' } as Record<string, string>, { cookie }, { cookie, 'sec-fetch-site': 'cross-site' }, { cookie, origin: 'http://localhost:3000', 'content-type': 'text/plain' }]) {
      const res = await call('account.update', headers, { displayName: 'Hacked' })
      expect(res.status).toBe(403)
    }
    expect((await call('account.me', { cookie, 'sec-fetch-site': 'same-origin' })).body.data.userId).toBe(maya.userId)
    expect((await call('account.me', { authorization: `Bearer ${await appToken(maya.userId)}` })).body.data.userId).toBe(maya.userId)
    const { POST: webSignOut } = await import('@/app/api/auth/signout/route')
    const blocked = await webSignOut(new NextRequest('http://localhost:3000/api/auth/signout', { method: 'POST', headers: { host: 'localhost:3000', cookie, origin: 'https://evil.example' } }))
    expect(blocked.status).toBe(403)
    expect((await call('account.me', { cookie, origin: 'http://localhost:3000' })).body.data.userId).toBe(maya.userId)
  })

  it('stays signed in while used: a stale session is pushed out 30 days', async () => {
    const maya = await makeUser('Maya')
    const headers = await webCookie(maya.userId)
    await db.query(`UPDATE auth_sessions SET last_used_at = now() - interval '2 hours', access_expires_at = now() + interval '1 day'`)
    expect((await call('account.me', headers)).body.data.userId).toBe(maya.userId)
    const [row] = await db.query<{ days: number }>(`SELECT round(extract(epoch FROM access_expires_at - now()) / 86400)::int AS days FROM auth_sessions`)
    expect(row.days).toBe(30)
  })
})

describe('dev sign-in', () => {
  it('returns the session as a bearer token alongside the cookie', async () => {
    const req = new NextRequest('http://localhost:3000/api/auth/dev', { method: 'POST', body: JSON.stringify({ email: 'new@example.com', name: 'New' }) })
    const res = await devSignIn(req)
    const body = await res.json()
    expect(body.data).toMatchObject({ ok: true, token: expect.any(String) })
    const cookie = res.cookies.get(webCookieName())!.value
    expect(cookie).not.toBe(body.data.token)
    expect((await call('account.me', { cookie: `${webCookieName()}=${cookie}`, origin: 'http://localhost:3000' })).body.data.email).toBe('new@example.com')
    const me = await call('account.me', { authorization: `Bearer ${body.data.token}` })
    expect(me.body.data).toMatchObject({ email: 'new@example.com', displayName: 'New', phoneVerified: true, next: 'setup' })
    expect(me.body.data.phone).toMatch(/^\+1\d{3}55501\d{2}$/)
  })

  it('verify:false signs in as-is; otherwise old accounts get a verified number and the dev password', async () => {
    const old = await ensureActor(db, { id: 'usr_old', email: 'old@example.com', name: 'Old' })
    await db.query(`UPDATE users SET onboarded_at = now() WHERE id = $1`, [old.userId])
    const asIs = await (await devSignIn(new NextRequest('http://localhost:3000/api/auth/dev', { method: 'POST', body: JSON.stringify({ email: 'old@example.com', verify: false }) }))).json()
    expect((await call('account.me', { authorization: `Bearer ${asIs.data.token}` })).body.data).toMatchObject({ userId: old.userId, phoneVerified: false, next: 'setPassword' })
    await devSignIn(new NextRequest('http://localhost:3000/api/auth/dev', { method: 'POST', body: JSON.stringify({ email: 'old@example.com' }) }))
    const [row] = await db.query<{ phone: string; phone_verified_at: Date | null; password_set_at: Date | null }>(
      `SELECT phone, phone_verified_at, password_set_at FROM users WHERE id = $1`, [old.userId])
    expect(row.phone).toMatch(/^\+1\d{3}55501\d{2}$/)
    expect(row.phone_verified_at).not.toBeNull()
    expect(row.password_set_at).not.toBeNull()
    expect((await db.query(`SELECT tier FROM players WHERE user_id = $1`, [old.userId]))[0]).toEqual({ tier: 'intermediate' })
  })

  it('signs in by phone like a text-code sign-in: the number counts as verified', async () => {
    const req = new NextRequest('http://localhost:3000/api/auth/dev', { method: 'POST', body: JSON.stringify({ phone: '(415) 555-0142', name: 'Phone' }) })
    const body = await (await devSignIn(req)).json()
    const me = await call('account.me', { authorization: `Bearer ${body.data.token}` })
    expect(me.body.data).toMatchObject({ phone: '+14155550142', phoneVerified: true, displayName: 'Phone' })
  })

  it('reports an identity that clashes with another account as identity_conflict (409)', async () => {
    await ensureActor(db, { id: 'usr_owner', email: 'taken@example.com', name: 'Owner' })
    await expect(ensureActor(db, { id: 'usr_other', email: 'taken@example.com', name: 'Other' })).rejects.toMatchObject({ status: 409, details: { reason: 'identity_conflict' } })
  })

  it('needs the x-vamo-dev-key header when VAMO_DEV_KEY is set, checked before the body', async () => {
    const signIn = (headers: Record<string, string>, body: unknown = { email: 'keyed@example.com' }) =>
      devSignIn(new NextRequest('http://localhost:3000/api/auth/dev', { method: 'POST', headers, body: JSON.stringify(body) }))
    vi.stubEnv('VAMO_DEV_KEY', 'k3y-for-this-run')
    try {
      expect((await signIn({})).status).toBe(404)
      expect((await signIn({ 'x-vamo-dev-key': 'wrong' })).status).toBe(404)
      expect((await signIn({ 'x-vamo-dev-key': 'k3y-for-this-run-and-more' })).status).toBe(404)
      expect((await signIn({}, {})).status).toBe(404)
      expect((await signIn({ 'x-vamo-dev-key': 'k3y-for-this-run' }, {})).status).toBe(400)
      const ok = await signIn({ 'x-vamo-dev-key': 'k3y-for-this-run' })
      expect(ok.status).toBe(200)
      expect((await ok.json()).data).toMatchObject({ ok: true, token: expect.any(String) })
    } finally {
      vi.unstubAllEnvs()
    }
    expect((await signIn({})).status).toBe(200)
  })

  it('with no dev key set, only answers requests from this machine', async () => {
    const signIn = (headers: Record<string, string>, url = 'http://localhost:3000/api/auth/dev') =>
      devSignIn(new NextRequest(url, { method: 'POST', headers, body: JSON.stringify({ email: 'lan@example.com' }) }))
    expect((await signIn({ host: '192.168.1.5:3000' }, 'http://192.168.1.5:3000/api/auth/dev')).status).toBe(404)
    expect((await signIn({ host: 'localhost:3000', 'x-forwarded-for': '192.168.1.20' })).status).toBe(404)
    expect((await signIn({ host: 'localhost:3000', 'x-forwarded-for': '127.0.0.1, 10.0.0.8' })).status).toBe(404)
    expect((await signIn({ host: 'localhost:3000', 'x-forwarded-for': '::1' })).status).toBe(200)
    expect((await signIn({ host: '127.0.0.1:3000', 'x-forwarded-for': '127.0.0.1' })).status).toBe(200)
    vi.stubEnv('VAMO_DEV_KEY', 'phone-key')
    try {
      expect((await signIn({ host: '192.168.1.5:3000', 'x-vamo-dev-key': 'phone-key' }, 'http://192.168.1.5:3000/api/auth/dev')).status).toBe(200)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('gives a short-lived token on request, and auth.refresh swaps the refresh token for a new one it counts', async () => {
    const signedIn = await dev(devSignIn, { email: 'short@example.com', name: 'Short', ttlSeconds: 5 })
    expect(signedIn.data).toMatchObject({ ok: true, token: expect.any(String), refreshToken: expect.any(String), expiresAt: expect.any(String) })
    expect(new Date(signedIn.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(5000)
    expect((await call('account.me', { authorization: `Bearer ${signedIn.data.token}` })).status).toBe(200)
    await expire(signedIn.data.token)
    expect((await call('account.me', { authorization: `Bearer ${signedIn.data.token}` })).status).toBe(401)
    expect((await dev(devRefreshes, { email: 'short@example.com' })).data).toEqual({ count: 0 })
    const refreshed = await call('auth.refresh', { authorization: `Bearer ${signedIn.data.token}` }, { refreshToken: signedIn.data.refreshToken })
    expect((await call('account.me', { authorization: `Bearer ${refreshed.body.data.session.token}` })).body.data).toMatchObject({ email: 'short@example.com' })
    expect((await dev(devRefreshes, { email: 'short@example.com' })).data).toEqual({ count: 1 })
  })

  it('puts an account back to needing setup, so the next booking is refused with setup_required', async () => {
    const signedIn = await dev(devSignIn, { email: 'again@example.com', name: 'Again' })
    await call('onboarding.complete', { authorization: `Bearer ${signedIn.data.token}` }, { displayName: 'Again', adult: true, playsTennis: true, level: { tier: 'intermediate' } })
    expect((await call('account.me', { authorization: `Bearer ${signedIn.data.token}` })).body.data.next).toBe('done')
    expect((await dev(devNext, { email: 'again@example.com', next: 'setup' })).data).toEqual({ ok: true, next: 'setup' })
    const refused = await call('family.list', { authorization: `Bearer ${signedIn.data.token}` })
    expect(refused.status).toBe(403)
    expect(refused.body.error.details).toEqual({ reason: 'setup_required' })
  })

  it('counts the commands sent with a person’s token in the last few seconds', async () => {
    const signedIn = await dev(devSignIn, { email: 'counted@example.com', name: 'Counted' })
    for (let i = 0; i < 3; i++) await call('account.me', { authorization: `Bearer ${signedIn.data.token}` })
    await call('account.me', {})
    expect((await dev(devRequests, { email: 'counted@example.com', seconds: 5 })).data).toEqual({ count: 3 })
    vi.useFakeTimers({ now: Date.now() + 6000, toFake: ['Date'] })
    try {
      expect((await dev(devRequests, { email: 'counted@example.com', seconds: 5 })).data).toEqual({ count: 0 })
    } finally {
      vi.useRealTimers()
    }
  })

})

describe('web sign-out bound to a session', () => {
  const signOut = async (headers: Record<string, string>) => {
    const all = { host: 'localhost:3000', origin: 'http://localhost:3000', ...headers }
    request.headers = new Headers(all)
    const { POST } = await import('@/app/api/auth/signout/route')
    return POST(new NextRequest('http://localhost:3000/api/auth/signout', { method: 'POST', headers: all }))
  }
  const sessionFor = async (userId: string) => {
    const { token } = await createSession(db, userId, 'web')
    const found = await authForToken(db, token)
    return { token, cookie: `${webCookieName()}=${token}`, boundary: chatBoundaryOf(found!.authSessionKey) }
  }
  const signedIn = async (cookie: string) => (await call('account.me', { cookie, origin: 'http://localhost:3000' })).body.data?.userId ?? null

  it('revokes the session whose boundary it carries', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    expect((await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': a.boundary })).status).toBe(200)
    expect(await signedIn(a.cookie)).toBeNull()
  })

  it('refuses another session’s boundary and leaves the signed-in session alone', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    const b = await sessionFor(maya.userId)
    const res = await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': b.boundary })
    expect(res.status).toBe(401)
    expect((await res.json()).error.details).toMatchObject({ reason: 'session_changed' })
    expect(await signedIn(a.cookie)).toBe(maya.userId)
    expect(await signedIn(b.cookie)).toBe(maya.userId)
  })

  it('refuses a boundary from another account’s session', async () => {
    const maya = await makeUser('Maya')
    const lee = await makeUser('Lee')
    const a = await sessionFor(maya.userId)
    const l = await sessionFor(lee.userId)
    expect((await signOut({ cookie: l.cookie, 'x-vamo-session-boundary': a.boundary })).status).toBe(401)
    expect(await signedIn(l.cookie)).toBe(lee.userId)
  })

  it('a bound sign-out never clears the browser cookie, so a late response cannot sign out a replacement session', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    const res = await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': a.boundary })
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.cookies.get(webCookieName())).toBeUndefined()
  })

  it('a bound request with no session cookie has nothing to revoke: it succeeds and clears nothing', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    const res = await signOut({ 'x-vamo-session-boundary': a.boundary })
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(await signedIn(a.cookie)).toBe(maya.userId)
  })

  it('the unbound route keeps clearing the cookie', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    const res = await signOut({ cookie: a.cookie })
    expect(res.cookies.get(webCookieName())).toMatchObject({ value: '' })
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('binds to the request cookie, not to a bearer sent alongside it', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    const b = await sessionFor(maya.userId)
    const bearer = `Bearer ${b.token}`
    const refused = await signOut({ cookie: a.cookie, authorization: bearer, 'x-vamo-session-boundary': b.boundary })
    expect(refused.status).toBe(401)
    expect(await signedIn(a.cookie)).toBe(maya.userId)
    const allowed = await signOut({ cookie: a.cookie, authorization: bearer, 'x-vamo-session-boundary': a.boundary })
    expect(allowed.status).toBe(200)
    expect(await signedIn(a.cookie)).toBeNull()
    expect(await signedIn(b.cookie)).toBe(maya.userId)
  })

  it('the sign-in page renders its form for the revoked cookie instead of redirecting', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': a.boundary })
    request.headers = new Headers({ host: 'localhost:3000', cookie: a.cookie })
    const { default: LoginPage } = await import('@/app/login/page')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next: '/settings/profile' }) }))
    expect(html).toContain('<form')
  })

  it('after a bound sign-out the request resolves to no signed-in user, so the sign-in page is reachable, and a replacement cookie is unaffected', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': a.boundary })
    request.headers = new Headers({ host: 'localhost:3000', cookie: a.cookie })
    const { resolveAuth } = await import('@/server/auth/session')
    expect(await resolveAuth()).toBeNull()
    const b = await sessionFor(maya.userId)
    request.headers = new Headers({ host: 'localhost:3000', cookie: b.cookie })
    expect((await resolveAuth())?.actor.userId).toBe(maya.userId)
  })

  it('without a boundary it signs out as before', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    expect((await signOut({ cookie: a.cookie })).status).toBe(200)
    expect(await signedIn(a.cookie)).toBeNull()
  })

  it('a session that already lapsed signs out nothing and still succeeds with a boundary', async () => {
    const maya = await makeUser('Maya')
    const a = await sessionFor(maya.userId)
    await expire(a.cookie.split('=')[1])
    expect((await signOut({ cookie: a.cookie, 'x-vamo-session-boundary': a.boundary })).status).toBe(200)
  })
})
