"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { TextField } from '@/components/ui/field'
import { CommandError, call } from '@/lib/client/api'
import { AUTH_COPY } from '@/lib/format'
import { useSubmitAboveKeyboard } from '@/lib/client/keyboard'

type Step = 'phone' | 'password' | 'code' | 'setPassword'
type NextStep = 'setPassword' | 'setup' | 'done'

function useSecondsUntil(at: string | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!at) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [at])
  return at ? Math.max(0, Math.ceil((new Date(at).getTime() - now) / 1000)) : 0
}

function StepHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <CardHeader className="px-0 pt-0">
      <CardTitle>{title}</CardTitle>
      {children && <CardDescription>{children}</CardDescription>}
    </CardHeader>
  )
}

function FieldError({ text }: { text: string | null }) {
  return text ? <p className="-mt-2 text-sm text-red-700" role="alert">{text}</p> : null
}

export function LoginForm({ next, initialStep, dev }: { next: string; initialStep: 'phone' | 'setPassword'; dev: boolean }) {
  const router = useRouter()
  useSubmitAboveKeyboard()
  const [step, setStepState] = useState<Step>(initialStep)
  const [phone, setPhone] = useState('')
  const [phoneText, setPhoneText] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [resendAt, setResendAt] = useState<string | null>(null)
  const [codeFor, setCodeFor] = useState<'start' | 'signIn' | 'resetPassword'>('start')
  const [error, setError] = useState<string | null>(null)
  const reset = codeFor === 'resetPassword'
  const [pending, setPending] = useState(false)
  const wait = useSecondsUntil(resendAt)

  const setStep = (to: Step) => { setError(null); setStepState(to) }

  function go(to: NextStep) {
    if (to === 'setPassword') return setStep('setPassword')
    router.replace(to === 'setup' ? `/onboarding?next=${encodeURIComponent(next)}` : next)
    router.refresh()
  }

  async function attempt(work: () => Promise<void>, onFail?: () => void) {
    setPending(true)
    setError(null)
    try {
      await work()
    } catch (failure) {
      if (failure instanceof CommandError && failure.reason === 'resend_too_soon' && typeof failure.details?.resendAt === 'string') setResendAt(failure.details.resendAt)
      setError(failure instanceof Error ? failure.message : 'Something went wrong.')
      onFail?.()
    } finally {
      setPending(false)
    }
  }

  const codeSent = (sent: { phone: string; phoneText: string; resendAt: string | Date }) => {
    setPhone(sent.phone)
    setPhoneText(sent.phoneText)
    setResendAt(new Date(sent.resendAt).toISOString())
    setCode('')
    setStep('code')
  }

  const start = () => attempt(async () => {
    const started = await call('auth.start', { phone })
    setPhone(started.phone)
    setPhoneText(started.phoneText)
    setCodeFor('start')
    if (started.step === 'password') setStep('password')
    else codeSent(started.code!)
  })

  const sendCode = (purpose: 'signIn' | 'resetPassword') => attempt(async () => {
    setCodeFor(purpose)
    codeSent(await call('auth.sendCode', { phone, purpose }))
  })

  const retryCode = () => {
    setCode('')
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')?.focus())
  }

  const changeNumber = () => { setStep('phone'); setPassword(''); setCode(''); setResendAt(null) }
  const keepFocus = (e: React.MouseEvent) => e.preventDefault()
  const typed = <T,>(set: (v: T) => void) => (v: T) => { setError(null); set(v) }

  if (step === 'setPassword') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => {
        const saved = await call('account.setPassword', { password })
        if (reset) toast.success(AUTH_COPY.passwordChanged)
        go(saved.next)
      }) }}>
        <StepHead title={reset ? AUTH_COPY.resetPasswordTitle : AUTH_COPY.setPasswordTitle}>{AUTH_COPY.setPasswordWhy}</StepHead>
        <TextField label={AUTH_COPY.newPasswordLabel} type="password" autoComplete="new-password" required hint={AUTH_COPY.passwordRule}
          value={password} onChange={(e) => typed(setPassword)(e.target.value)} />
        <FieldError text={error} />
        <Button className="w-full" onMouseDown={keepFocus} disabled={pending || !password}>{pending ? AUTH_COPY.working : AUTH_COPY.savePassword}</Button>
      </form>
    )
  }

  if (step === 'password') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => go((await call('auth.signIn', { phone, password })).next), () => setPassword('')) }}>
        <StepHead title={AUTH_COPY.stepPassword}>
          {phoneText} · <button type="button" className="-my-3 inline-flex min-h-11 items-center text-court-500 underline" onClick={changeNumber}>{AUTH_COPY.changeNumber}</button>
        </StepHead>
        <input type="hidden" name="username" autoComplete="username" value={phone} readOnly />
        <TextField label={AUTH_COPY.passwordLabel} type="password" autoComplete="current-password" required value={password} onChange={(e) => typed(setPassword)(e.target.value)} />
        <FieldError text={error} />
        <Button className="w-full" onMouseDown={keepFocus} disabled={pending || !password}>{pending ? AUTH_COPY.working : AUTH_COPY.signIn}</Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="flex min-h-11 items-center text-court-500 underline" disabled={pending} onClick={() => void sendCode('signIn')}>{AUTH_COPY.textCode}</button>
          <button type="button" className="flex min-h-11 items-center text-court-500 underline" disabled={pending} onClick={() => void sendCode('resetPassword')}>{AUTH_COPY.forgot}</button>
        </div>
      </form>
    )
  }

  if (step === 'code') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => go((await call('auth.verifyCode', { phone, code })).next), retryCode) }}>
        <StepHead title={AUTH_COPY.stepCode.replace('{phone}', phoneText)} />
        <TextField label={AUTH_COPY.codeLabel} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
          value={code} onChange={(e) => typed(setCode)(e.target.value.replace(/\D/g, ''))} />
        <FieldError text={error} />
        <Button className="w-full" onMouseDown={keepFocus} disabled={pending || code.length !== 6}>{pending ? AUTH_COPY.checking : AUTH_COPY.verify}</Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="flex min-h-11 items-center text-court-500 underline" onClick={changeNumber}>{AUTH_COPY.changeNumber}</button>
          <button type="button" className="flex min-h-11 items-center text-court-500 underline disabled:text-muted-foreground disabled:no-underline" disabled={wait > 0 || pending}
            onClick={() => void attempt(async () => codeSent(codeFor === 'start' ? (await call('auth.start', { phone })).code! : await call('auth.sendCode', { phone, purpose: codeFor })))}>
            {wait > 0 ? AUTH_COPY.resendIn.replace('{seconds}', String(wait)) : AUTH_COPY.resend}
          </button>
        </div>
        {dev && <p className="text-xs text-muted-foreground">{AUTH_COPY.devHint}</p>}
      </form>
    )
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void start() }}>
      <StepHead title={AUTH_COPY.title}>{AUTH_COPY.subtitle}</StepHead>
      <TextField label={AUTH_COPY.phoneLabel} type="tel" autoComplete="tel" inputMode="tel" required placeholder={AUTH_COPY.phonePlaceholder}
        value={phone} onChange={(e) => typed(setPhone)(e.target.value)} />
      <FieldError text={error} />
      <Button className="w-full" onMouseDown={keepFocus} disabled={pending || !phone.trim()}>{pending ? AUTH_COPY.working : AUTH_COPY.continue}</Button>
    </form>
  )
}
