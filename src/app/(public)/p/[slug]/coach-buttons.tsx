'use client'
import { useRouter } from 'next/navigation'
import { useAction } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import { COACHES_COPY as C } from '@/lib/format'

export function CoachHeaderMessageButton({ providerId, white }: { providerId: string; white: boolean }) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <button type="button" data-log="coachPage.message" disabled={start.pending} onClick={async () => {
      const result = await start.run({ body: { providerId } })
      if (result) router.push(`/messages/${result.threadId}`)
    }}
      className={white
        ? 'flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white text-[15px] font-semibold text-[#24473B] disabled:opacity-50 md:max-w-[205px]'
        : 'flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white/15 text-[15px] font-semibold text-white disabled:opacity-50 md:max-w-[205px]'}>
      {C.message}
    </button>
  )
}
