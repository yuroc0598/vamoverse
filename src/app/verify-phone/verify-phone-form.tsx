"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { CommandError, call } from '@/lib/client/api'
import { ERROR_REASONS, PHONE_VERIFY_COPY } from '@/lib/format'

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

export function VerifyPhoneForm({ step: initial, next, askTexts }: { step: 'phone' | 'texts'; next: string; askTexts: boolean }) {
  const router = useRouter()
  const [step, setStep] = useState(initial)
  const [phone, setPhone] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [resendAt, setResendAt] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const wait = useSecondsUntil(resendAt)
  const done = () => { router.replace(next); router.refresh() }

  async function send() {
    setPending(true)
    try {
      const sent = await call('account.sendPhoneCode', { phone })
      setSentTo(sent.phone)
      setResendAt(new Date(sent.resendAt).toISOString())
      setCode('')
    } catch (error) {
      if (error instanceof CommandError && error.reason === 'resend_too_soon' && typeof error.details?.resendAt === 'string') setResendAt(error.details.resendAt)
      toast.error(message(error))
    } finally {
      setPending(false)
    }
  }

  async function confirm() {
    setPending(true)
    try {
      await call('account.verifyPhone', { phone: sentTo!, code })
      if (askTexts) setStep('texts')
      else done()
    } catch (error) {
      toast.error(message(error))
    } finally {
      setPending(false)
    }
  }

  async function answer(notifySms: boolean) {
    setPending(true)
    try {
      await call('account.setTexts', { notifySms })
      done()
    } catch (error) {
      toast.error(message(error))
      setPending(false)
    }
  }

  if (step === 'texts') {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium">{PHONE_VERIFY_COPY.textsQuestion}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button disabled={pending} onClick={() => answer(true)}>{PHONE_VERIFY_COPY.textsYes}</Button>
          <Button variant="outline" disabled={pending} onClick={() => answer(false)}>{PHONE_VERIFY_COPY.textsNo}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{PHONE_VERIFY_COPY.textsLater}</p>
      </div>
    )
  }

  if (!sentTo) {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <TextField label={PHONE_VERIFY_COPY.phoneLabel} type="tel" autoComplete="tel" inputMode="tel" required placeholder="(415) 555-0100"
          value={phone} onChange={(e) => setPhone(e.target.value)} />
        <Button className="w-full" disabled={pending || !phone.trim()}>{PHONE_VERIFY_COPY.sendCode}</Button>
      </form>
    )
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void confirm() }}>
      <p className="text-sm text-muted-foreground">{PHONE_VERIFY_COPY.codeSentTo.replace('{phone}', sentTo)}</p>
      <TextField label={PHONE_VERIFY_COPY.codeLabel} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
        value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      <Button className="w-full" disabled={pending || code.length !== 6}>{PHONE_VERIFY_COPY.confirm}</Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-court-500 underline" onClick={() => { setSentTo(null); setResendAt(null) }}>{PHONE_VERIFY_COPY.changeNumber}</button>
        <button type="button" className="text-court-500 underline disabled:text-muted-foreground disabled:no-underline" disabled={wait > 0 || pending} onClick={() => void send()}>
          {wait > 0 ? PHONE_VERIFY_COPY.resendIn.replace('{seconds}', String(wait)) : PHONE_VERIFY_COPY.resend}
        </button>
      </div>
    </form>
  )
}
