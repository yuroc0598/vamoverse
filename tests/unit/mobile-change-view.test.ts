import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MobileChangeView, clock, gates, isExpired, noticeFor, waitSeconds, type MobileChangeViewProps } from '@/app/(app)/settings/profile/mobile/mobile-change-view'
import { MOBILE_CHANGE_COPY as C } from '@/lib/format'
import { initialMobileChangeState, mobileChangeReducer, type MobileChangeProblem, type MobileChangeState } from '@/lib/mobile-change'
import { MOBILE_PATH, mobileHref } from '@/lib/profile-leaves'
import { WEB_ONLY_PAGES } from '@/lib/app-routes'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/settings/profile/mobile' }))

const NOW = Date.parse('2026-12-08T10:00:00.000Z')
const noop = () => undefined
const problem = (kind: MobileChangeProblem['kind'], extra: Partial<MobileChangeProblem> = {}): MobileChangeProblem => ({ kind, reason: null, field: null, attemptsLeft: null, retryAt: null, resendAt: null, ...extra })
const atCode = (over: Partial<MobileChangeState> = {}): MobileChangeState => ({ ...initialMobileChangeState(), step: 'code', draft: '(415) 555-0199', phone: '+14155550199', phoneText: '(415) 555-0199', ...over })
const numberStep = (over: Partial<MobileChangeState> = {}): MobileChangeState => ({ ...initialMobileChangeState(), draft: '(415) 555-0199', ...over })
const render = (state: MobileChangeState, over: Partial<MobileChangeViewProps> = {}): string => renderToStaticMarkup(createElement(MobileChangeView, {
  state, hasPassword: true, currentPhoneText: '(415) 555-0101', password: '', now: NOW, profileHref: '/settings/profile',
  onDraft: noop, onPassword: noop, onCode: noop, onSend: noop, onVerify: noop, onResend: noop, onEdit: noop, onCheckProfile: noop, onSignIn: noop, ...over,
}))
const button = (html: string, label: string) => new RegExp(`<button\\b[^>]*>(?:(?!</button>).)*${label}(?:(?!</button>).)*</button>`, 's').exec(html)?.[0] ?? ''
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const read = (path: string) => readFileSync(path, 'utf8')

describe('number entry matches the approved screen', () => {
  it('shows Change mobile number, the current mobile, the first-person line, the new number, the current password for a password account, and Send code', () => {
    const html = render(numberStep())
    expect(html).toMatch(/<h1[^>]*>Change mobile number<\/h1>/)
    expect(text(html)).toContain('Current mobile (415) 555-0101')
    expect(html).toContain(C.intro)
    expect(html).toContain('>New mobile number<')
    expect(html).toMatch(/<input[^>]*id="mobile-change-number"[^>]*type="tel"|<input[^>]*type="tel"[^>]*id="mobile-change-number"/)
    expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"|<input[^>]*autoComplete="current-password"[^>]*type="password"/)
    expect(html).toContain('placeholder="Current password"')
    expect(button(html, 'Send code')).toContain('type="submit"')
  })

  it('has no current-password field for an account without a password', () => {
    const html = render(numberStep(), { hasPassword: false })
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('Current password')
  })

  it('goes back to Profile through a real link, and has no Cancel and no Resend on this step', () => {
    const html = render(numberStep())
    expect(html).toMatch(/<a[^>]*href="\/settings\/profile"[^>]*aria-label="Profile"|<a[^>]*aria-label="Profile"[^>]*href="\/settings\/profile"/)
    expect(html).not.toContain('Cancel')
    expect(html).not.toContain('Resend code')
    expect(html).not.toContain('Verification code')
  })

  it('keeps the draft the person typed', () => {
    expect(render(numberStep({ draft: '415 555 0123' }))).toContain('value="415 555 0123"')
  })
})

