"use client"
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { Button } from '@/components/ui/button'
import { epButton } from '@/components/emerald/styles'
import { send as apiSend } from '@/lib/client/actions'
import { sendInvites } from '@/api/sdk.gen'
import { INVITE_TO_SHEET_COPY as C } from '@/lib/format'
import { runWhileLive } from '@/lib/surface-life'
import { cn } from '@/lib/utils'

export interface InviteTarget { key: string; title: string; detail: string; kind?: 'private' | 'group' | 'hitting' | 'camp' | 'tournament'; target: { offeringId: string } | { eventId: string } }

export function InviteToButton({ playerIds, targets, className, tone = 'default', label = C.title }: { playerIds: string[]; targets: InviteTarget[]; className?: string; tone?: 'default' | 'emerald'; label?: string }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const surface = useThreadSurface()

  async function send() {
    const t = targets.find((x) => x.key === picked)
    if (!t) return
    setPending(true)
    await runWhileLive(surface.live, () => apiSend(sendInvites, { body: { playerIds, ...t.target } }), {
      onSuccess: (r) => {
        if (r.sent) toast.success(r.sent === 1 ? C.sentOne : C.sentMany.replace('{n}', String(r.sent)))
        for (const s of r.skipped) toast(C.skipped.replace('{name}', s.name).replace('{reason}', s.reason))
        setOpen(false)
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
      onSettled: () => setPending(false),
    })
  }

  return (
    <>
      {tone === 'emerald'
        ? <button type="button" className={cn(epButton({ surface: 'green', variant: 'secondary' }), 'min-h-9 px-3 text-sm', className)} onClick={() => { setPicked(null); setOpen(true) }} data-log="chat.inviteTo">{label}</button>
        : <Button variant="outline" size="sm" className={className} onClick={() => { setPicked(null); setOpen(true) }} data-log="chat.inviteTo">{label}</Button>}
      <Sheet title={label} open={open} onClose={close}>
        {targets.length ? (
          <div className="space-y-4">
            <ul className="divide-y overflow-hidden rounded-2xl border" role="radiogroup" aria-label={label}>
              {targets.map((t) => (
                <li key={t.key}>
                  <button type="button" role="radio" aria-checked={picked === t.key} onClick={() => setPicked(t.key)}
                    className={cn('flex min-h-14 w-full flex-col justify-center px-4 py-2 text-left hover:bg-gray-50', picked === t.key && 'bg-clay-50')}>
                    <span className="text-sm font-medium">{t.title}</span>
                    <span className="text-xs text-muted-foreground">{t.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Button className="w-full" disabled={!picked || pending} onClick={send} data-log="chat.inviteToSend">{pending ? C.sending : C.send}</Button>
          </div>
        ) : <p className="text-sm text-muted-foreground">{C.nothing}</p>}
      </Sheet>
    </>
  )
}
