import { listConnected, listFollowers, listFollowing } from '@/api/sdk.gen'
import { FollowList, type FollowCounts } from '@/components/follow-list'
import { ME_PROFILE_COPY as C, ME_TABS_COPY as T } from '@/lib/format'
import { ProfileShell } from '@/app/(app)/settings/profile/profile-shell'
import { everything } from '@/web/ask'
import { requireOnboarded } from '@/web/guards'

export const metadata = { title: `${C.following} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function FollowingPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireOnboarded()
  const q = ((await searchParams).q ?? '').slice(0, 80)
  const [items, followers, connected] = await Promise.all([everything(listFollowing, {}), everything(listFollowers, {}), everything(listConnected, {})])
  const counts: FollowCounts = { following: items.length, followers: followers.length, connected: connected.length }
  return (
    <ProfileShell title={C.following} backHref="/me" backLabel={T.me}>
      <FollowList tab="following" items={items} q={q} counts={counts} />
    </ProfileShell>
  )
}
