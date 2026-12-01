"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, TextField } from '@/components/ui/field'
import { CommandError, call, useCommand } from '@/lib/client/api'
import { ACCOUNT_COPY, COACH_LESSON_COPY, CONFIRM_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function AccountForm(props: { displayName: string; email: string }) {
  const router = useRouter()
  const save = useCommand('account.update')
  const [form, setForm] = useState({ displayName: props.displayName, email: props.email })
  const [saved, setSaved] = useState(false)
  const edit = (next: typeof form) => { setSaved(false); setForm(next) }
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setSaved(false)
      if (await save.run({ displayName: form.displayName, email: form.email.trim() || null })) {
        setSaved(true)
        router.refresh()
      }
    }}>
      <TextField label="Name" required value={form.displayName} onChange={(e) => edit({ ...form, displayName: e.target.value })} />
      <TextField label={ACCOUNT_COPY.emailLabel} type="email" autoComplete="email" hint={form.email.trim() ? ACCOUNT_COPY.emailHint : undefined} value={form.email} onChange={(e) => edit({ ...form, email: e.target.value })} />
      <div className="flex items-center gap-3">
        <Button disabled={save.pending}>{save.pending ? 'Saving…' : 'Save'}</Button>
        {saved && <p className="text-sm font-medium text-green-800" role="status">{COACH_LESSON_COPY.saved}</p>}
      </div>
    </form>
  )
}

export function NotificationsForm(props: { hasEmail: boolean; notifyEmail: boolean; notifySms: boolean; notifyPush: boolean; hasPhone: boolean }) {
  const router = useRouter()
  const save = useCommand('account.update', { success: 'Saved' })
  const [form, setForm] = useState({ notifyEmail: props.notifyEmail, notifySms: props.notifySms, notifyPush: props.notifyPush })
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const { notifyEmail, ...rest } = form
      if (await save.run(props.hasEmail ? { ...rest, notifyEmail } : rest)) router.refresh()
    }}>
      <fieldset className="space-y-2">
        <legend className="sr-only">{ACCOUNT_COPY.notificationsTitle}</legend>
        {props.hasEmail
          ? <CheckboxField label="Email" checked={form.notifyEmail} onChange={(e) => setForm({ ...form, notifyEmail: e.target.checked })} />
          : <p className="text-sm text-muted-foreground">{ACCOUNT_COPY.addEmailForEmails}</p>}
        <CheckboxField label="Text message" hint={props.hasPhone ? undefined : 'Sign in with your phone number to get texts.'}
          checked={form.notifySms} disabled={!props.hasPhone} onChange={(e) => setForm({ ...form, notifySms: e.target.checked })} />
        <CheckboxField label="Push notifications" hint="On iPhones with the Vamoverse app, after you allow notifications."
          checked={form.notifyPush} onChange={(e) => setForm({ ...form, notifyPush: e.target.checked })} />
      </fieldset>
      <Button disabled={save.pending}>{save.pending ? 'Saving…' : 'Save'}</Button>
    </form>
  )
}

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
