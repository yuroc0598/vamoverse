"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import { STUDENT_LABELS } from '@/lib/format'
import { cn } from '@/lib/utils'

export function MessageButton({ playerId, from, className }: { playerId: string; from: string; className?: string }) {
  const router = useRouter()
  return (
    <button type="button" data-log="person.message" onClick={async () => {
      try {
        const { threadId } = await send(startThread, { body: { playerId } })
        router.push(`/messages/${threadId}?from=${encodeURIComponent(from)}`)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    }} className={cn('inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-white px-4 text-[15px] font-semibold text-[#24473B]', className)}>{STUDENT_LABELS.message}</button>
  )
}
