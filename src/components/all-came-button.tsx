"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { markEveryoneCame, markEveryoneCameToEvent } from '@/api/sdk.gen'
import { TODO_LIST_COPY } from '@/lib/format'

export function AllCameButton({ target }: { target: { sessionId: string } | { eventId: string; dayId: string } }) {
  const router = useRouter()
  const markSession = useAction(markEveryoneCame)
  const markDay = useAction(markEveryoneCameToEvent)
  return (
    <Button size="sm" disabled={markSession.pending || markDay.pending} onClick={async () => {
      const result = 'sessionId' in target
        ? await markSession.run({ path: { sessionId: target.sessionId }, body: {} })
        : await markDay.run({ path: { eventId: target.eventId, dayId: target.dayId }, body: {} })
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>{TODO_LIST_COPY.allCame}</Button>
  )
}
