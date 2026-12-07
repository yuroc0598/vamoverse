"use client"
import { useState } from 'react'
import { apiUrl, call } from '@/lib/client/api'
import { AUTH_COPY, AUTH_FLOW_COPY as C } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { choosePassword, type ChooseIo } from '@/lib/choose-password'
import { authStyles, Mark, PasswordField } from './auth-screen'

export function ChoosePassword({ userId, phoneText, boundary, next }: { userId: string; phoneText: string; boundary: string | null; next: string }) {
  const [flight] = useState(() => new SingleFlight())
  const [io] = useState<ChooseIo>(() => ({
    set: (input) => call('account.setPassword', input),
    reread: async () => (await call('account.me', {})) as { userId?: string; next: 'setup' | 'done' | 'setPassword' } | null,
  }))
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const leave = (to: string) => window.location.assign(to)
  async function signOut() {
    await fetch(apiUrl('/api/auth/signout'), { method: 'POST' }).catch(() => undefined)
    leave('/login')
  }

  return (
    <form className="flex min-h-[533px] flex-col" noValidate onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true)
      setMessage(null)
      const outcome = await choosePassword(flight, io, password, boundary, userId)
      if (outcome.kind === 'busy') return
      setBusy(false)
      if (outcome.kind === 'done') leave(outcome.next === 'setup' ? `/onboarding?next=${encodeURIComponent(next)}` : next)
      else if (outcome.kind === 'signin') leave('/login')
      else if (outcome.kind === 'missing') setMessage(C.fallback)
      else setMessage(outcome.message)
    }}>
      <div className="min-w-0">
        <Mark />
        <header className="my-6 min-w-0">
          <h1 className="text-[34px] font-bold leading-[1.11] tracking-[-0.055em] text-[#211f1d]">{AUTH_COPY.setPasswordTitle}</h1>
          <p className="mt-2.5 text-[15px] leading-[1.45] text-[#625953]">{AUTH_COPY.setPasswordWhy}</p>
        </header>
        <div className="grid gap-4">
          <div className="grid gap-[7px]">
            <span className="text-[13px] font-medium leading-[17px] text-[#564d47]">{C.phoneLabel}</span>
            <div className="flex min-h-[52px] items-center rounded-xl border border-[#ddd6d1] bg-[#f8f5f3] px-3.5 text-base text-[#211f1d]" data-log="login.phone">{phoneText}</div>
          </div>
          <input type="hidden" name="username" autoComplete="username" value={phoneText} readOnly />
          <PasswordField label={AUTH_COPY.newPasswordLabel} field="new" auto="new-password" value={password} onChange={(v) => { setMessage(null); setPassword(v) }} invalid={message !== null} />
          <p className="-mt-2 text-[13px] text-[#625953]">{AUTH_COPY.passwordRule}</p>
          {message && <p className="m-0 text-[13px] leading-[1.4] text-[#9a2932]" role="alert">{message}</p>}
          <button type="submit" className={authStyles.primary} disabled={busy || !password || !boundary} aria-busy={busy || undefined}>{AUTH_COPY.savePassword}</button>
        </div>
      </div>
      <footer className="mt-auto pt-8 text-center text-sm leading-5 text-[#625953]">
        <button type="button" className={authStyles.link} onClick={() => void signOut()}>Not you? Use a different number</button>
      </footer>
    </form>
  )
}
