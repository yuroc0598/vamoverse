import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ReactElement } from 'react'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { AuthScreen } from '@/app/login/auth-screen'
import { createAuthFlow, type AuthIo } from '@/lib/auth-flow'
import { ApiError } from '@/lib/api'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: LoginPage } = await import('@/app/login/page')

beforeEach(async () => { request.headers = new Headers({ host: 'localhost:3000' }); await resetDb() })

const render = async (searchParams: Record<string, string> = {}) => renderToStaticMarkup((await LoginPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement)
const read = (path: string) => readFileSync(path, 'utf8')
const tag = (html: string, pattern: RegExp) => pattern.exec(html)?.[0] ?? ''

describe('the signed-out Sign in page', () => {
  it('is one page with Phone number, Password, a disabled Emerald Sign in, Forgot password?, one outline code action and a Sign up footer', async () => {
    const html = await render()
    expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/)
    expect(html).toContain('>Phone number<')
    expect(html).toContain('>Password<')
    expect(html).toContain('>+1<')
    expect(html).toContain('>Forgot password?<')
    expect(html).toContain('>Text me a sign-in code<')
    expect(html).toContain('>or<')
    expect(html).toContain('New to Vamoverse?')
    expect(html).toMatch(/<button[^>]*>Sign up<\/button>/)
    const submit = tag(html, /<button[^>]*type="submit"[^>]*>/)
    expect(submit).toContain('disabled')
    expect(submit).toContain('bg-emerald-pearl-emerald-green')
    expect(html.match(/>Sign in<\/button>/g)).toHaveLength(1)
    expect(html).not.toMatch(/Sign in with a code|Use a code instead|Mobile number|Set a password|Confirm new password/)
  })

  it('uses phone and current-password autofill, a phone keypad, a masked password and an accessible show control', async () => {
    const html = await render()
    const phone = tag(html, /<input[^>]*name="phone"[^>]*>/)
    expect(phone).toContain('type="tel"')
    expect(phone).toContain('autoComplete="tel-national"')
    expect(phone).toContain('inputMode="tel"')
    expect(phone).toContain('placeholder="(555) 010-0123"')
    const password = tag(html, /<input[^>]*name="password"[^>]*>/)
    expect(password).toContain('type="password"')
    expect(password).toContain('autoComplete="current-password"')
    expect(html).toMatch(/<button[^>]*aria-label="Show password"[^>]*aria-pressed="false"[^>]*>/)
    expect(html).toMatch(/<label[^>]*>Phone number<\/label>/)
  })

  it('shows no helper text, demo hints, fixed code or test password on the sign-in screen', async () => {
    const html = await render()
    expect(html).not.toMatch(/Dev only|000000|demo|Prototype|one-time code by text/i)
  })

  it('sends someone who is signed in on to their destination or to onboarding, and shows Sign in to a signed-out visitor and Choose a password to a signed-in account with no password', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${token}` })
    const done = await render({ next: '/calendar' }).then(() => null, (e: { target: string }) => e.target)
    expect(done).toBe('/calendar')
    await db.query(`UPDATE users SET onboarded_at = NULL WHERE id = $1`, [maya.userId])
    const setup = await render({ next: '/calendar' }).then(() => null, (e: { target: string }) => e.target)
    expect(setup).toBe('/onboarding?next=%2Fcalendar')
    await db.query(`UPDATE users SET onboarded_at = now(), password_set_at = NULL, password_hash = NULL WHERE id = $1`, [maya.userId])
    const choose = await render({ next: '/calendar' })
    expect(choose).toMatch(/<h1[^>]*>Set a password<\/h1>/)
    expect(choose).not.toMatch(/<h1[^>]*>Sign in<\/h1>/)
  })

  it('opens Chat after signing in when no destination was asked for', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${token}` })
    const done = await render({}).then(() => null, (e: { target: string }) => e.target)
    expect(done).toBe('/messages')
  })

  it('never reads the old ?step=password and does not show a password step for it', async () => {
    const html = await render({ step: 'password' })
    expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/)
    expect(html).not.toContain('Enter your password')
  })

  it('shows no again-notice to a visitor who was never signed in on this device', async () => {
    const html = await render({ next: '/messages' })
    expect(html).not.toContain('Sign in again to open')
  })

  it('tells an ended session to sign in again above the form, naming Chat for a Chat link', async () => {
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=stale-token` })
    const chat = await render({ next: '/messages' })
    expect(chat).toContain('Sign in again to open Chat.')
    expect(chat.indexOf('Sign in again to open Chat.')).toBeLessThan(chat.indexOf('Phone number'))
    const other = await render({ next: '/calendar' })
    expect(other).toContain('Sign in again to open this page.')
  })
})

describe('the wiring', () => {
  it('dispatches only the sign-in, intent-specific send and verify, and the two completions, through the typed adapter', () => {
    const io = read('src/lib/client/auth-io.ts')
    for (const name of ['signIn', 'sendCode', 'verifyCode', 'completeSignUp', 'completePasswordReset']) expect(io, name).toContain(`send(${name},`)
    expect((io.match(/send\(/g) ?? []).length).toBe(5)
    expect(io).not.toMatch(/auth\.(start|sendCode|verifyCode|signIn|sendIntentCode|verifyIntentCode|completeSignUp|completeReset)\b|as unknown|as never|as any/)
    for (const file of ['login-form.tsx', 'auth-screen.tsx']) expect(read(`src/app/login/${file}`), file).not.toMatch(/call\(|auth\.(start|sendCode|verifyCode|signIn)\b/)
    expect(read('src/app/login/login-form.tsx')).toContain('createAuthFlow(authIo)')
  })

  it('loads the next page fresh after every sign-in, because Safari misses taps when the page changes right after typing', () => {
    const form = read('src/app/login/login-form.tsx')
    expect(form).toContain('window.location.replace(to)')
    expect(form).not.toContain('useRouter')
    expect(read('src/app/level/level-step.tsx')).toContain('window.location.replace(next)')
  })

  it('has one accessible code input behind six decorative cells and no confirmation field on reset', () => {
    const form = read('src/app/login/auth-screen.tsx')
    expect(form).toContain('autoComplete="one-time-code"')
    expect(form).toContain('inputMode="numeric"')
    expect(form).toContain('<div className="grid grid-cols-6 gap-2" aria-hidden>')
    expect((form.match(/name="code"/g) ?? [])).toHaveLength(1)
    expect(form).not.toMatch(/confirm/i)
  })

  it('keeps Resend driven by the server time with a plain label when eligible and never sends on its own', () => {
    const form = read('src/app/login/auth-screen.tsx')
    expect(form).toContain('resendLabel(wait)')
    expect(form).toContain('disabled={busy || wait > 0}')
    expect(form).toContain('void flow.resend(Date.now())')
    expect((form.match(/flow\.resend\(/g) ?? [])).toHaveLength(1)
  })
})

const fakeIo = (): AuthIo => ({
  signIn: async () => ({ next: 'done' }),
  sendCode: async () => ({ phone: '+14155550101', phoneText: '(415) 555-0101', expiresAt: new Date(2_000_000).toISOString(), resendAt: new Date(1_030_000).toISOString(), attemptsLeft: 5 }),
  verifyCode: async (_phone, _code, intent) => (intent === 'signUp' ? { kind: 'completion', token: 't' } : intent === 'resetPassword' ? { kind: 'reset', next: 'setPassword' } : { kind: 'session', next: 'done' }),
  completeSignUp: async () => ({ next: 'setup' }),
  completeReset: async () => ({ next: 'done' }),
})
async function screen(intent: 'recover' | 'alternate' | 'signup', until: 'phone' | 'code' | 'details', now = 1_000_000, dev = false) {
  const flow = createAuthFlow(fakeIo())
  flow.go(intent)
  flow.set('phone', '(415) 555-0101')
  if (until !== 'phone') { await flow.submit(); flow.set('code', '123456') }
  if (until === 'details') await flow.submit()
  return renderToStaticMarkup(createElement(AuthScreen, { flow, view: flow.view(), now, dev }))
}
const primaryOf = (html: string) => /<button[^>]*type="submit"[^>]*>([^<]*)<\/button>/.exec(html)?.[1]
const footerOf = (html: string) => /<footer[^>]*>(.*?)<\/footer>/s.exec(html)?.[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('every other screen of the sign-in flow', () => {
  it.each([['recover', 'Reset password'], ['alternate', 'Sign in with a code'], ['signup', 'Sign up']] as const)('%s opens on the same phone field with only Send code and a way back', async (intent, title) => {
    const html = await screen(intent, 'phone')
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`))
    expect(html).toContain('>+1<')
    expect(html).toContain('name="phone"')
    expect(html).not.toContain('name="password"')
    expect(primaryOf(html)).toBe('Send code')
    expect(html).not.toMatch(/Forgot password|Text me a sign-in code|>or</)
    expect(footerOf(html)).toBe(intent === 'signup' ? 'Have an account? Sign in' : 'Back to sign in')
  })

  it.each(['recover', 'alternate', 'signup'] as const)('%s code screen: Enter the code, the challenge destination without a repeated +1, six cells, one input, Verify and continue, Resend and Change number', async (intent) => {
    const html = await screen(intent, 'code')
    expect(html).toMatch(/<h1[^>]*>Enter the code<\/h1>/)
    expect(html).toContain('We texted a code to (415) 555-0101')
    expect(html).not.toMatch(/\+1 ?\(415\)|\+14155550101/)
    expect((html.match(/name="code"/g) ?? [])).toHaveLength(1)
    expect(html).toMatch(/<input[^>]*autoComplete="one-time-code"[^>]*>/)
    expect((html.match(/<span[^>]*h-\[52px\]/g) ?? []).length).toBe(6)
    expect(primaryOf(html)).toBe('Verify and continue')
    expect(html).toContain('>Change number<')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Resend in 0:30<\/button>|<button[^>]*>Resend in 0:30<\/button>/)
    expect(footerOf(html)).toBe(intent === 'signup' ? 'Have an account? Sign in' : 'Back to sign in')
  })

  it('Resend becomes Resend code only once the server time has passed, from the server time and not a client delay', async () => {
    expect(await screen('alternate', 'code', 1_000_000)).toContain('Resend in 0:30')
    expect(await screen('alternate', 'code', 1_029_001)).toContain('Resend in 0:01')
    const eligible = await screen('alternate', 'code', 1_030_000)
    expect(eligible).toContain('>Resend code<')
    expect(/<button[^>]*>Resend code<\/button>/.exec(eligible)?.[0]).not.toContain('disabled=""')
  })

  it('Reset password finishes on one masked New password field with show or hide, no confirmation, and Set new password', async () => {
    const html = await screen('recover', 'details')
    expect(html).toMatch(/<h1[^>]*>New password<\/h1>/)
    expect(html).toContain('>New password<')
    const password = /<input[^>]*name="newPassword"[^>]*>/.exec(html)?.[0] ?? ''
    expect(password).toContain('type="password"')
    expect(password).toContain('autoComplete="new-password"')
    expect((html.match(/type="password"/g) ?? [])).toHaveLength(1)
    expect(html).toContain('aria-label="Show password"')
    expect(html).not.toMatch(/Confirm|name="name"/)
    expect(primaryOf(html)).toBe('Set new password')
  })

  it('Sign up asks for Name and Password together and ends on Create account', async () => {
    const html = await screen('signup', 'details')
    expect(html).toMatch(/<h1[^>]*>Sign up<\/h1>/)
    expect(html).toContain('>Name<')
    expect(html).toContain('>Password<')
    expect(/<input[^>]*name="name"[^>]*>/.exec(html)?.[0]).toContain('autoComplete="name"')
    expect(/<input[^>]*name="newPassword"[^>]*>/.exec(html)?.[0]).toContain('autoComplete="new-password"')
    expect(primaryOf(html)).toBe('Create account')
    expect(html.indexOf('>Name<')).toBeLessThan(html.indexOf('>Password<'))
  })

  it('the development hint appears only on the phone and code screens of the code intents, only when dev is on, and never shows a code', async () => {
    expect(await screen('alternate', 'phone', 1_000_000, true)).toContain('Dev only · use the code from the local test delivery sink.')
    expect(await screen('alternate', 'phone', 1_000_000, false)).not.toContain('Dev only')
    const code = await screen('alternate', 'code', 1_000_000, true)
    expect(code).toContain('Dev only · use the code from the local test delivery sink.')
    expect(code).not.toMatch(/000000/)
    expect(await screen('recover', 'details', 1_000_000, true)).not.toContain('Dev only')
  })
})

