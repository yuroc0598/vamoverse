"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { call, CommandError } from '@/lib/client/api'
import { ME_EDIT_COPY as C } from '@/lib/format'
import { R4_PRIMARY } from '@/components/r4-buttons'

export function NameEditSheet({ name, username, open, onClose }: { name: string; username: string | null; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const [form, setForm] = useState({ name, username: username ?? '' })
  const [errors, setErrors] = useState<{ name?: string; username?: string }>({})
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (open) {
      setForm({ name, username: username ?? '' })
      setErrors({})
    }
  }, [open, name, username])
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const nextName = form.name.trim()
    const nextUsername = form.username.trim().replace(/^@/, '')
    if (!nextName) return setErrors({ name: C.nameNeeded })
    const input: { displayName?: string; username?: string } = {}
    if (nextName !== name) input.displayName = nextName
    if (nextUsername !== (username ?? '')) input.username = nextUsername
    if (!input.displayName && input.username === undefined) return onClose()
    setPending(true)
    try {
      await call('account.update', input)
      onClose()
      toast.success(C.saved)
      router.refresh()
    } catch (error) {
      const field = error instanceof CommandError ? error.details?.field : undefined
      const message = error instanceof Error ? error.message.replace(/^[\w.]+: /, '') : 'Something went wrong.'
      if (field === 'username' || (error instanceof CommandError && error.reason?.startsWith('username'))) setErrors({ username: message })
      else if (field === 'displayName') setErrors({ name: message })
      else if (input.username !== undefined && !input.displayName) setErrors({ username: message })
      else toast.error(message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Sheet title={C.edit} open={open} onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div>
          <TextField label={C.name} value={form.name} autoComplete="name" onChange={(e) => setForm({ ...form, name: e.target.value })} aria-invalid={Boolean(errors.name)} />
          {errors.name && <p role="alert" className="mt-1 text-sm text-red-700">{errors.name}</p>}
        </div>
        <div>
          <label htmlFor="me-username" className="text-sm font-medium">{C.username}</label>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="text-lg text-muted-foreground" aria-hidden>@</span>
            <input id="me-username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })}
              autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={Boolean(errors.username)}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
          </div>
          {errors.username && <p role="alert" className="mt-1 text-sm text-red-700">{errors.username}</p>}
        </div>
        <Button className={`w-full ${R4_PRIMARY}`} disabled={pending} data-log="me.saveName">{pending ? C.saving : C.save}</Button>
      </form>
    </Sheet>
  )
}
