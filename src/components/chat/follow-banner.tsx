"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { followPerson } from '@/api/sdk.gen'
import { followBannerCopy, followBannerKind, type DirectFollow } from '@/lib/chat-quota'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export function FollowBanner({ follow, peerFirst, peerUserId, comingBooking }: {
  follow: DirectFollow | null
  peerFirst: string
  peerUserId: string | null
  comingBooking: boolean
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const kind = followBannerKind(follow, comingBooking)
  if (!kind) return null
  const copy = followBannerCopy(kind, peerFirst)
  const showButton = copy.button !== null && peerUserId !== null

  async function run() {
    if (!peerUserId || pending) return
    setPending(true)
    try {
      await send(followPerson, { body: { userId: peerUserId } })
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mb-2 flex items-center gap-2 rounded-[10px] bg-[#F1F6F3] px-3 py-2">
      <div className="min-w-0 flex-1">
        <b className={cn('block text-sm', EP.text.title)}>{copy.title}</b>
        <small className={cn('block text-xs', EP.text.secondary)}>{copy.body}</small>
      </div>
      {showButton && (
        <button type="button" disabled={pending} onClick={() => void run()} data-log={kind === 'followedBy' ? 'chat.followBack' : 'chat.follow'}
          className="flex h-11 shrink-0 items-center rounded-[10px] bg-[#4F7463] px-4 text-[13px] font-semibold text-white disabled:opacity-50">{copy.button}</button>
      )}
    </div>
  )
}
