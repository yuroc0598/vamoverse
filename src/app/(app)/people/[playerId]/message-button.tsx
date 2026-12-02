"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { STUDENT_LABELS } from '@/lib/format'

export function MessageButton({ playerId }: { playerId: string }) {
  const router = useRouter()
  return (
    <Button size="sm" data-log="person.message" onClick={async () => {
      try {
        const { threadId } = await call('messages.start', { playerId })
        router.push(`/messages/${threadId}`)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    }}>{STUDENT_LABELS.message}</Button>
  )
}
