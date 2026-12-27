'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/client/actions'
import { answerHostInvite } from '@/api/sdk.gen'
import { hostInviteAnswerEnd } from '@/lib/host-invite'

export function HostInviteAnswer({ eventId, eventTitle, backHref, backLabel }: { eventId: string; eventTitle: string; backHref: string; backLabel: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [end, setEnd] = useState<string | null>(null)
  async function answer(accept: boolean) {
    if (busy) return
    setBusy(true)
    try {
      await send(answerHostInvite, { path: { eventId }, body: { accept } })
      if (accept) {
        router.refresh()
        return
      }
      setEnd(`You declined to co-host ${eventTitle}.`)
    } catch (error) {
      const done = hostInviteAnswerEnd(error)
      if (done.terminal) setEnd(done.text)
      else toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  if (end) {
    return (
      <div className="space-y-4">
        <p className="text-[15px]">{end}</p>
        <Link href={backHref} className="text-sm font-medium underline">{backLabel}</Link>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy} onClick={() => void answer(true)}>Accept</Button>
      <Button variant="outline" disabled={busy} onClick={() => void answer(false)}>Decline</Button>
    </div>
  )
}
