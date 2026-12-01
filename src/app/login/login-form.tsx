"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { CommandError, call } from '@/lib/client/api'
import { AUTH_COPY, ERROR_REASONS } from '@/lib/format'

type Step = 'phone' | 'password' | 'code' | 'setPassword'
type NextStep = 'setPassword' | 'setup' | 'done'

const message = (error: unknown) =>
  error instanceof CommandError ? (error.reason && ERROR_REASONS[error.reason]) || error.message : 'Something went wrong.'

function useSecondsUntil(at: string | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!at) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [at])
  return at ? Math.max(0, Math.ceil((new Date(at).getTime() - now) / 1000)) : 0
}

export function LoginForm({ next, initialStep, dev }: { next: string; initialStep: 'phone' | 'setPassword'; dev: boolean }) {
  const router = useRouter()
  const [step, setStep] = useState<Step>(initialStep)
  const [phone, setPhone] = useState('')
  const [phoneText, setPhoneText] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [resendAt, setResendAt] = useState<string | null>(null)
  const [codeFor, setCodeFor] = useState<'start' | 'signIn' | 'resetPassword'>('start')
  const reset = codeFor === 'resetPassword'
  const [pending, setPending] = useState(false)
  const wait = useSecondsUntil(resendAt)

  function go(to: NextStep) {
    if (to === 'setPassword') return setStep('setPassword')
    router.replace(to === 'setup' ? `/onboarding?next=${encodeURIComponent(next)}` : next)
    router.refresh()
  }

  async function attempt(work: () => Promise<void>) {
    setPending(true)
    try {
      await work()
    } catch (error) {
      if (error instanceof CommandError && error.reason === 'resend_too_soon' && typeof error.details?.resendAt === 'string') setResendAt(error.details.resendAt)
      toast.error(message(error))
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

  const changeNumber = () => { setStep('phone'); setPassword(''); setCode(''); setResendAt(null) }

  if (step === 'setPassword') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => {
        const saved = await call('account.setPassword', { password })
        if (reset) toast.success(AUTH_COPY.passwordChanged)
        go(saved.next)
      }) }}>
        <p className="text-sm font-medium">{reset ? AUTH_COPY.resetPasswordTitle : AUTH_COPY.setPasswordTitle}</p>
        <p className="text-sm text-muted-foreground">{AUTH_COPY.setPasswordWhy}</p>
        <TextField label={AUTH_COPY.newPasswordLabel} type="password" autoComplete="new-password" required minLength={8} hint={AUTH_COPY.passwordRule}
          value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button className="w-full" disabled={pending || password.length < 8}>{AUTH_COPY.savePassword}</Button>
      </form>
    )
  }

  if (step === 'password') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => go((await call('auth.signIn', { phone, password })).next)) }}>
        <p className="text-sm font-medium">{AUTH_COPY.passwordTitle}</p>
        <input type="hidden" name="username" autoComplete="username" value={phone} readOnly />
        <p className="text-sm text-muted-foreground">{phoneText} · <button type="button" className="text-court-500 underline" onClick={changeNumber}>{AUTH_COPY.changeNumber}</button></p>
        <TextField label={AUTH_COPY.passwordLabel} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button className="w-full" disabled={pending || !password}>{AUTH_COPY.signIn}</Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-court-500 underline" disabled={pending} onClick={() => void sendCode('signIn')}>{AUTH_COPY.textCode}</button>
          <button type="button" className="text-court-500 underline" disabled={pending} onClick={() => void sendCode('resetPassword')}>{AUTH_COPY.forgot}</button>
        </div>
      </form>
    )
  }

  if (step === 'code') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void attempt(async () => go((await call('auth.verifyCode', { phone, code })).next)) }}>
        <p className="text-sm font-medium">{AUTH_COPY.codeTitle}</p>
        <p className="text-sm text-muted-foreground">{AUTH_COPY.codeSentTo.replace('{phone}', phoneText)}</p>
        <TextField label={AUTH_COPY.codeLabel} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <Button className="w-full" disabled={pending || code.length !== 6}>{AUTH_COPY.verify}</Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-court-500 underline" onClick={changeNumber}>{AUTH_COPY.changeNumber}</button>
          <button type="button" className="text-court-500 underline disabled:text-muted-foreground disabled:no-underline" disabled={wait > 0 || pending}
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
      <TextField label={AUTH_COPY.phoneLabel} type="tel" autoComplete="tel" inputMode="tel" required placeholder={AUTH_COPY.phonePlaceholder}
        value={phone} onChange={(e) => setPhone(e.target.value)} />
      <Button className="w-full" disabled={pending || !phone.trim()}>{AUTH_COPY.continue}</Button>
    </form>
  )
}
