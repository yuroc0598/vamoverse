'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { send as apiSend } from '@/lib/client/actions'
import { sendInvites } from '@/api/sdk.gen'
import type { InviteTarget } from '@/components/chat/invite-to'
import { INVITE_TO_SHEET_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export function InviteSessionPick({ playerIds, targets, onSent }: { playerIds: string[]; targets: InviteTarget[]; onSent?: () => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  async function send() {
    const t = targets.find((x) => x.key === picked)
    if (!t) return
    setPending(true)
    try {
      const r = await apiSend(sendInvites, { body: { playerIds, ...t.target } })
      if (r.sent) toast.success(r.sent === 1 ? C.sentOne : C.sentMany.replace('{n}', String(r.sent)))
      for (const s of r.skipped) toast(C.skipped.replace('{name}', s.name).replace('{reason}', s.reason))
      onSent?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }
  if (targets.length === 0) return <p className="text-sm text-muted-foreground">{C.nothing}</p>
  return (
    <div className="space-y-4">
      <ul className="divide-y overflow-hidden rounded-2xl border" role="radiogroup" aria-label={C.title}>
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
      <button type="button" data-log="person.inviteSend" disabled={!picked || pending} onClick={send}
        className="flex h-11 w-full items-center justify-center rounded-full bg-[#4F7463] text-[15px] font-semibold text-white disabled:opacity-50">
        {pending ? C.sending : C.send}
      </button>
    </div>
  )
}