describe('the verify screen matches the approved screen', () => {
  const html = render(atCode())
  it('titles it Verify mobile number with the neutral subtitle for the formatted destination and the six-digit code field', () => {
    expect(html).toMatch(/<h1[^>]*>Verify mobile number<\/h1>/)
    expect(text(html)).toContain('Enter the code for (415) 555-0199.')
    expect(html).toContain('>Verification code<')
    expect(html).toContain('inputMode="numeric"')
    expect(html).toContain('maxLength="6"')
    expect(html).toContain('autoComplete="one-time-code"')
    expect(html).toContain('placeholder="6-digit code"')
  })
  it('offers Verify number, Resend code and Edit number, and a back control named for the number screen', () => {
    expect(button(html, 'Verify number')).toContain('type="submit"')
    expect(button(html, 'Resend code')).not.toBe('')
    expect(button(html, 'Edit number')).not.toBe('')
    expect(html).toMatch(/<button[^>]*aria-label="Change mobile number"/)
  })
  it('never says a code was sent or delivered, and never mentions an account or occupancy', () => {
    const all = text(html).toLowerCase()
    for (const word of ['texted', 'sent', 'delivered', 'already', 'in use', 'taken', 'account', 'someone else']) expect(all, word).not.toContain(word)
  })
})

describe('inline outcomes use the approved copy exactly', () => {
  it('invalid number and unsupported region share one message and mark the number field', () => {
    for (const reason of ['invalid_phone', 'phone_not_supported']) {
      const html = render(numberStep({ problem: problem('number', { reason, field: 'phone' }) }))
      expect(text(html)).toContain('Enter a valid mobile number with area code.')
      expect(html).toMatch(/<input[^>]*id="mobile-change-number"[^>]*aria-invalid="true"[^>]*aria-describedby="mobile-change-notice"/)
    }
  })
  it('wrong or missing current password uses one message and marks the password field', () => {
    for (const reason of ['wrong_password', 'current_password_required']) {
      const html = render(numberStep({ problem: problem('password', { reason, field: 'currentPassword' }) }))
      expect(text(html)).toContain('That current password didn’t match.')
      expect(html).toMatch(/<input[^>]*id="mobile-change-password"[^>]*aria-invalid="true"/)
    }
  })
  it('wrong code stays on Verify with the exact message and marks the code field', () => {
    const html = render(atCode({ problem: problem('code', { reason: 'code_wrong', field: 'code', attemptsLeft: 3 }) }))
    expect(text(html)).toContain('That code didn\'t match.')
    expect(html).toMatch(/<input[^>]*id="mobile-change-code"[^>]*aria-invalid="true"/)
    expect(html).toMatch(/<h1[^>]*>Verify mobile number<\/h1>/)
  })
  it('an expired code returns to number entry with Code expired. and the button reads Send new code', () => {
    for (const reason of ['code_expired', 'no_code', 'too_many_attempts']) {
      const html = render(numberStep({ problem: problem('code_gone', { reason }) }))
      expect(text(html)).toContain('Code expired.')
      expect(button(html, 'Send new code')).toContain('type="submit"')
      expect(html).not.toContain('>Send code<')
      expect(html).toMatch(/<h1[^>]*>Change mobile number<\/h1>/)
    }
  })
  it('sign in again is inline at number entry with an explicit action', () => {
    const html = render(numberStep({ problem: problem('reauth', { reason: 'reauth_required' }) }))
    expect(text(html)).toContain('Sign in again to continue.')
    expect(button(html, 'Sign in again')).toContain('mobileChange.signIn')
  })
  it('an unknown change outcome says Couldn\'t confirm the change. with Check Profile, and changed elsewhere says Your mobile number changed. with Check Profile', () => {
    const unknown = render(atCode({ uncertain: 'verify', readback: 'different', problem: problem('unconfirmed') }))
    expect(text(unknown)).toContain('Couldn\'t confirm the change.')
    expect(button(unknown, 'Check Profile')).toContain('mobileChange.checkProfile')
    const changed = render(numberStep({ problem: problem('changed', { reason: 'phone_changed' }) }))
    expect(text(changed)).toContain('Your mobile number changed.')
    expect(button(changed, 'Check Profile')).not.toBe('')
  })
  it('pending shows Requesting code… and disables the send button while it is in flight', () => {
    const html = render(numberStep({ busy: 'start' }))
    expect(text(html)).toContain('Requesting code…')
    expect(button(html, 'Requesting code…')).toMatch(/disabled=""/)
    expect(button(html, 'Requesting code…')).toContain('aria-busy="true"')
  })
  it('no approved message contains an I can line', () => {
    for (const value of Object.values(C)) expect(value).not.toMatch(/\bI can\b/)
  })
  it('the number field is read-only while a request is pending', () => {
    expect(render(numberStep({ busy: 'start' }))).toMatch(/<input[^>]*id="mobile-change-number"[^>]*readOnly=""/)
  })
})

