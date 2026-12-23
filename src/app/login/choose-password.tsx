"use client"
import { useState } from 'react'
import { send } from '@/lib/client/actions'
import { getSignedIn } from '@/api/sdk.gen'
import { setPassword as setAccountPassword, signOut as signOutSession } from '@/api/sdk.gen'
import { AUTH_COPY, AUTH_FLOW_COPY as C } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { choosePassword, type ChooseIo } from '@/lib/choose-password'
import { cn } from '@/lib/utils'
import { EP } from '@/components/emerald/styles'
import { EpButton } from '@/components/emerald/controls'
import { AuthFrame, AuthLink, authStyles, PasswordField } from './auth-screen'

export function ChoosePassword({ userId, phoneText, boundary, next }: { userId: string; phoneText: string; boundary: string | null; next: string }) {
  const [flight] = useState(() => new SingleFlight())
  const [io] = useState<ChooseIo>(() => ({
    set: (input) => send(setAccountPassword, { body: { password: input.password }, headers: { 'X-Page-Session': input.chatBoundary } }),
    reread: async () => send(getSignedIn, {}),
  }))
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const leave = (to: string) => window.location.assign(to)
  async function signOut() {
    await send(signOutSession, {}).catch(() => undefined)
    leave('/login')
  }

  return (
    <AuthFrame title={AUTH_COPY.setPasswordTitle} subtitle={AUTH_COPY.setPasswordWhy}>
    <form className="flex min-h-[420px] flex-1 flex-col" noValidate onSubmit={async (e) => {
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
        <div className="grid gap-4">
          <div className="grid gap-[7px]">
            <span className={cn('text-[13px] font-medium leading-[17px]', EP.text.secondary)}>{C.phoneLabel}</span>
            <div className={cn(EP.inputAuth, 'flex items-center text-base')} data-log="login.phone">{phoneText}</div>
          </div>
          <input type="hidden" name="username" autoComplete="username" value={phoneText} readOnly />
          <PasswordField label={AUTH_COPY.newPasswordLabel} field="new" auto="new-password" value={password} onChange={(v) => { setMessage(null); setPassword(v) }} invalid={message !== null} />
          <p className={cn('-mt-2 text-[13px]', EP.text.secondary)}>{AUTH_COPY.passwordRule}</p>
          {message && <p className={cn('m-0 text-[13px] font-medium leading-[1.4]', EP.text.title)} role="alert">{message}</p>}
          <EpButton type="submit" surface="sheet" variant="primary" size="auth" className={authStyles.submitButton} disabled={busy || !password || !boundary} aria-busy={busy || undefined}>{AUTH_COPY.savePassword}</EpButton>
        </div>
      </div>
      <footer className={cn('mt-auto pt-8 text-center text-sm leading-5', EP.text.secondary)}>
        <AuthLink onClick={() => void signOut()}>Not you? Use a different number</AuthLink>
      </footer>
    </form>
    </AuthFrame>
  )
}
