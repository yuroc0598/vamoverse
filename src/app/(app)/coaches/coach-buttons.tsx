'use client'
import { useRouter } from 'next/navigation'
import { useAction } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import { COACHES_COPY as C } from '@/lib/format'

export function CoachMessageButton({ providerId }: { providerId: string }) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <button type="button" data-log="coaches.message" data-provider={providerId} disabled={start.pending} onClick={async () => {
      const result = await start.run({ body: { providerId } })
      if (result) router.push(`/messages/${result.threadId}`)
    }}
      className="relative flex h-9 flex-1 items-center justify-center rounded-full bg-[#E8F0EB] px-4 text-sm font-semibold text-[#24473B] before:absolute before:-inset-y-[4px] before:inset-x-0 before:content-['']">
      {C.message}
    </button>
  )
}