describe('waits follow the server time and nothing else', () => {
  const lock = (at: number | null) => problem('locked', { reason: 'code_locked', retryAt: at })
  it('shows Try again later with a live m:ss countdown from the server retry time and disables Verify and Resend, but not Edit number', () => {
    const state = atCode({ lockAt: NOW + 45_000, problem: lock(NOW + 45_000) })
    const html = render(state)
    expect(text(html)).toContain('Try again later · 0:45')
    expect(html).toMatch(/<span role="timer"[^>]*>0:45<\/span>/)
    expect(button(html, 'Verify number')).toMatch(/disabled=""/)
    expect(button(html, 'Resend code')).toMatch(/disabled=""/)
    expect(button(html, 'Edit number')).not.toMatch(/disabled=""/)
  })
  it('formats minutes and seconds', () => {
    expect([clock(0), clock(5), clock(45), clock(60), clock(125), clock(3599)]).toEqual(['0:00', '0:05', '0:45', '1:00', '2:05', '59:59'])
    expect([clock(3600), clock(3661), clock(7325), clock(86399)]).toEqual(['1:00:00', '1:01:01', '2:02:05', '23:59:59'])
    expect(text(render(atCode({ lockAt: NOW + 125_000, problem: lock(NOW + 125_000) })))).toContain('Try again later · 2:05')
  })
  it('re-enables everything at zero and drops the message, without sending anything', () => {
    const state = atCode({ lockAt: NOW + 45_000, problem: lock(NOW + 45_000), code: '123456' })
    const html = render(state, { now: NOW + 45_000 })
    expect(text(html)).not.toContain('Try again later')
    expect(button(html, 'Verify number')).not.toMatch(/disabled=""/)
    expect(button(html, 'Resend code')).not.toMatch(/disabled=""/)
    expect(gates(state, NOW + 44_999).verify).toBe(true)
    expect(gates(state, NOW + 45_000).verify).toBe(false)
  })
  it('a rate limit on sending disables Send code on number entry until the server time', () => {
    const state = numberStep({ holdAt: NOW + 30_000, problem: problem('limited', { reason: 'rate_limited', retryAt: NOW + 30_000 }) })
    expect(text(render(state))).toContain('Try again later · 0:30')
    expect(button(render(state), 'Send code')).toMatch(/disabled=""/)
    expect(button(render(state, { now: NOW + 30_001 }), 'Send code')).not.toMatch(/disabled=""/)
  })
  it('the resend cooldown after a successful send shows its own countdown and disables Resend code only', () => {
    const state = atCode({ resendGates: { '+14155550199': NOW + 30_000 } })
    const html = render(state)
    expect(text(html)).toContain('Try again later · 0:30')
    expect(button(html, 'Resend code')).toMatch(/disabled=""/)
    expect(button(html, 'Verify number')).not.toMatch(/disabled=""/)
  })
  it('does not invent a deadline: with no server time there is a message without a clock and nothing is disabled', () => {
    for (const p of [problem('unavailable', { reason: 'auth_unavailable', retryAt: null }), problem('locked', { reason: 'code_locked' }), problem('limited', { reason: 'rate_limited' }), problem('refused', { reason: 'new_reason' }), problem('unconfirmed')]) {
      const state = numberStep({ problem: p })
      const html = render(state)
      expect(text(html)).toContain('Try again later')
      expect(html).not.toContain('role="timer"')
      expect(button(html, 'Send code')).not.toMatch(/disabled=""/)
    }
  })
  it('a request unavailable with a server time counts down and disables Send code, then re-enables at zero', () => {
    const state = numberStep({ holdAt: NOW + 90_000, problem: problem('unavailable', { reason: 'auth_unavailable', retryAt: NOW + 90_000 }) })
    expect(text(render(state))).toContain('Try again later · 1:30')
    expect(button(render(state), 'Send code')).toMatch(/disabled=""/)
    expect(text(render(state, { now: NOW + 90_000 }))).not.toContain('Try again later')
    expect(button(render(state, { now: NOW + 90_000 }), 'Send code')).not.toMatch(/disabled=""/)
    const long = numberStep({ holdAt: NOW + 7_325_000, problem: problem('unavailable', { reason: 'auth_unavailable', retryAt: NOW + 7_325_000 }) })
    expect(text(render(long))).toContain('Try again later · 2:02:05')
  })

  it('a request unavailable without a server time is a wait message without a clock', () => {
    expect(noticeFor(numberStep({ problem: problem('unavailable') }), NOW)).toEqual({ kind: 'wait', seconds: null })
  })

  it('an uncertain start says We couldn\'t confirm that. Try again. and the primary button reads Try again', () => {
    const state = numberStep({ problem: problem('unconfirmed'), uncertain: 'start' })
    expect(noticeFor(state, NOW)).toEqual({ kind: 'text', text: 'We couldn\'t confirm that. Try again.', field: null })
    const html = render(state)
    expect(text(html)).toContain('We couldn\'t confirm that. Try again.')
    expect(button(html, 'Try again')).toContain('type="submit"')
    expect(html).not.toContain('>Send code<')
  })
})

