import { EpBack, EpButton } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { MOBILE_CHANGE_COPY as C } from '@/lib/format'
import type { MobileChangeProblem, MobileChangeState } from '@/lib/mobile-change'
import { phoneForServer } from '@/lib/phone-input'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'
import { cn } from '@/lib/utils'

export interface MobileChangeViewProps {
  state: MobileChangeState
  hasPassword: boolean
  currentPhoneText: string
  password: string
  now: number
  profileHref: string
  onDraft: (value: string) => void
  onPassword: (value: string) => void
  onCode: (value: string) => void
  onSend: () => void
  onVerify: () => void
  onResend: () => void
  onEdit: () => void
  onCheckProfile: () => void
  onSignIn: () => void
}

export const FIELD_IDS = { number: 'mobile-change-number', password: 'mobile-change-password', code: 'mobile-change-code', notice: 'mobile-change-notice' } as const

const two = (n: number): string => String(n).padStart(2, '0')
export const clock = (seconds: number): string => (seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}` : `${Math.floor(seconds / 60)}:${two(seconds % 60)}`)
const left = (at: number | null, now: number): number => (at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000)))

export type Notice =
  | { kind: 'text'; text: string; field: 'phone' | 'currentPassword' | 'code' | null }
  | { kind: 'wait'; seconds: number | null }
  | { kind: 'action'; text: string; action: 'check' | 'signIn' }

export function noticeFor(state: MobileChangeState, now: number): Notice | null {
  const p: MobileChangeProblem | null = state.problem
  if (!p) return null
  switch (p.kind) {
    case 'number': return { kind: 'text', text: C.invalidNumber, field: 'phone' }
    case 'password': return { kind: 'text', text: C.wrongPassword, field: 'currentPassword' }
    case 'code': return { kind: 'text', text: C.wrongCode, field: 'code' }
    case 'code_gone': return { kind: 'text', text: C.expired, field: null }
    case 'restart': return null
    case 'reauth': return { kind: 'action', text: C.signInAgain, action: 'signIn' }
    case 'changed': return { kind: 'action', text: C.changed, action: 'check' }
    case 'session': return { kind: 'text', text: PROFILE_FIELD_COPY.session, field: null }
    case 'unconfirmed': return state.uncertain === 'verify' ? { kind: 'action', text: C.unknown, action: 'check' } : state.uncertain === 'start' ? { kind: 'text', text: C.unknownStart, field: null } : { kind: 'wait', seconds: null }
    case 'limited':
    case 'locked':
    case 'unavailable': return (p.retryAt ?? p.resendAt) === null && waitSeconds(state, now) === 0 ? { kind: 'wait', seconds: null } : null
    default: return { kind: 'wait', seconds: null }
  }
}

export function waitSeconds(state: MobileChangeState, now: number): number {
  const same = state.resendFor !== null && state.resendFor === phoneForServer(state.draft)
  const deadlines = state.step === 'code' ? [state.lockAt, state.holdAt, state.resendAt] : [state.holdAt, state.lockAt, same ? state.resendAt : null]
  return Math.max(0, ...deadlines.map((at) => left(at, now)))
}

export function isExpired(state: MobileChangeState, now: number): boolean {
  return state.step === 'code' && state.expiresAt !== null && now >= state.expiresAt
}

export function gates(state: MobileChangeState, now: number): { number: boolean; verify: boolean; resend: boolean } {
  const busy = state.busy !== null
  const waiting = (at: number | null): boolean => left(at, now) > 0
  const locked = waiting(state.lockAt)
  const held = waiting(state.holdAt)
  const sameNumber = waiting(state.resendAt) && state.resendFor !== null && state.resendFor === phoneForServer(state.draft)
  const expired = isExpired(state, now)
  const settled = state.uncertain === 'verify' || state.done !== null
  return {
    number: busy || held || locked || sameNumber,
    verify: busy || locked || settled || expired,
    resend: busy || held || locked || waiting(state.resendAt) || settled || expired,
  }
}

function WaitNotice({ seconds }: { seconds: number }) {
  return (
    <p id="mobile-change-wait" className={cn('border-l-[3px] border-emerald-pearl-deep-emerald bg-emerald-pearl-pearl-white px-[9px] py-2 text-sm font-semibold', EP.text.title)}>
      {C.wait} · <span role="timer" data-testid="retry-clock">{clock(seconds)}</span>
    </p>
  )
}

function Notice({ notice, onCheck, onSignIn }: { notice: Notice; onCheck: () => void; onSignIn: () => void }) {
  const box = cn('border-l-[3px] border-emerald-pearl-deep-emerald bg-emerald-pearl-pearl-white px-[9px] py-2 text-sm font-semibold', EP.text.title)
  if (notice.kind === 'wait') return <p id={FIELD_IDS.notice} role="alert" className={box}>{C.wait}</p>
  if (notice.kind === 'action') {
    return (
      <div className="space-y-2">
        <p id={FIELD_IDS.notice} role="alert" className={box}>{notice.text}</p>
        <EpButton surface="sheet" variant="secondary" data-log={notice.action === 'check' ? 'mobileChange.checkProfile' : 'mobileChange.signIn'} onClick={notice.action === 'check' ? onCheck : onSignIn}>
          {notice.action === 'check' ? C.checkProfile : C.signInAction}
        </EpButton>
      </div>
    )
  }
  return <p id={FIELD_IDS.notice} role="alert" className={box}>{notice.text}</p>
}

export function MobileChangeView(props: MobileChangeViewProps) {
  const { state, hasPassword, currentPhoneText, password, now } = props
  const onCode = state.step === 'code'
  const g = gates(state, now)
  const notice = noticeFor(state, now)
  const wait = waitSeconds(state, now)
  const ack = state.acknowledged && state.step === 'code' && !notice && wait === 0
  const invalid = (field: 'phone' | 'currentPassword' | 'code') => notice?.kind === 'text' && notice.field === field
  const describe = (field: 'phone' | 'currentPassword' | 'code') => (invalid(field) ? FIELD_IDS.notice : undefined)
  const sendLabel = state.busy === 'start' ? C.requesting : state.problem?.kind === 'code_gone' ? C.sendNew : state.uncertain === 'start' ? C.tryAgain : C.send
  const back = onCode
    ? <button type="button" aria-label={C.title} data-log="mobileChange.back" onClick={props.onEdit} disabled={state.busy !== null} className={EP.back}><span aria-hidden className="text-[22px] leading-none">‹</span></button>
    : <EpBack href={props.profileHref} label={C.backProfile} data-log="mobileChange.backProfile" />
  return (
    <EmeraldPage title={onCode ? C.verifyTitle : C.title} size="default" titleSize="default" back={back}>
      {onCode ? (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.verify) props.onVerify() }}>
          <p className={cn('text-[15px]', EP.text.title)}>{C.verifySubtitle.replace('{number}', state.phoneText ?? '')}</p>
          <div className="space-y-1.5">
            <label htmlFor={FIELD_IDS.code} className={cn('block text-sm font-bold', EP.text.title)}>{C.codeLabel}</label>
            <input id={FIELD_IDS.code} type="text" inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder={C.codePlaceholder} value={state.code} readOnly={state.busy !== null}
              aria-invalid={invalid('code') || undefined} aria-describedby={describe('code')} data-log="mobileChange.code" onChange={(e) => props.onCode(e.target.value)} className={cn(EP.inputSheet, 'text-base')} />
          </div>
          {wait > 0 && <WaitNotice seconds={wait} />}
          {ack && <p role="status" className={cn('text-sm', EP.text.secondary)}>{C.requested}</p>}
          {notice && <Notice notice={notice} onCheck={props.onCheckProfile} onSignIn={props.onSignIn} />}
          <EpButton type="submit" surface="sheet" variant="primary" disabled={g.verify} aria-busy={state.busy === 'verify' || undefined} data-log="mobileChange.verify" className="w-full">{C.verify}</EpButton>
          <div className="flex gap-2">
            <EpButton surface="sheet" variant="secondary" disabled={g.resend} data-log="mobileChange.resend" onClick={props.onResend} className="flex-1">{C.resend}</EpButton>
            <EpButton surface="sheet" variant="secondary" disabled={state.busy !== null} data-log="mobileChange.edit" onClick={props.onEdit} className="flex-1">{C.edit}</EpButton>
          </div>
        </form>
      ) : (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.number) props.onSend() }}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-emerald-pearl-emerald-green pb-2.5">
            <span className={cn('text-sm font-bold', EP.text.title)}>{C.current}</span>
            <span className={cn('text-[15px]', EP.text.title)}>{currentPhoneText}</span>
          </div>
          <p className={cn('text-sm', EP.text.title)}>{C.intro}</p>
          <div className="space-y-1.5">
            <label htmlFor={FIELD_IDS.number} className={cn('block text-sm font-bold', EP.text.title)}>{C.newNumber}</label>
            <input id={FIELD_IDS.number} type="tel" inputMode="tel" autoComplete="tel" value={state.draft} readOnly={state.busy !== null}
              aria-invalid={invalid('phone') || undefined} aria-describedby={describe('phone')} data-log="mobileChange.number" onChange={(e) => props.onDraft(e.target.value)} className={cn(EP.inputSheet, 'text-base')} />
          </div>
          {hasPassword && (
            <div className="space-y-1.5">
              <label htmlFor={FIELD_IDS.password} className={cn('block text-sm font-bold', EP.text.title)}>{C.currentPassword}</label>
              <input id={FIELD_IDS.password} type="password" autoComplete="current-password" placeholder={C.currentPassword} value={password} readOnly={state.busy !== null}
                aria-invalid={invalid('currentPassword') || undefined} aria-describedby={describe('currentPassword')} data-log="mobileChange.password" onChange={(e) => props.onPassword(e.target.value)} className={cn(EP.inputSheet, 'text-base')} />
            </div>
          )}
          {state.busy === 'start' && <p role="status" className={cn('text-sm', EP.text.secondary)}>{C.requesting}</p>}
          {state.busy !== 'start' && wait > 0 && <WaitNotice seconds={wait} />}
          {state.busy !== 'start' && notice && <Notice notice={notice} onCheck={props.onCheckProfile} onSignIn={props.onSignIn} />}
          <EpButton type="submit" surface="sheet" variant="primary" disabled={g.number} aria-busy={state.busy === 'start' || undefined} data-log="mobileChange.send" className="w-full">{state.busy === 'start' ? C.requesting : sendLabel}</EpButton>
        </form>
      )}
    </EmeraldPage>
  )
}
