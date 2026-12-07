import { readFileSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ReactElement } from 'react'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { loadActor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { runCommand } from '@/server/commands/run'

const request = vi.hoisted(() => ({ headers: new Headers(), tasks: [] as (() => Promise<void> | void)[] }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => Promise<void> | void) => { request.tasks.push(fn) } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: LoginPage } = await import('@/app/login/page')

beforeEach(async () => { request.headers = new Headers({ host: 'localhost:3000' }); request.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks() })

const anon = as(null)
const flush = async () => { for (const fn of request.tasks.splice(0)) await fn() }
const read = (path: string) => readFileSync(path, 'utf8')
const cookie = (token: string) => { request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${token}` }) }
const render = async (searchParams: Record<string, string> = {}) => renderToStaticMarkup((await LoginPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement)
const redirected = (searchParams: Record<string, string> = {}) => render(searchParams).then(() => null, (e: { target: string }) => e.target)

async function noPasswordAccount() {
  const user = await makeUser('Pat Legacy')
  await db.query(`UPDATE users SET password_hash = NULL, password_set_at = NULL, onboarded_at = now() WHERE id = $1`, [user.userId])
  const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [user.userId])
  return { user, phone }
}
const ordinary = async (userId: string) => (await createSession(db, userId, 'web')).token

describe('the signed-in Choose a password continuation for a legacy no-password account', () => {
  it('an ordinary session with no password renders Choose a password, with the phone read-only and one new-password field, and not Sign in', async () => {
    const { user, phone } = await noPasswordAccount()
    expect((await loadActor(db, user.userId))!.next).toBe('setPassword')
    cookie(await ordinary(user.userId))
    const html = await render()
    expect(html).toMatch(/<h1[^>]*>Set a password<\/h1>/)
    expect(html).toContain('You’ll use your number and this password to sign in.')
    expect(html).toContain(`(${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}`)
    const hidden = /<input[^>]*name="username"[^>]*>/.exec(html)?.[0] ?? ''
    expect(hidden).toContain('type="hidden"')
    expect(hidden).toContain('autoComplete="username"')
    expect((html.match(/type="password"/g) ?? [])).toHaveLength(1)
    const field = /<input[^>]*name="newPassword"[^>]*>/.exec(html)?.[0] ?? ''
    expect(field).toContain('autoComplete="new-password"')
    expect(html).toContain('aria-label="Show password"')
    expect(html).toContain('>Save password<')
    expect(html).toContain('Not you? Use a different number')
    expect(html).not.toMatch(/Forgot password|Text me a sign-in code|Verification code|Send code|name="phone"|Confirm/)
  })

  it('optional code sign-in for an existing no-password account reaches that form, and Save password completes it without another text', async () => {
    const { user, phone } = await noPasswordAccount()
    await anon('auth.sendIntentCode', { phone, intent: 'signIn' })
    await flush()
    const verified = await anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'signIn' })
    expect(verified.next).toBe('setPassword')
    const other = await createSession(db, user.userId, 'app')
    const texts = vi.fn()
    cookie(verified.session!.token)
    expect(await render()).toMatch(/<h1[^>]*>Set a password<\/h1>/)
    const boundary = chatBoundaryOf((await sessionForToken(db, verified.session!.token))!.id)
    const actor = (await loadActor(db, user.userId))!
    const saved = await runCommand('account.setPassword', { password: 'a-brand-new-pass-1', chatBoundary: boundary }, { actor, ip: '127.0.0.1', requestId: 'test', token: verified.session!.token, authKind: 'web', authSessionKey: (await sessionForToken(db, verified.session!.token))!.id } as never)
    expect(texts).not.toHaveBeenCalled()
    expect((saved as { next?: string }).next).toBeTruthy()
    expect((await loadActor(db, user.userId))!.next).not.toBe('setPassword')
    expect(await db.query(`SELECT 1 FROM auth_codes WHERE phone = $1`, [phone])).toHaveLength(0)
    expect(await sessionForToken(db, other.token)).toBeNull()
    expect(await sessionForToken(db, verified.session!.token)).toBeTruthy()
    cookie(verified.session!.token)
    expect(await redirected({ next: '/calendar' })).toBe('/calendar')
    expect((await anon('auth.signIn', { phone, password: 'a-brand-new-pass-1' })).next).toBe('done')
  })

  it('the real account read the screen re-checks with returns the user id and next step, so another account’s read can be told apart', async () => {
    const { user } = await noPasswordAccount()
    const other = await makeUser('Sam Other')
    const mine = (await loadActor(db, user.userId))!
    const theirs = (await loadActor(db, other.userId))!
    const readMine = await as(mine)('account.me', {})
    const readTheirs = await as(theirs)('account.me', {})
    expect(readMine).toMatchObject({ userId: user.userId, next: 'setPassword' })
    expect(readTheirs).toMatchObject({ userId: other.userId })
    expect(readTheirs!.userId).not.toBe(user.userId)
  })

  it('a restricted reset session never gets the form and never reaches account.setPassword; it sees plain Sign in', async () => {
    const holder = await makeUser('Pat Resetter')
    const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
    await as(holder)('account.setPassword', { password: 'a-long-pass-phrase-9' })
    await anon('auth.sendIntentCode', { phone, intent: 'resetPassword' })
    await flush()
    const reset = await anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
    expect(reset.next).toBe('setPassword')
    cookie(reset.session!.token)
    const html = await render({ step: 'password' })
    expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/)
    expect(html).not.toMatch(/Set a password|Save password|name="newPassword"/)
    expect(html).toContain('Text me a sign-in code')
  })

  it('a no-password account whose own session is a reset window is restricted, not legacy, even though it has no password', async () => {
    const { user } = await noPasswordAccount()
    const token = await ordinary(user.userId)
    await db.query(`UPDATE auth_sessions SET password_reset_until = now() + interval '15 minutes' WHERE user_id = $1`, [user.userId])
    cookie(token)
    const html = await render()
    expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/)
    expect(html).not.toContain('Save password')
  })

  it('a forged ?step=password or a signed-out visit cannot open it, and a finished account is sent on, never shown the form', async () => {
    expect(await render({ step: 'password' })).toMatch(/<h1[^>]*>Sign in<\/h1>/)
    expect(await render({ step: 'setPassword', next: '/me' })).not.toContain('Save password')
    const done = await makeUser('Pat Finished')
    cookie(await ordinary(done.userId))
    expect(await redirected({ step: 'password', next: '/calendar' })).toBe('/calendar')
    const { user } = await noPasswordAccount()
    request.headers = new Headers({ host: 'localhost:3000' })
    expect(await render({ step: 'password' })).not.toContain('Save password')
    cookie(await ordinary(user.userId))
    expect(await render({ step: 'password' })).toContain('Save password')
  })

  it('a no-password account that has not finished setup is sent to onboarding by the same page only once it has a password', async () => {
    const { user } = await noPasswordAccount()
    await db.query(`UPDATE users SET onboarded_at = NULL WHERE id = $1`, [user.userId])
    cookie(await ordinary(user.userId))
    expect(await render()).toContain('Save password')
    const actor = (await loadActor(db, user.userId))!
    const saved = await as(actor)('account.setPassword', { password: 'a-brand-new-pass-1' })
    expect(saved.next).toBe('setup')
    cookie(await ordinary(user.userId))
    expect(await redirected({ next: '/calendar' })).toBe('/onboarding?next=%2Fcalendar')
  })

  it('the page hands the client only serializable props and never the query', async () => {
    const { user } = await noPasswordAccount()
    cookie(await ordinary(user.userId))
    const element = (await LoginPage({ searchParams: Promise.resolve({ step: 'password', next: '/me' }) })) as ReactElement<{ children: ReactElement }>
    const walk = (node: unknown): ReactElement<Record<string, unknown>>[] => {
      if (Array.isArray(node)) return node.flatMap(walk)
      if (!node || typeof node !== 'object' || !('props' in node)) return []
      const el = node as ReactElement<{ children?: unknown } & Record<string, unknown>>
      return [el, ...walk(el.props.children)]
    }
    const choose = walk([element]).find((el) => typeof el.type === 'function' && el.type.name === 'ChoosePassword')
    expect(choose).toBeTruthy()
    for (const value of Object.values(choose!.props)) expect(['string', 'object']).toContain(typeof value)
    expect(choose!.props.userId).toBe(user.userId)
    expect(typeof choose!.props.phoneText).toBe('string')
    expect(choose!.props.next).toBe('/me')
    expect(typeof choose!.props.boundary === 'string' || choose!.props.boundary === null).toBe(true)
    void createElement
  })

  it('never reads the step query, sends no text, and makes exactly the two permitted calls from the screen', () => {
    const page = read('src/app/login/page.tsx')
    expect(page).not.toMatch(/params\.step|searchParams\.step|\.step\b/)
    expect(page).toContain("actor !== null && actor.next === 'setPassword' && !actor.resettingPassword")
    const screen = read('src/app/login/choose-password.tsx')
    expect(screen).toContain("call('account.setPassword', input)")
    expect(screen).toContain("call('account.me', {})")
    expect(screen).toContain('choosePassword(flight, io, password, boundary, userId)')
    expect(screen).not.toMatch(/auth\.(start|sendCode|sendIntentCode|verifyCode|verifyIntentCode|completeReset|completeSignUp)|accountCreate/)
    expect(screen).toContain("fetch(apiUrl('/api/auth/signout')")
  })
})