type Props = Record<string, unknown>
const functionIn = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (typeof value === 'function') return true
  if (!value || typeof value !== 'object' || seen.has(value) || '$$typeof' in value) return false
  seen.add(value)
  return Object.values(value).some((item) => functionIn(item, seen))
}
async function crossings(node: unknown, client: ReadonlySet<string>, found: string[] = []): Promise<string[]> {
  if (Array.isArray(node)) { for (const child of node) await crossings(child, client, found); return found }
  if (!node || typeof node !== 'object' || !('props' in node)) return found
  const element = node as ReactElement<Props>
  const type = element.type
  const props = element.props ?? {}
  const label = typeof type === 'string' ? `<${type}>` : (type as { name: string }).name
  if (typeof type === 'string' || (typeof type === 'function' && client.has(type.name))) {
    for (const [key, value] of Object.entries(props)) if (key !== 'children' && functionIn(value)) found.push(`${label} receives a function in props.${key}`)
    await crossings(props.children, client, found)
    return found
  }
  if (typeof type === 'function') {
    try { await crossings(await (type as (p: unknown) => unknown)(props), client, found) } catch { await crossings(props.children, client, found) }
  }
  return found
}

describe('what the signed-out Sign in page hands its client components', () => {
  it('is only serializable data, and the check sees a function when one is passed', async () => {
    const client = new Set(['LoginForm', 'AuthScreen'])
    const rendered = await LoginPage({ searchParams: Promise.resolve({ next: '/calendar' }) })
    expect(await crossings(rendered, client)).toEqual([])
    const { LoginForm } = await import('@/app/login/login-form')
    expect(await crossings(createElement(LoginForm, { next: '/', dev: false, onDone: () => undefined } as never), client)).toEqual(['LoginForm receives a function in props.onDone'])
  })

  it('shows a wrong password right under the field, above Forgot password?', async () => {
    const flow = createAuthFlow({ ...fakeIo(), signIn: async () => { throw new ApiError('no', 403, 'forbidden', { reason: 'wrong_password' }) } })
    flow.set('phone', '(415) 555-0101')
    flow.set('password', 'nope')
    await flow.submit()
    const html = renderToStaticMarkup(createElement(AuthScreen, { flow, view: flow.view(), now: 1_000_000, dev: false }))
    expect(html).toContain('That number and password don’t match.')
    expect(html.indexOf('That number and password don’t match.')).toBeLessThan(html.indexOf('Forgot password?'))
  })
})
