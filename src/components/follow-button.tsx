'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAction } from '@/lib/client/actions'
import { choose } from '@/lib/client/choose'
import { followPerson, unfollowPerson } from '@/api/sdk.gen'
import { FOLLOW_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export type FollowRel = { following: boolean; followedBy: boolean; connected: boolean }

export const followLabel = (rel: FollowRel): string =>
  rel.connected ? C.connected : rel.following ? C.following : rel.followedBy ? C.followBack : C.follow

const TAP = 'relative before:absolute before:-inset-y-[4px] before:inset-x-0 before:content-[\'\']'

export function FollowButton({ userId, name, initial, variant, log, blocked = false, connectedAsFollowing = false }: {
  userId: string
  name: string
  initial: FollowRel
  variant: 'pill' | 'header' | 'corner' | 'coach' | 'card'
  log: string
  blocked?: boolean
  connectedAsFollowing?: boolean
}) {
  const [rel, setRel] = useState(initial)
  const follow = useAction(followPerson)
  const unfollow = useAction(unfollowPerson)
  const first = name.trim().split(/\s+/)[0] || name
  const pending = follow.pending || unfollow.pending

  async function runFollow() {
    const wasFollowedBy = rel.followedBy
    const result = await follow.run({ body: { userId } })
    if (result === undefined) return
    setRel({ following: true, followedBy: wasFollowedBy, connected: wasFollowedBy })
    toast.success(wasFollowedBy ? C.followedBack.replace('{name}', first) : C.followed.replaceAll('{name}', first))
  }
  async function runUnfollow(notice: boolean) {
    const result = await unfollow.run({ path: { userId } })
    if (result === undefined) return
    setRel({ following: false, followedBy: rel.followedBy, connected: false })
    if (notice) toast.success(C.unfollowed.replace('{name}', first))
  }

  async function onTap() {
    if (blocked) {
      toast.success(C.cantFollow.replace('{name}', first))
      return
    }
    if (!rel.following) {
      void runFollow()
      return
    }
    if (!rel.connected) {
      void runUnfollow(true)
      return
    }
    const pick = await choose(C.unfollowConnected, { unfollow: C.unfollowYes, back: C.back }, ['unfollow', 'back'],
      C.unfollowTitle.replace('{name}', first), { tones: { unfollow: 'danger' } })
    if (pick === 'unfollow') void runUnfollow(false)
  }

  return (
    <button type="button" data-log={log} disabled={pending} onClick={() => void onTap()}
      className={variant === 'header'
        ? 'flex h-11 w-[171px] items-center justify-center rounded-full bg-white text-[15px] font-semibold text-[#24473B] disabled:opacity-50 md:w-[205px]'
        : variant === 'coach'
          ? 'flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white/15 text-[15px] font-semibold text-white disabled:opacity-50 md:max-w-[205px]'
          : variant === 'corner'
            ? cn('flex h-9 shrink-0 items-center justify-center rounded-full bg-white/15 px-4 text-sm font-semibold text-white disabled:opacity-50', TAP)
            : variant === 'card'
              ? cn('flex h-11 w-full items-center justify-center rounded-full text-[15px] font-semibold disabled:opacity-50',
                rel.following ? 'bg-[#ECEEED] text-[#1D2124]' : 'bg-[#4F7463] text-white')
              : cn('flex h-9 shrink-0 items-center justify-center rounded-full px-4 text-sm font-semibold disabled:opacity-50', TAP,
                rel.following ? 'bg-[#ECEEED] text-[#1D2124]' : 'bg-[#4F7463] text-white')}>
      {connectedAsFollowing && rel.connected ? C.following : followLabel(rel)}
    </button>
  )
}
