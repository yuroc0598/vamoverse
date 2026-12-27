'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/sheet'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { sendShareText } from '@/api/sdk.gen'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

// Build 83 E-web (mirror E-iOS TextInviteSheet): one phone number in, your
// page link out by text. Own component; opened from the share page.
import { SHARE_PAGE_COPY as S } from '@/lib/client/share-link'

export function validInvitePhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 || (digits.length === 11 && digits.startsWith('1'))
}

export function TextInviteShare({ trigger, link }: { trigger?: (open: () => void) => React.ReactNode; link?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (sending) return
    if (!validInvitePhone(phone)) {
      setError(C.badDigits)
      return
    }
    setSending(true)
    setError(null)
    try {
      await send(sendShareText, { body: { phone: phone.trim() } }, crypto.randomUUID())
      setPhone('')
      setOpen(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^[\w.]+: /, '') : 'Something went wrong.')
      if (!(err instanceof ApiError)) toast.error('Something went wrong.')
    } finally {
      setSending(false)
    }
  }
  return (
    <>
      {trigger ? trigger(() => setOpen(true)) : (
        <Button type="button" className="w-full" data-log="share.textInvite" onClick={() => setOpen(true)}>{C.textInvite}</Button>
      )}
      <Sheet title={C.textInvite} open={open} onClose={() => setOpen(false)}>
        {link && <p className="mb-3 text-sm text-muted-foreground">{S.textInviteBody}</p>}
        {link && <p className="mb-3 truncate rounded-xl border bg-background px-4 py-2.5 text-sm">{link}</p>}
        <form onSubmit={submit} className="space-y-3" noValidate>
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="share-invite-phone">{C.phone}</label>
            <input id="share-invite-phone" value={phone} placeholder={C.phone} type="tel" inputMode="tel" autoComplete="tel" aria-invalid={Boolean(error)}
              onChange={(e) => { setPhone(e.target.value); setError(null) }}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          </div>
          <Button className="w-full" disabled={sending} data-log="share.textInvite.send">{sending ? C.sending : C.send}</Button>
          <p className="text-xs text-muted-foreground">{C.textInviteFootnote}</p>
        </form>
      </Sheet>
    </>
  )
}
