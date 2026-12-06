"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { CommandError, call, useCommand } from '@/lib/client/api'
import { ACCOUNT_COPY, CONFIRM_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function ChangePasswordForm({ username }: { username: string }) {
  const [form, setForm] = useState({ currentPassword: '', password: '' })
  const [error, setError] = useState<{ field: 'currentPassword' | 'password' | null; message: string } | null>(null)
  const [done, setDone] = useState(false)
  const [pending, setPending] = useState(false)
  const errorFor = (field: 'currentPassword' | 'password') => error?.field === field ? <p className="text-sm text-red-700" role="alert">{error.message}</p> : null
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      setPending(true)
      setError(null)
      setDone(false)
      const input = { password: form.password, currentPassword: form.currentPassword }
      try {
        await call('account.setPassword', input)
        setForm({ currentPassword: '', password: '' })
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
      <TextField label={ACCOUNT_COPY.currentPassword} type="password" autoComplete="current-password" value={form.currentPassword}
        onChange={(e) => { setDone(false); setForm({ ...form, currentPassword: e.target.value }) }} />
      {errorFor('currentPassword')}
      <TextField label={ACCOUNT_COPY.newPassword} type="password" autoComplete="new-password" required hint={ACCOUNT_COPY.newPasswordHint} value={form.password}
        onChange={(e) => { setDone(false); setForm({ ...form, password: e.target.value }) }} />
      {errorFor('password')}
      {error && !error.field && <p className="text-sm text-red-700" role="alert">{error.message}</p>}
      {done && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-900" role="status">{ACCOUNT_COPY.passwordChanged}</p>}
      <Button disabled={pending}>{pending ? ACCOUNT_COPY.savingPassword : ACCOUNT_COPY.savePassword}</Button>
    </form>
  )
}

export function DeleteAccount() {
  const router = useRouter()
  const remove = useCommand('account.delete')
  return (
    <Button variant="outline" disabled={remove.pending} onClick={async () => {
      if (!(await ask(ACCOUNT_COPY.deleteConfirm, CONFIRM_COPY.delete))) return
      if (await remove.run({ confirm: 'DELETE' })) {
        await fetch('/api/auth/signout', { method: 'POST' })
        router.replace('/')
      }
    }}>Delete my account</Button>
  )
}
