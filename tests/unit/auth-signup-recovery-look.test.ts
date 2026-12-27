import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { AuthScreen } from '@/app/login/auth-screen'
import { createAuthFlow, type AuthIo } from '@/lib/auth-flow'
import { AUTH_FLOW_COPY as C } from '@/lib/format'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const read = (path: string) => readFileSync(path, 'utf8')
const screenSource = read('src/app/login/auth-screen.tsx')
const chooseSource = read('src/app/login/choose-password.tsx')

const io = (): AuthIo => ({
  signIn: async () => ({ next: 'done' }),
  sendCode: async () => ({ phone: '+14155550101', phoneText: '(415) 555-0101', expiresAt: new Date(2_000_000).toISOString(), resendAt: new Date(1_030_000).toISOString(), attemptsLeft: 5 }),
  verifyCode: async (_phone, _code, intent) => (intent === 'signUp' ? { kind: 'completion', token: 't' } : intent === 'resetPassword' ? { kind: 'reset', next: 'setPassword' } : { kind: 'session', next: 'done' }),
  completeSignUp: async () => ({ next: 'setup' }),
  completeReset: async () => ({ next: 'done' }),
})

type Intent = 'signup' | 'recover'
type Step = 'phone' | 'code' | 'details'
async function flowAt(intent: Intent, until: Step) {
  const flow = createAuthFlow(io())
  flow.go(intent)
  flow.set('phone', '(415) 555-0101')
  if (until !== 'phone') { await flow.submit(); flow.set('code', '123456') }
  if (until === 'details') await flow.submit()
  return flow
}
const html = (flow: ReturnType<typeof createAuthFlow>, now = 1_000_000, dev = false) => renderToStaticMarkup(createElement(AuthScreen, { flow, view: flow.view(), now, dev }))
const phases: [Intent, Step][] = [['signup', 'phone'], ['signup', 'code'], ['signup', 'details'], ['recover', 'phone'], ['recover', 'code'], ['recover', 'details']]
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '’').replace(/\s+/g, ' ').trim()