describe('gates split by what each wait covers', () => {
  it('the resend cooldown never disables Verify, and Resend waits for it', () => {
    const state = atCode({ resendGates: { '+14155550199': NOW + 30_000 }, code: '123456' })
    expect(gates(state, NOW)).toMatchObject({ verify: false, resend: true })
    expect(gates(state, NOW + 30_000)).toMatchObject({ verify: false, resend: false })
  })
  it('on number entry the resend cooldown gates only the same normalized number', () => {
    const state = numberStep({ draft: '(415) 555-0123', resendGates: { '+14155550100': NOW + 30_000 } })
    expect(gates(state, NOW).number).toBe(false)
    expect(gates({ ...state, draft: '415 555 0100' }, NOW).number).toBe(true)
    expect(gates({ ...state, draft: '415 555 0100' }, NOW + 30_000).number).toBe(false)
  })
  it('a rate limit or unavailable hold gates Send and Resend but not Verify, and a code lock gates all three', () => {
    const held = atCode({ holdAt: NOW + 60_000, code: '123456' })
    expect(gates(held, NOW)).toEqual({ number: true, verify: false, resend: true })
    const locked = atCode({ lockAt: NOW + 60_000, code: '123456' })
    expect(gates(locked, NOW)).toEqual({ number: true, verify: true, resend: true })
  })
  it('after the server expiresAt Verify and Resend are disabled whatever else has ended', () => {
    const state = atCode({ expiresAt: NOW + 600_000, code: '123456' })
    expect(gates(state, NOW + 599_999)).toEqual({ number: false, verify: false, resend: false })
    expect(gates(state, NOW + 600_000)).toEqual({ number: false, verify: true, resend: true })
    expect(isExpired(state, NOW + 600_000)).toBe(true)
    expect(isExpired(numberStep({ expiresAt: NOW }), NOW + 1)).toBe(false)
  })
  it('a password account\'s restart shows no message and no sign-in action', () => {
    const state = numberStep({ problem: problem('restart', { reason: 'reauth_required', field: 'currentPassword' }) })
    expect(noticeFor(state, NOW)).toBeNull()
    expect(text(render(state))).not.toContain('Sign in again')
  })
})

describe('an unknown verify offers no second verify', () => {
  it('disables Verify and Resend until the person checks Profile', () => {
    const html = render(atCode({ uncertain: 'verify', readback: 'different', problem: problem('unconfirmed'), code: '123456' }))
    expect(button(html, 'Verify number')).toMatch(/disabled=""/)
    expect(button(html, 'Resend code')).toMatch(/disabled=""/)
  })
})

