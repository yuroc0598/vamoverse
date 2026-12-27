import { PasswordField } from '@/app/login/auth-screen'
import { EpBack, EpButton } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { PASSWORD_VERIFY_COPY as C, SETTINGS_PAGE_COPY } from '@/lib/format'
import { gates, resendLabel, waitSeconds, type PasswordVerifyState } from '@/lib/password-verify'
import { cn } from '@/lib/utils'

export interface PasswordVerifyViewProps {
  state: PasswordVerifyState
  maskedPhone: string
  phoneText: string
  now: number
  settingsHref: string
  onSend: () => void
  onVerify: () => void
  onSave: () => void
  onResend: () => void
  onCode: (value: string) => void
  onPassword: (value: string) => void
  onConfirm: (value: string) => void
  onBack: () => void
}

export const PASSWORD_VERIFY_IDS = { code: 'password-verify-code', notice: 'password-verify-notice' } as const

function Notice({ state }: { state: PasswordVerifyState }) {
  if (!state.problem) return null
  return <p id={PASSWORD_VERIFY_IDS.notice} role="alert" className={cn('border-l-[3px] border-emerald-pearl-deep-emerald bg-emerald-pearl-pearl-white px-[9px] py-2 text-sm font-semibold', EP.text.title)}>{state.problem.message}</p>
}

export function CodeBoxes({ code, onCode, invalid }: { code: string; onCode: (value: string) => void; invalid: boolean }) {
  const active = Math.min(5, code.length)
  return (
    <div className="grid min-w-0 gap-[7px]">
      <label htmlFor={PASSWORD_VERIFY_IDS.code} className={cn('text-[13px] font-medium leading-[17px]', EP.text.secondary)}>{C.codeLabel}</label>
      <div className="relative" data-otp>
        <div className="grid grid-cols-6 gap-2" aria-hidden>
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} data-active={i === active || undefined} className={cn(EP.inputAuth, 'grid h-[52px] place-items-center rounded-[10px] px-0 text-[23px] font-semibold leading-none tabular-nums data-[active]:ring-1 data-[active]:ring-current')}>{code[i] ?? ''}</span>
          ))}
        </div>
        <input id={PASSWORD_VERIFY_IDS.code} data-field="code" name="code" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required aria-invalid={invalid || undefined}
          value={code} onChange={(e) => onCode(e.target.value)}
          className="absolute inset-0 h-full w-full bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent" />
      </div>
    </div>
  )
}

export function PasswordVerifyView(props: PasswordVerifyViewProps) {
  const { state, maskedPhone, phoneText, now } = props
  const g = gates(state, now)
  const wait = waitSeconds(state, now)
  const invalid = (field: 'code' | 'password' | 'confirm') => state.problem?.field === field
  const back = state.step === 'start'
    ? <EpBack href={props.settingsHref} label={SETTINGS_PAGE_COPY.title} data-log="passwordVerify.back" />
    : <button type="button" aria-label={C.startTitle} data-log="passwordVerify.back" onClick={props.onBack} disabled={state.busy !== null} className={EP.back}><span aria-hidden className="text-[22px] leading-none">‹</span></button>
  const title = state.step === 'start' ? C.startTitle : state.step === 'code' ? C.codeTitle : C.newTitle
  return (
    <EmeraldPage title={title} size="default" titleSize="default" back={back}>
      {state.step === 'start' && (
        <div className="space-y-3">
          <p className={cn('text-[15px]', EP.text.title)}>{C.startText.replace('{phone}', maskedPhone)}</p>
          <Notice state={state} />
          <EpButton surface="sheet" variant="primary" disabled={g.send} aria-busy={state.busy === 'send' || undefined} data-log="passwordVerify.send" onClick={props.onSend} className="w-full">{C.send}</EpButton>
        </div>
      )}
      {state.step === 'code' && (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.verify) props.onVerify() }}>
          <p className={cn('text-[15px]', EP.text.title)}>{C.codeSubtitle.replace('{phone}', phoneText)}</p>
          <CodeBoxes code={state.code} onCode={props.onCode} invalid={invalid('code')} />
          <Notice state={state} />
          <EpButton type="submit" surface="sheet" variant="primary" disabled={g.verify} aria-busy={state.busy === 'verify' || undefined} data-log="passwordVerify.verify" className="w-full">{C.continue}</EpButton>
          <EpButton surface="sheet" variant="secondary" disabled={g.resend} aria-busy={state.busy === 'send' || undefined} data-log="passwordVerify.resend" onClick={props.onResend} className="w-full">{resendLabel(wait)}</EpButton>
        </form>
      )}
      {state.step === 'new' && (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.save) props.onSave() }}>
          <PasswordField label={C.newLabel} field="new" auto="new-password" value={state.password} onChange={props.onPassword} invalid={invalid('password')} />
          <p className={cn('-mt-1 text-[13px]', EP.text.secondary)}>{C.newHint}</p>
          <PasswordField label={C.confirmLabel} field="new" auto="new-password" value={state.confirm} onChange={props.onConfirm} invalid={invalid('confirm')} />
          <Notice state={state} />
          <EpButton type="submit" surface="sheet" variant="primary" disabled={g.save} aria-busy={state.busy === 'save' || undefined} data-log="passwordVerify.save" className="w-full">{C.save}</EpButton>
          <p className={cn('text-[13px]', EP.text.secondary)}>{C.stayNote}</p>
        </form>
      )}
    </EmeraldPage>
  )
}
