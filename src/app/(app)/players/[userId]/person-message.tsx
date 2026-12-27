'use client'
import { useRouter } from 'next/navigation'
import { useAction } from '@/lib/client/actions'
import { startThread } from '@/api/sdk.gen'
import { COACHES_COPY as C } from '@/lib/format'

export function PersonMessageButton({ userId, white = false }: { userId: string; white?: boolean }) {
  const router = useRouter()
  const start = useAction(startThread)
  return (
    <button type="button" data-log="person.message" disabled={start.pending} onClick={async () => {
      const result = await start.run({ body: { userId } })
      if (result) router.push(`/messages/${result.threadId}`)
    }}
      className={white
        ? 'flex h-11 w-[171px] items-center justify-center rounded-full bg-white text-[15px] font-semibold text-[#24473B] disabled:opacity-50 md:w-[205px]'
        : 'flex h-11 w-[171px] items-center justify-center rounded-full bg-white/15 text-[15px] font-semibold text-white disabled:opacity-50 md:w-[205px]'}>
      {C.message}
    </button>
  )
}
