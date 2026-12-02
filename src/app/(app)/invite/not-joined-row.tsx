"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { cn } from '@/lib/utils'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

interface Props { id: string; name: string; phone: string | null; phoneText: string | null; email: string | null; whenText: string; subject: string; message: string }

export function NotJoinedRow({ id, name, phone, phoneText, email, whenText, subject, message }: Props) {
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
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="truncate text-xs text-muted-foreground">{[contact, whenText].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {phone && (
          <Button variant="outline" size="sm" className="h-11 min-w-11" disabled={pending !== null} data-log="invite.resend"
            onClick={() => run('resend', async () => (await call('invites.text', { people: [{ phone, ...(contact ? { name } : {}) }] })).message)}>{C.resend}</Button>
        )}
        {!phone && email && (
          <a href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`} data-log="invite.resendEmail"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-11 min-w-11')}>{C.resend}</a>
        )}
        <button type="button" className="h-11 min-w-11 px-2 text-sm text-muted-foreground hover:text-foreground" disabled={pending !== null} data-log="invite.remove"
          onClick={() => run('remove', async () => { await call('clients.removeInvite', { inviteId: id }); return null })}>{C.remove}</button>
      </div>
    </li>
  )
}
