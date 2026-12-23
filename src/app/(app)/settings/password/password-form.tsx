"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { send } from '@/lib/client/actions'
import { setPassword as setAccountPassword } from '@/api/sdk.gen'
import { ACCOUNT_COPY } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { changePassword, type PasswordField, type PasswordIo } from '@/lib/password-change'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

const EMPTY = { currentPassword: '', password: '', confirm: '' }

export function ChangePasswordForm({ username, boundary }: { username: string; boundary: string | null }) {
  const [flight] = useState(() => new SingleFlight())
  const [io] = useState<PasswordIo>(() => ({
    setPassword: (input) => send(setAccountPassword, { body: { password: input.password, currentPassword: input.currentPassword }, headers: { 'X-Page-Session': input.chatBoundary } }),
  }))
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState<{ field: PasswordField | null; message: string } | null>(null)
  const [done, setDone] = useState(false)
  const [pending, setPending] = useState(false)
  const errorFor = (field: PasswordField) => error?.field === field ? <p className="text-sm text-red-700" role="alert">{error.message}</p> : null
  const edit = (field: PasswordField, value: string) => { setDone(false); setError(null); setForm({ ...form, [field]: value }) }
  if (!boundary) return <p className="text-sm text-red-700" role="alert">{PROFILE_FIELD_COPY.session}</p>
  return (
    <form className="space-y-4" noValidate onSubmit={async (e) => {
      e.preventDefault()
      setDone(false)
      setPending(true)
      setError(null)
      const outcome = await changePassword(flight, io, form, boundary)
      if (outcome.kind === 'busy') return
      setPending(false)
      if (outcome.kind === 'done') { setForm(EMPTY); setDone(true) }
      else if (outcome.kind === 'invalid') setError({ field: outcome.field, message: outcome.message })
      else if (outcome.kind === 'session') setError({ field: null, message: outcome.message })
      else if (outcome.kind === 'refused') setError({ field: outcome.field, message: outcome.message })
    }}>
      <input type="hidden" name="username" autoComplete="username" value={username} readOnly />
      <TextField label={ACCOUNT_COPY.currentPassword} type="password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => edit('currentPassword', e.target.value)} />
      {errorFor('currentPassword')}
      <TextField label={ACCOUNT_COPY.newPassword} type="password" autoComplete="new-password" required hint={ACCOUNT_COPY.newPasswordHint} value={form.password} onChange={(e) => edit('password', e.target.value)} />
      {errorFor('password')}
      <TextField label={ACCOUNT_COPY.confirmPassword} type="password" autoComplete="new-password" required value={form.confirm} onChange={(e) => edit('confirm', e.target.value)} />
      {errorFor('confirm')}
      {error && !error.field && <p className="text-sm text-red-700" role="alert">{error.message}</p>}
      {done && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-900" role="status">{ACCOUNT_COPY.passwordChanged}</p>}
      <Button disabled={pending}>{pending ? ACCOUNT_COPY.savingPassword : ACCOUNT_COPY.savePassword}</Button>
    </form>
  )
}
