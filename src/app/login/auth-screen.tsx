"use client"
import { useEffect, useId, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { resendAvailableAt, resendLabel, secondsLeft, type AuthFlow, type AuthView, type Field, type Intent } from '@/lib/auth-flow'
import { formatPhoneInput } from '@/lib/phone-input'

const fieldClass = 'flex min-h-[52px] min-w-0 items-center rounded-xl border border-[#ddd6d1] bg-white focus-within:border-[#111827] focus-within:shadow-[0_0_0_1px_#111827]'
const inputClass = 'h-[50px] w-full min-w-0 rounded-[11px] border-0 bg-transparent px-3.5 text-base text-[#211f1d] outline-none placeholder:text-[#7c736d]'
const link = 'appearance-none border-0 bg-transparent p-0 text-left font-semibold leading-snug text-[#a9442b] hover:underline hover:underline-offset-[3px] disabled:text-[#665e58] disabled:no-underline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#111827]'
const primary = 'mt-2 grid min-h-[52px] w-full place-items-center rounded-xl border border-transparent bg-[#111827] text-base font-semibold text-white disabled:bg-[#e9ebef] disabled:text-[#525866] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#111827]'
const outline = 'grid min-h-[52px] w-full place-items-center rounded-xl border border-[#ddd6d1] bg-white text-base font-semibold text-[#211f1d] hover:border-[#aa8c7e] hover:bg-[#fcfaf9] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#111827]'

export const authStyles = { link, primary }

export function Mark() {
  return (
    <div className="flex items-center gap-[9px] text-[15px] font-bold leading-6 text-[#292320]">
      <span className="grid h-[25px] w-[25px] place-items-center rounded-lg bg-[#111827] text-white" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" className="h-[17px] w-[17px]"><path d="m5.5 6 6.5 12L18.5 6" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <span>{C.brand}</span>
    </div>
  )
}

function Labeled({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-[7px]">
      <label htmlFor={id} className="text-[13px] font-medium leading-[17px] text-[#564d47]">{label}</label>
      {children}
    </div>
  )
}

export function PasswordField({ label, field, auto, value, onChange, invalid }: { label: string; field: Field; auto: 'current-password' | 'new-password'; value: string; onChange: (value: string) => void; invalid: boolean }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <Labeled id={id} label={label}>
      <div className={fieldClass}>
        <input id={id} data-field={field} name={auto === 'current-password' ? 'password' : 'newPassword'} type={shown ? 'text' : 'password'} autoComplete={auto} required aria-invalid={invalid || undefined}
          value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} />
        <button type="button" aria-label={shown ? C.hidePassword : C.showPassword} aria-controls={id} aria-pressed={shown} onClick={() => setShown(!shown)}
          className="grid h-12 w-12 flex-none place-items-center rounded-[10px] text-[#625953] focus-visible:outline-2 focus-visible:outline-[#111827]">
          {shown ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
        </button>
      </div>
    </Labeled>
  )
}