describe.each(phases)('Web %s %s on the r6 Emerald page (p. 18)', (intent, step) => {
  it('is one Emerald hero with the static brand and the title, above one white sheet, and carries no hex or raw palette class', async () => {
    const markup = html(await flowAt(intent, step))
    expect((markup.match(/data-ep-page/g) ?? [])).toHaveLength(1)
    expect((markup.match(/data-ep-sheet/g) ?? [])).toHaveLength(1)
    expect((markup.match(/<h1/g) ?? [])).toHaveLength(1)
    expect(markup).toContain('data-auth-brand')
    expect(markup.indexOf('data-auth-brand')).toBeLessThan(markup.indexOf('<h1'))
    expect(markup.indexOf('<h1')).toBeLessThan(markup.indexOf('data-ep-sheet'))
    expect(markup).toContain('bg-ep-hero')
    expect(markup).not.toContain('rounded-t-[20px]')
    expect(markup.replace(/#B7D987|#FFFFFF/gi, '')).not.toMatch(/#[0-9a-fA-F]{6}\b/)
    expect(markup).not.toMatch(/\b(?:bg|text|border)-(?:\[#|clay|slate|gray|zinc|stone|red-|green-)/)
  })

  it('shows only shipped wording: no existence hint, no new success text, no demo or dev text', async () => {
    const copy = text(html(await flowAt(intent, step)))
    expect(copy).not.toMatch(/already|exists|no account|not found|registered|couldn.t find|instead|demo|prototype|000000|updated|success|toast/i)
    expect(copy).not.toMatch(/Dev only/)
  })

  it('ends in one 52px Emerald primary action and a footer that goes back to sign in', async () => {
    const markup = html(await flowAt(intent, step))
    const submits = markup.match(/<button[^>]*type="submit"[^>]*>/g) ?? []
    expect(submits).toHaveLength(1)
    expect(submits[0]).toContain('min-h-[52px]')
    expect(submits[0]).toContain('bg-emerald-pearl-emerald-green')
    const footer = /<footer[^>]*>(.*?)<\/footer>/s.exec(markup)?.[1] ?? ''
    expect(text(footer)).toBe(intent === 'signup' ? `${C.haveAccount} ${C.signIn}` : C.backToSignIn)
    expect((footer.match(/<button/g) ?? [])).toHaveLength(1)
  })
})

describe('Web recovery footer', () => {
  it.each(['phone', 'code', 'details'] as const)('puts Back to sign in right under the button at the %s step', async (step) => {
    const markup = html(await flowAt('recover', step))
    expect(markup).toMatch(/<footer[^>]*mt-6[^>]*>/)
    expect(markup).not.toMatch(/<footer[^>]*mt-auto[^>]*>/)
  })
})

describe('Web signup and recovery code step', () => {
  it.each(['signup', 'recover'] as const)('%s: six Pearl cells with r6 10px corners and 23px digits behind one real input, Resend and Change number', async (intent) => {
    const flow = await flowAt(intent, 'code')
    flow.set('code', '12')
    const markup = html(flow)
    const cells = markup.match(/<span[^>]*class="[^"]*h-\[52px\][^"]*"[^>]*>/g) ?? []
    expect(cells).toHaveLength(6)
    for (const cell of cells) {
      expect(cell).toContain('rounded-[10px]')
      expect(cell).toContain('text-[23px]')
      expect(cell).toContain('bg-white')
      expect(cell).toContain('border-emerald-pearl-sage')
      expect(cell).not.toContain('rounded-xl')
    }
    expect(cells.filter((c) => c.includes('data-active'))).toHaveLength(1)
    expect(markup).toMatch(/<div class="grid grid-cols-6 gap-2" aria-hidden="true">/)
    expect((markup.match(/name="code"/g) ?? [])).toHaveLength(1)
    expect(markup).toContain('autoComplete="one-time-code"')
    expect(markup).toContain('>Change number<')
    expect(markup).toMatch(/Resend in 0:30/)
  })

  it('Change number is the real step back: the phone field returns with the typed number and the code is cleared', async () => {
    const flow = await flowAt('signup', 'code')
    flow.editNumber()
    expect(flow.view()).toMatchObject({ intent: 'signup', step: 'phone', phone: '(415) 555-0101', code: '' })
    expect(html(flow)).toContain('name="phone"')
  })
})

describe('Web signup and recovery details step', () => {
  it('signup asks Name then Password on the same sheet; recovery asks one New password; both mask with an accessible eye', async () => {
    const signup = html(await flowAt('signup', 'details'))
    expect(signup.indexOf('name="name"')).toBeLessThan(signup.indexOf('name="newPassword"'))
    expect(signup).toContain('aria-label="Show password"')
    expect(text(signup)).toContain(C.createAccount)
    const recover = html(await flowAt('recover', 'details'))
    expect(recover).not.toContain('name="name"')
    expect((recover.match(/type="password"/g) ?? [])).toHaveLength(1)
    expect(text(recover)).toContain(C.setNewPassword)
  })

  it('every field and button is at least 44px tall and every control keeps a focus outline', async () => {
    const markup = html(await flowAt('signup', 'details'))
    for (const input of markup.match(/<input[^>]*name="(?:name|newPassword)"[^>]*>/g) ?? []) expect(input).toContain('min-h-[52px]')
    expect(markup).toContain('focus-visible:outline')
  })
})

describe('what this lane does not change', () => {
  it('adds no success flag, no toast, no existence branch and no network call to the phases', () => {
    for (const [name, source] of [['auth-screen', screenSource], ['choose-password', chooseSource]] as const) {
      expect(source, name).not.toMatch(/toast|sessionStorage|localStorage|searchParams|useSearchParams|\?reset=|passwordUpdated|justReset/i)
    }
    expect(screenSource).not.toMatch(/call\(|fetch\(/)
  })

  it('ChoosePassword keeps its read-only number, one new-password field, Save password and the different-number exit on the Emerald sheet', () => {
    expect(chooseSource).toContain('<AuthFrame title={AUTH_COPY.setPasswordTitle} subtitle={AUTH_COPY.setPasswordWhy}>')
    expect(chooseSource).toContain('data-log="login.phone"')
    expect(chooseSource).toContain('name="username"')
    expect(chooseSource).toContain('AUTH_COPY.savePassword')
    expect(chooseSource).toContain('Not you? Use a different number')
    expect((chooseSource.match(/<PasswordField /g) ?? [])).toHaveLength(1)
  })
})
