"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/client/actions'
import { acceptConnection, blockConnection, declineConnection, reportConnection } from '@/api/sdk.gen'
import { ask } from '@/lib/client/ask'
import { CHAT_LABELS, CHAT_LIST_COPY, CONNECT_COPY, REQUEST_COPY as C } from '@/lib/format'

export function RequestActions({ requestId, name }: { requestId: string; name: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const run = async (job: () => Promise<string | null>, done: string | null) => {
    setPending(true)
    try {
      const to = await job()
      if (done) toast.success(done)
      router.push(to ?? '/messages')
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setPending(false)
    }
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={pending} data-log="request.accept" onClick={() => run(async () => `/messages/${(await send(acceptConnection, { path: { requestId } })).threadId}`, null)}>{CONNECT_COPY.accept}</Button>
        <Button variant="outline" disabled={pending} data-log="request.decline" onClick={() => run(async () => { await send(declineConnection, { path: { requestId } }); return null }, CHAT_LIST_COPY.declined)}>{CONNECT_COPY.decline}</Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" className="text-red-700" disabled={pending} data-log="request.block"
          onClick={async () => { if (await ask(C.blockConfirm.replace('{name}', name), CHAT_LABELS.block)) await run(async () => { await send(blockConnection, { path: { requestId } }); return null }, CHAT_LIST_COPY.blocked) }}>{CHAT_LABELS.block}</Button>
        <Button variant="ghost" className="text-red-700" disabled={pending} data-log="request.report"
          onClick={async () => { if (await ask(C.reportConfirm.replace('{name}', name), CHAT_LABELS.report)) await run(async () => { await send(reportConnection, { path: { requestId }, body: {} }); return null }, CHAT_LIST_COPY.reported) }}>{CHAT_LABELS.report}</Button>
      </div>
    </div>
  )
}