export function AuthScreen({ flow, view, now, dev }: { flow: AuthFlow; view: AuthView; now: number; dev: boolean }) {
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
  const go = (to: Intent, text: string, className = link) => <button type="button" className={className} disabled={view.busy} onClick={() => flow.go(to)}>{text}</button>

  const title = step === 'code' ? C.titles.code : step === 'details' && recover ? C.titles.newPassword : C.titles[intent]
  let action: string = C.signIn
  if (intent !== 'login') action = step === 'phone' ? C.sendCode : step === 'code' ? C.verify : signup ? C.createAccount : C.setNewPassword
  const disabled = busy || (intent === 'login' ? !view.phone.trim() || !view.password
    : step === 'phone' ? !view.phone.trim() : step === 'code' ? view.code.length !== 6 : (signup && !view.name.trim()) || !view.newPassword)

  const active = Math.min(5, view.code.length)

  return (
    <form ref={form} className="flex min-h-[533px] flex-col" noValidate onSubmit={(e) => { e.preventDefault(); void flow.submit() }}>
      <div className="min-w-0">
        <Mark />
        <header className="my-6 min-w-0">
          <h1 className="text-[34px] font-bold leading-[1.11] tracking-[-0.055em] text-[#211f1d]">{title}</h1>
          {step === 'code' && <p className="mt-2.5 text-[15px] leading-[1.45] text-[#625953]">{C.codeSubtitle.replace('{phoneText}', view.phoneText)}</p>}
        </header>
        <div className="grid gap-4">
          {step === 'phone' && (
            <Labeled id={phoneId} label={C.phoneLabel}>
              <div className={fieldClass}>
                <span className="ml-3.5 flex-none border-r border-[#e1dbd6] pr-2.5 text-[15px] font-semibold leading-5" aria-hidden>+1</span>
                <input id={phoneId} data-field="phone" name="phone" type="tel" autoComplete="tel-national" inputMode="tel" required placeholder={C.phonePlaceholder} aria-invalid={invalid('phone')}
                  value={view.phone} className={`${inputClass} !pl-2.5`}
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
              <div className="-mt-2 text-right text-sm">{go('recover', C.forgot)}</div>
            </>
          )}
          {step === 'code' && (
            <Labeled id={codeId} label={C.codeLabel}>
              <div className="relative" data-otp>
                <div className="grid grid-cols-6 gap-2" aria-hidden>
                  {Array.from({ length: 6 }, (_, i) => (
                    <span key={i} data-active={i === active || undefined} className="grid h-[52px] place-items-center rounded-xl border border-[#ddd6d1] bg-white text-xl font-semibold text-[#211f1d] data-[active]:border-[#111827] data-[active]:shadow-[0_0_0_1px_#111827]">{view.code[i] ?? ''}</span>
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
              <div className={fieldClass}>
                <input id={nameId} data-field="name" name="name" autoComplete="name" required aria-invalid={invalid('name')} value={view.name} onChange={(e) => flow.set('name', e.target.value)} className={inputClass} />
              </div>
            </Labeled>
          )}
          {step === 'details' && (
            <PasswordField label={signup ? C.passwordLabel : C.newPasswordLabel} field="new" auto="new-password" value={view.newPassword} onChange={(v) => flow.set('newPassword', v)} invalid={view.messageField === 'new'} />
          )}
          {view.message && <p ref={errorRef} tabIndex={-1} className="m-0 text-[13px] leading-[1.4] text-[#9a2932] focus:outline-none" role="alert">{view.message}</p>}
          <button type="submit" className={primary} onMouseDown={keepFocus} disabled={disabled} aria-busy={view.busy || undefined}>{action}</button>
        </div>
        {step === 'phone' && intent === 'login' && (
          <>
            <div className="my-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-[13px] text-[#625953]" aria-hidden>
              <span className="h-px bg-[#e5dfda]" /><span>{C.or}</span><span className="h-px bg-[#e5dfda]" />
            </div>
            {go('alternate', C.useCode, outline)}
          </>
        )}
        {step === 'code' && (
          <div className="mt-4 flex items-center justify-between text-sm">
            <button ref={resendRef} type="button" className={link} disabled={busy || wait > 0} onClick={() => void flow.resend(Date.now())}>{resendLabel(wait)}</button>
            <button type="button" className={link} disabled={view.busy} onClick={() => flow.editNumber()}>{C.changeNumber}</button>
          </div>
        )}
        <p className="m-0 mt-3 text-[13px] leading-[1.4] text-[#625953]" role="status" aria-live="polite">{view.notice ?? ''}</p>
        {dev && intent !== 'login' && step !== 'details' && <p className="mt-2 text-xs text-[#625953]">{C.devHint}</p>}
      </div>
      <footer className="mt-auto pt-8 text-center text-sm leading-5 text-[#625953]">
        {intent === 'login' ? <>{C.newHere} {go('signup', C.signUp)}</> : signup ? <>{C.haveAccount} {go('login', C.signIn)}</> : go('login', C.backToSignIn)}
      </footer>
    </form>
  )
}
