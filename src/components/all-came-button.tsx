"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { TODO_LIST_COPY } from '@/lib/format'

export function AllCameButton({ target }: { target: { sessionId: string } | { eventId: string; dayId: string } }) {
  const router = useRouter()
  const mark = useCommand('attendance.everyoneCame')
  return (
    <Button size="sm" disabled={mark.pending} onClick={async () => {
      const result = await mark.run(target)
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>{TODO_LIST_COPY.allCame}</Button>
  )
}
