"use client"
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'

export function StartThreadButton({ target, label = 'Message', variant = 'outline', className }: {
  // sessionId opens a repeating series' per-date chat (server gated); cast at the call until the registry carries it.
  target: { playerId: string } | { offeringId: string } | { providerId: string } | { eventId: string } | { registrationId: string } | { sessionId: string }
  label?: string
  variant?: 'outline' | 'ghost' | 'default'
  className?: string
}) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <Button size="sm" className={className ?? 'h-11'} variant={variant} disabled={start.pending} onClick={async () => {
      const result = await start.run({ body: target })
      if (result) router.push(`/messages/${result.threadId}`)
    }}>
      <MessageCircle className="mr-1.5 h-4 w-4" aria-hidden />{label}
    </Button>
  )
}
