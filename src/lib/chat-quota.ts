import type { ThreadFollow } from '@/api/types.gen'

export type DirectFollow = ThreadFollow

export type FollowBannerKind = 'stranger' | 'following' | 'followedBy'

export function followBannerKind(follow: DirectFollow | null, comingBooking: boolean): FollowBannerKind | null {
  if (!follow || follow.connected || comingBooking) return null
  if (!follow.following && !follow.followedBy) return 'stranger'
  if (follow.following) return 'following'
  return 'followedBy'
}

export interface FollowBannerCopy {
  title: string
  body: string
  button: 'Follow' | 'Follow back' | null
}

export function followBannerCopy(kind: FollowBannerKind, peerFirst: string): FollowBannerCopy {
  if (kind === 'following')
    return { title: `You follow ${peerFirst}`, body: `You’re connected when ${peerFirst} follows you back. Until then, each of you can send 3 messages.`, button: null }
  if (kind === 'followedBy')
    return { title: `${peerFirst} follows you`, body: 'Follow back to connect. Until then, each of you can send 3 messages.', button: 'Follow back' }
  return { title: 'You’re not connected yet', body: 'Follow each other to connect. Until then, each of you can send 3 messages.', button: 'Follow' }
}

export function quotaCounterText(left: number): string {
  return `${left} of 3 messages left until you’re connected`
}

export function quotaLimitText(peerFirst: string): string {
  return `You sent 3 messages. You can write more once you and ${peerFirst} follow each other.`
}

export function sendRefusalText(reason: string | undefined, peerFirst: string): string | null {
  if (reason === 'limit_reached') return `${quotaLimitText(peerFirst)} Nothing was sent.`
  if (reason === 'blocked_pair') return `You can’t message ${peerFirst} any more. Nothing was sent.`
  return null
}
