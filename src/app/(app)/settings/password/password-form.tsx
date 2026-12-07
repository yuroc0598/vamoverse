"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { CommandError, call } from '@/lib/client/api'
import { ACCOUNT_COPY } from '@/lib/format'

type Field = 'currentPassword' | 'password' | 'confirm'
const EMPTY = { currentPassword: '', password: '', confirm: '' }

export function ChangePasswordForm({ username }: { username: string }) {
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState<{ field: Field | null; message: string } | null>(null)
  const [done, setDone] = useState(false)
  const [pending, setPending] = useState(false)
  const errorFor = (field: Field) => error?.field === field ? <p className="text-sm text-red-700" role="alert">{error.message}</p> : null
  const edit = (field: Field, value: string) => { setDone(false); setError(null); setForm({ ...form, [field]: value }) }
  return (
    <form className="space-y-4" noValidate onSubmit={async (e) => {
      e.preventDefault()
      if (pending) return
      setDone(false)
      if (form.password.length < 8) return setError({ field: 'password', message: ACCOUNT_COPY.passwordTooShort })
      if (form.password !== form.confirm) return setError({ field: 'confirm', message: ACCOUNT_COPY.passwordMismatch })
      setPending(true)
      setError(null)
      try {
        await call('account.setPassword', { password: form.password, currentPassword: form.currentPassword })
        setForm(EMPTY)
        setDone(true)
      } catch (failure) {
        const field = failure instanceof CommandError ? failure.details?.field : null
        const message = failure instanceof Error ? failure.message : 'Something went wrong.'
        setError({ field: field === 'currentPassword' || field === 'password' ? field : failure instanceof CommandError && failure.reason === 'weak_password' ? 'password' : null, message })
      } finally {
        setPending(false)
      }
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
