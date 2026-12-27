"use client"
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import { SESSIONS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export function MessageCoachButton({ providerId, name }: { providerId: string; name: string }) {
  const router = useRouter()
  return (
    <button type="button" data-log="session.messageCoach" onClick={async () => {
      try {
        const { threadId } = await send(startThread, { body: { providerId } })
        router.push(`/messages/${threadId}`)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    }} className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'w-full')}>
      <MessageCircle aria-hidden className="h-5 w-5" />{C.messageCoach.replace('{name}', name)}
    </button>
  )
}
