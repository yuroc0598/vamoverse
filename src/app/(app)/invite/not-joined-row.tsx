"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/client/actions'
import { removeClientInvite, resendShareText, textInvites } from '@/api/sdk.gen'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

interface Props { id: string; name: string; phone: string | null; phoneText: string | null; email: string | null; whenText: string; subject: string; message: string; sent: boolean; sendId: string }

export function NotJoinedRow({ id, name, phone, phoneText, email, whenText, subject, message, sent, sendId }: Props) {
  const router = useRouter()
  const [pending, setPending] = useState<'resend' | 'remove' | null>(null)
  const contact = name === phoneText ? null : phoneText ?? email
  const run = async (what: 'resend' | 'remove', job: () => Promise<string | null>) => {
    setPending(what)
    try {
      const message = await job()
      if (message) toast.success(message)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(null)
    }
  }
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-medium">{name}</div>
        {contact && <div className="break-all text-xs text-muted-foreground">{contact}</div>}
        <div className="text-xs text-muted-foreground">{whenText}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {phone && (
          <Button variant="outline" size="sm" className="h-11 min-w-11" disabled={pending !== null} data-log="invite.resend"
            onClick={() => run('resend', async () => sent
              ? (await send(textInvites, { body: { people: [{ phone, ...(contact ? { name } : {}) }] } })).message
              : (await send(resendShareText, { path: { inviteId: sendId } }), null))}>{sent ? C.resend : C.send}</Button>
        )}
        {!phone && email && (
          <Button variant="outline" size="sm" className="h-11 min-w-11" data-log="invite.resendEmail"
            onClick={() => { window.location.href = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}` }}>{sent ? C.resend : C.send}</Button>
        )}
        <button type="button" className="flex h-11 min-w-11 items-center justify-center px-2 text-sm text-muted-foreground hover:text-foreground" disabled={pending !== null} data-log="invite.remove"
          onClick={() => run('remove', async () => { await send(removeClientInvite, { path: { inviteId: id } }); return null })}>{C.remove}</button>
      </div>
    </li>
  )
}
