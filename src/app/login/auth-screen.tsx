"use client"
import { forwardRef, useEffect, useId, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { resendAvailableAt, resendLabel, secondsLeft, type AuthFlow, type AuthView, type Field, type Intent } from '@/lib/auth-flow'
import { formatPhoneInput } from '@/lib/phone-input'
import { cn } from '@/lib/utils'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { EpButton, EpMark } from '@/components/emerald/controls'

const fieldInput = cn(EP.inputAuth, 'text-base')
const focusLink = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-current'
const submitButton = 'mt-2 w-full text-base'
const wideButton = 'w-full text-base'
const column = 'flex w-full flex-col'

export const authStyles = { submitButton, wideButton, column, fieldInput }

function AuthBrand() {
  return (
    <div className="flex items-center gap-2" data-auth-brand>
      <EpMark variant="chevron" />
      <span className={cn('text-[15px] font-bold leading-6', EP.text.title)}>{C.brand}</span>
    </div>
  )
}

export function AuthFrame({ title, subtitle, children }: { title: string; subtitle?: string | null; children: React.ReactNode }) {
  return (
    <EmeraldPage title={title} size="default" titleSize="large" brand={<AuthBrand />} className="max-md:pb-0" sheetLayout="auth"
      controls={subtitle ? <p className={cn('text-[15px] leading-[1.45]', EP.text.secondary)}>{subtitle}</p> : undefined}>
      <div className={cn(column, 'min-h-[420px] flex-1')}>{children}</div>
    </EmeraldPage>
  )
}

export const AuthLink = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(function AuthLink({ className, disabled, ...props }, ref) {
  return <button ref={ref} type="button" disabled={disabled} className={cn('inline-flex min-h-11 appearance-none items-center border-0 bg-transparent p-0 text-left font-semibold leading-snug hover:underline hover:underline-offset-[3px] disabled:no-underline', focusLink, disabled ? EP.text.secondary : EP.text.link, className)} {...props} />
})

function Labeled({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-[7px]">
      <label htmlFor={id} className={cn('text-[13px] font-medium leading-[17px]', EP.text.secondary)}>{label}</label>
      {children}
    </div>
  )
}

export function PasswordField({ label, field, auto, value, onChange, invalid }: { label: string; field: Field; auto: 'current-password' | 'new-password'; value: string; onChange: (value: string) => void; invalid: boolean }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <Labeled id={id} label={label}>
      <div className="relative">
        <input id={id} data-field={field} name={auto === 'current-password' ? 'password' : 'newPassword'} type={shown ? 'text' : 'password'} autoComplete={auto} required aria-invalid={invalid || undefined}
          value={value} onChange={(e) => onChange(e.target.value)} className={cn(fieldInput, 'pr-12')} />
        <button type="button" aria-label={shown ? C.hidePassword : C.showPassword} aria-controls={id} aria-pressed={shown} onClick={() => setShown(!shown)}
          className={cn('absolute right-0 top-0 grid h-full w-12 place-items-center rounded-xl', EP.text.secondary, focusLink)}>
          {shown ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
        </button>
      </div>
    </Labeled>
  )
}

export function AuthScreen({ flow, view, now, dev, ended, next }: { flow: AuthFlow; view: AuthView; now: number; dev: boolean; ended?: boolean; next?: string }) {
  const form = useRef<HTMLFormElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const resendRef = useRef<HTMLButtonElement>(null)
  const phoneId = useId()
  const codeId = useId()
  const nameId = useId()

  const wait = secondsLeft(resendAvailableAt(view), now)

  useEffect(() => {
    if (view.focusToken === 0) return
    const find = (): HTMLElement | null | undefined => {
      if (view.focus === 'error') return errorRef.current
      if (view.focus === 'resend') return resendRef.current
      return form.current?.querySelector<HTMLInputElement>(`[data-field="${view.focus}"]`)
    }
    requestAnimationFrame(() => find()?.focus())
  }, [view.focus, view.focusToken])

  const { intent, step } = view
  const busy = view.busy || view.done !== null
  const signup = intent === 'signup'
  const recover = intent === 'recover'
  const invalid = (name: Field) => view.messageField === name || undefined
  const keepFocus = (e: React.MouseEvent) => e.preventDefault()
  const go = (to: Intent, text: string) => <AuthLink disabled={view.busy} onClick={() => flow.go(to)}>{text}</AuthLink>

  const title = step === 'code' ? C.titles.code : step === 'details' && recover ? C.titles.newPassword : C.titles[intent]
  let action: string = C.signIn
  if (intent !== 'login') action = step === 'phone' ? C.sendCode : step === 'code' ? C.verify : signup ? C.createAccount : C.setNewPassword
  const disabled = busy || (intent === 'login' ? !view.phone.trim() || !view.password
    : step === 'phone' ? !view.phone.trim() : step === 'code' ? view.code.length !== 6 : (signup && !view.name.trim()) || !view.newPassword)

  const active = Math.min(5, view.code.length)
  const again = ended && view.intent === 'login' && view.step === 'phone' && !view.done
    ? (next?.startsWith('/messages') ? C.signInAgainChat : C.signInAgainPage)
    : null
  const loginPhone = step === 'phone' && intent === 'login'
  const alert = view.message && <p ref={errorRef} tabIndex={-1} className={cn('m-0 text-[13px] font-medium leading-[1.4] focus:outline-none', EP.text.title)} role="alert">{view.message}</p>

  return (
    <AuthFrame title={title} subtitle={step === 'code' ? C.codeSubtitle.replace('{phoneText}', view.phoneText) : null}>
    {again && <p role="status" className={cn('mb-4', EP.notice)}>{again}</p>}
    <form ref={form} className="flex min-h-[420px] flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); void flow.submit() }}>
      <div className="min-w-0">
        <div className="grid gap-4">
          {step === 'phone' && (
            <Labeled id={phoneId} label={C.phoneLabel}>
              <div className="relative">
                <span className={cn('pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] font-semibold leading-5', EP.text.title, EP.authPrefix)} aria-hidden>+1</span>
                <input id={phoneId} data-field="phone" name="phone" type="tel" autoComplete="tel-national" inputMode="tel" required placeholder={C.phonePlaceholder} aria-invalid={invalid('phone')}
                  value={view.phone} className={cn(fieldInput, 'pl-[52px]')}
                  onChange={(e) => {
                    const input = e.target
                    const next = formatPhoneInput(input.value, input.selectionStart ?? input.value.length)
                    flow.set('phone', next.value)
                    requestAnimationFrame(() => input.setSelectionRange(next.caret, next.caret))
                  }} />
              </div>
            </Labeled>
          )}
          {step === 'phone' && intent === 'login' && (
            <>
              <PasswordField label={C.passwordLabel} field="password" auto="current-password" value={view.password} onChange={(v) => flow.set('password', v)} invalid={view.messageField === 'password'} />
              {loginPhone && alert}
              <div className="-mt-2 text-right text-sm">{go('recover', C.forgot)}</div>
            </>
          )}
          {step === 'code' && (
            <Labeled id={codeId} label={C.codeLabel}>
              <div className="relative" data-otp>
                <div className="grid grid-cols-6 gap-2" aria-hidden>
                  {Array.from({ length: 6 }, (_, i) => (
                    <span key={i} data-active={i === active || undefined} className={cn(EP.inputAuth, 'grid h-[52px] place-items-center rounded-[10px] px-0 text-[23px] font-semibold leading-none tabular-nums data-[active]:ring-1 data-[active]:ring-current')}>{view.code[i] ?? ''}</span>
                  ))}
                </div>
                <input id={codeId} data-field="code" name="code" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required aria-invalid={invalid('code')}
                  value={view.code} onChange={(e) => flow.set('code', e.target.value)}
                  className="absolute inset-0 h-full w-full bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent" />
              </div>
            </Labeled>
          )}
          {step === 'details' && signup && (
            <Labeled id={nameId} label={C.nameLabel}>
              <input id={nameId} data-field="name" name="name" autoComplete="name" required aria-invalid={invalid('name')} value={view.name} onChange={(e) => flow.set('name', e.target.value)} className={fieldInput} />
            </Labeled>
          )}
          {step === 'details' && (
            <PasswordField label={signup ? C.passwordLabel : C.newPasswordLabel} field="new" auto="new-password" value={view.newPassword} onChange={(v) => flow.set('newPassword', v)} invalid={view.messageField === 'new'} />
          )}
          {!loginPhone && alert}
          <EpButton type="submit" surface="sheet" variant="primary" size="auth" className={submitButton} onMouseDown={keepFocus} disabled={disabled} aria-busy={view.busy || undefined}>{action}</EpButton>
        </div>
        {step === 'phone' && intent === 'login' && (
          <>
            <div className={cn('my-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-[13px]', EP.text.secondary)} aria-hidden>
              <span className="h-px bg-current opacity-25" /><span>{C.or}</span><span className="h-px bg-current opacity-25" />
            </div>
            <EpButton surface="sheet" variant="outline" size="auth" className={cn(wideButton, EP.authCodeButton)} disabled={view.busy} onClick={() => flow.go('alternate')}>{C.useCode}</EpButton>
          </>
        )}
        {step === 'code' && (
          <div className="mt-4 flex items-center justify-between text-sm">
            <AuthLink ref={resendRef} disabled={busy || wait > 0} onClick={() => void flow.resend(Date.now())}>{resendLabel(wait)}</AuthLink>
            <AuthLink disabled={view.busy} onClick={() => flow.editNumber()}>{C.changeNumber}</AuthLink>
          </div>
        )}
        <p className={cn('m-0 mt-3 text-[13px] leading-[1.4]', EP.text.secondary)} role="status" aria-live="polite">{view.notice ?? ''}</p>
        {dev && intent !== 'login' && step !== 'details' && <p className={cn('mt-2 text-xs', EP.text.secondary)}>{C.devHint}</p>}
      </div>
      <footer className={cn(recover ? 'mt-6 text-center text-sm leading-5' : 'mt-auto pt-8 text-center text-sm leading-5', EP.text.secondary)}>
        {intent === 'login' ? <>{C.newHere} {go('signup', C.signUp)}</> : signup ? <>{C.haveAccount} {go('login', C.signIn)}</> : go('login', C.backToSignIn)}
      </footer>
    </form>
    </AuthFrame>
  )
}
