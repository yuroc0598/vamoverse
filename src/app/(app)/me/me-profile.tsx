"use client"
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { PhotoButton } from '@/components/photo-sheet'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { call, CommandError } from '@/lib/client/api'
import { ME_EDIT_COPY as C } from '@/lib/format'
import { AdultQrShare } from './adult-qr-share'
import { ProviderShare } from './provider-share'

export function MeProfile({ name, username, detail, detailPath, photoUrl, qr, providerShare }: { name: string; username: string | null; detail: string | null; detailPath: string | null; photoUrl: string | null; qr?: { boundary: string; origin: string } | null; providerShare?: { url: string; text: string; qr: string | null } | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ name, username: username ?? '' })
  const [errors, setErrors] = useState<{ name?: string; username?: string }>({})
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  function start() {
    setForm({ name, username: username ?? '' })
    setErrors({})
    setOpen(true)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const nextName = form.name.trim()
    const nextUsername = form.username.trim().replace(/^@/, '')
    if (!nextName) return setErrors({ name: C.nameNeeded })
    const input: { displayName?: string; username?: string } = {}
    if (nextName !== name) input.displayName = nextName
    if (nextUsername !== (username ?? '')) input.username = nextUsername
    if (!input.displayName && input.username === undefined) return setOpen(false)
    setPending(true)
    try {
      await call('account.update', input)
      setOpen(false)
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
    <div className="flex min-h-[112px] items-center gap-4 border-y bg-white px-4 py-3.5">
      <PhotoButton name={name} photoUrl={photoUrl} size={72} shape="square" />
      <div className="min-w-0">
      <button type="button" onClick={start} aria-label={C.editLabel} className="block text-left" data-log="me.editName">
        <span className="block text-[clamp(1.28rem,3.1vw,1.7rem)] font-[740] leading-[1.15] tracking-[-0.035em] [overflow-wrap:anywhere]">{name}</span>
        {username && <span className="block text-sm text-muted-foreground">@{username}</span>}
      </button>
      {detail && (detailPath
        ? <Link href={detailPath} className="mt-0.5 inline-block text-sm text-muted-foreground hover:underline">{detail} ›</Link>
        : <span className="mt-0.5 block text-sm text-muted-foreground">{detail}</span>)}
      </div>
      {providerShare ? <ProviderShare url={providerShare.url} text={providerShare.text} qr={providerShare.qr} /> : qr && <AdultQrShare key={qr.boundary} boundary={qr.boundary} origin={qr.origin} />}
      <Sheet title={C.edit} open={open} onClose={close}>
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
          <Button className="w-full" disabled={pending} data-log="me.saveName">{pending ? C.saving : C.save}</Button>
        </form>
      </Sheet>
    </div>
  )
}
