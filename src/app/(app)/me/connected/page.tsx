import { listConnected, listFollowers, listFollowing } from '@/api/sdk.gen'
import { FollowList, type FollowCounts } from '@/components/follow-list'
import { ME_PROFILE_COPY as C, ME_TABS_COPY as T } from '@/lib/format'
import { ProfileShell } from '@/app/(app)/settings/profile/profile-shell'
import { everything } from '@/web/ask'
import { requireOnboarded } from '@/web/guards'

export const metadata = { title: `${C.connected} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function ConnectedPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireOnboarded()
  const q = ((await searchParams).q ?? '').slice(0, 80)
  const [items, following, followers] = await Promise.all([everything(listConnected, {}), everything(listFollowing, {}), everything(listFollowers, {})])
  const counts: FollowCounts = { following: following.length, followers: followers.length, connected: items.length }
  return (
    <ProfileShell title={C.connected} backHref="/me" backLabel={T.me}>
      <FollowList tab="connected" items={items} q={q} counts={counts} />
    </ProfileShell>
  )
}