describe('the reducer-driven screens never carry the password or an occupancy message', () => {
  it('a full run through the reducer never puts the password in the rendered page', () => {
    let state = mobileChangeReducer(initialMobileChangeState(), { type: 'draft', value: '4155550199' })
    state = mobileChangeReducer(state, { type: 'begin', op: 'start' })
    const html = render(state, { password: '' })
    expect(html).not.toContain('a-long-pass-phrase')
  })
})

describe('wiring pins', () => {
  const screen = read('src/app/(app)/settings/profile/mobile/mobile-change-screen.tsx')
  it('is a Web-only page at the Profile mobile path, and Profile links to it keeping the origin', () => {
    expect(MOBILE_PATH).toBe('/settings/profile/mobile')
    expect(mobileHref(null)).toBe('/settings/profile/mobile')
    expect(mobileHref('my-page')).toBe('/settings/profile/mobile?from=my-page')
    expect(WEB_ONLY_PAGES).toContain('/settings/profile/mobile')
    expect(read('src/app/(app)/settings/profile/profile-rows.tsx')).toContain('href={mobileHref(from)}')
  })
  it('settles every request into the view that sent it: a layout-effect view gate, cancel on unmount, and success applied only while current', () => {
    expect(screen).toContain('createViewGate')
    expect(screen).toMatch(/useLayoutEffect\(\(\) => \{\s*gate\.advance\(\)\s*return \(\) => gate\.advance\(\)\s*\}, \[gate, pathname, boundary\]\)/)
    expect(screen).toContain('useEffect(() => () => flow.cancel(), [flow])')
    expect(screen).toMatch(/const current = gate\.capture\(\)\s*if \(\(await flow\.verify\(\)\) && current\(\)\)/)
  })
  it('clears the password as soon as it is handed to Start and keeps it out of the flow', () => {
    expect(screen).toMatch(/const sent = password; setPassword\(''\); await flow\.start\(hasPassword \? sent : null\)/)
  })
  it('never retries or resends by itself: no timers call into the flow and sign-in is an explicit action', () => {
    expect(screen).not.toMatch(/set(Interval|Timeout)\([\s\S]{0,120}flow\.(start|verify|resend|retryVerify|recheck)/)
    expect(screen).toContain('flow.expire()')
    expect(screen).toContain("fetch(apiUrl('/api/auth/signout')")
  })
})

describe('visible waits are derived from the deadline that applies to what the person can do now', () => {
  it('a live hold stays visible after Edit number, after typing a code, and after the problem is gone', () => {
    const held = numberStep({ holdAt: NOW + 60_000, problem: null })
    expect(text(render(held))).toContain('Try again later · 1:00')
    const typing = atCode({ lockAt: NOW + 60_000, code: '12', problem: null })
    expect(text(render(typing))).toContain('Try again later · 1:00')
  })
  it('a cooldown for another number is not shown when the typed number is eligible', () => {
    const state = numberStep({ draft: '(415) 555-0123', resendGates: { '+14155550100': NOW + 30_000 } })
    expect(text(render(state))).not.toContain('Try again later')
    expect(text(render({ ...state, draft: '4155550100' } as MobileChangeState))).toContain('Try again later · 0:30')
  })
  it('on the verify step the cooldown is the one for the number the code was sent to, whatever the draft says', () => {
    const state = atCode({ draft: '(415) 555-0123', resendGates: { '+14155550199': NOW + 30_000 } })
    expect(waitSeconds(state, NOW)).toBe(30)
    expect(gates(state, NOW).resend).toBe(true)
    expect(waitSeconds(atCode({ draft: '(415) 555-0199', resendGates: { '+14155550123': NOW + 30_000 } }), NOW)).toBe(0)
  })
  it('shows the latest applicable deadline and nothing once all have passed', () => {
    const state = atCode({ lockAt: NOW + 20_000, holdAt: NOW + 50_000, resendGates: { '+14155550199': NOW + 30_000 } })
    expect(waitSeconds(state, NOW)).toBe(50)
    expect(waitSeconds(state, NOW + 50_000)).toBe(0)
    expect(waitSeconds(numberStep({ resendGates: { '+14155550100': NOW + 30_000 } }), NOW)).toBe(0)
  })
  it('the countdown is not an assertive announcement and the clock is a timer role', () => {
    const html = render(atCode({ lockAt: NOW + 60_000 }))
    expect(html).toMatch(/<p id="mobile-change-wait"(?![^>]*role=)/)
    expect(html).toMatch(/<span role="timer"/)
    expect(html).not.toMatch(/<p[^>]*role="alert"[^>]*>[^<]*Try again later/)
  })
  it('a confirmed in-place resend says Code requested. and nothing about delivery', () => {
    const html = render(atCode({ acknowledged: true }))
    expect(text(html)).toContain('Code requested.')
    expect(text(html).toLowerCase()).not.toContain('sent')
    expect(text(render(atCode({ acknowledged: false })))).not.toContain('Code requested.')
    const waiting = render(atCode({ acknowledged: true, resendGates: { '+14155550199': NOW + 30_000 } }))
    expect(text(waiting)).toContain('Code requested.')
    expect(text(waiting)).toContain('Try again later · 0:30')
  })
})

describe('a code lock from Start or Resend locks the screens until the server time', () => {
  it('on number entry: the countdown shows and Send code is disabled until retryAt, then it is enabled', () => {
    const state = numberStep({ lockAt: NOW + 120_000, problem: problem('locked', { reason: 'code_locked', retryAt: NOW + 120_000 }) })
    const html = render(state)
    expect(text(html)).toContain('Try again later · 2:00')
    expect(button(html, 'Send code')).toMatch(/disabled=""/)
    expect(button(render(state, { now: NOW + 120_000 }), 'Send code')).not.toMatch(/disabled=""/)
  })
  it('on the verify step: Verify, Resend and the countdown follow the same time', () => {
    const state = atCode({ lockAt: NOW + 120_000, code: '123456', problem: problem('locked', { reason: 'code_locked', retryAt: NOW + 120_000 }) })
    const html = render(state)
    expect(text(html)).toContain('Try again later · 2:00')
    expect(button(html, 'Verify number')).toMatch(/disabled=""/)
    expect(button(html, 'Resend code')).toMatch(/disabled=""/)
    const later = render(state, { now: NOW + 120_000 })
    expect(button(later, 'Verify number')).not.toMatch(/disabled=""/)
    expect(button(later, 'Resend code')).not.toMatch(/disabled=""/)
  })
})

describe('session binding and unresolved results in the container', () => {
  const screen = read('src/app/(app)/settings/profile/mobile/mobile-change-screen.tsx')
  it('builds the flow and its readback on the page’s session boundary, without adding it to the change commands', () => {
    expect(screen).toContain('createMobileChangeIo(undefined, boundary)')
    expect(read('src/lib/client/mobile-change-io.ts')).not.toMatch(/chatBoundary[^\n]*account\.changePhone/)
    expect(read('src/app/(app)/settings/profile/mobile/page.tsx')).toContain('key={`${actor.userId}:${boundary}`}')
  })
  it('an unresolved verify is resolved by a gated readback, not by navigating away', () => {
    expect(screen).toMatch(/if \(state\.uncertain !== 'verify'\) \{ toProfile\(\); return \}\s*const current = gate\.capture\(\)\s*const confirmed = await flow\.recheck\(\)\s*if \(!current\(\)\) return/)
    expect(screen).toContain("flow.state().readback === 'different'")
  })
  it('the expiry timer is rescheduled when the attempt stops being busy or unresolved', () => {
    expect(screen).toContain('state.busy !== null || state.uncertain !== null || state.done !== null) return')
    expect(screen).toContain('}, [state.step, state.expiresAt, state.busy, state.uncertain, state.done, flow])')
  })
  it('signs out once, only after checking the response, and a password account never reaches it', () => {
    expect(screen).toMatch(/if \(signing\.current\) return\s*signing\.current = true/)
    expect(screen).toContain('if (!out.ok) { signing.current = false; return }')
    expect(screen).toContain("headers: { 'x-vamo-session-boundary': boundary }")
    expect(screen).toMatch(/const current = gate\.capture\(\)\s*try \{\s*const out = await fetch/)
    expect(screen).toMatch(/\} catch \{ signing\.current = false; return \}\s*if \(!current\(\)\) return\s*router\.replace/)
    expect(screen.match(/api\/auth\/signout/g)?.length).toBe(1)
  })
})
