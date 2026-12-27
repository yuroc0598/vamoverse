import { listConnected, listFollowers, listFollowing, markFollowersSeen } from '@/api/sdk.gen'
import { FollowList, type FollowCounts } from '@/components/follow-list'
import { ME_PROFILE_COPY as C, ME_TABS_COPY as T } from '@/lib/format'
import { ProfileShell } from '@/app/(app)/settings/profile/profile-shell'
import { ask, everything } from '@/web/ask'
import { requireOnboarded } from '@/web/guards'

export const metadata = { title: `${C.followers} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function FollowersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireOnboarded()
  const q = ((await searchParams).q ?? '').slice(0, 80)
  const [items, following, connected] = await Promise.all([everything(listFollowers, {}), everything(listFollowing, {}), everything(listConnected, {})])
  const counts: FollowCounts = { following: following.length, followers: items.length, connected: connected.length }
  try {
    await ask(markFollowersSeen, {})
  } catch {
    /* the dot clears on the next visit */
  }
  return (
    <ProfileShell title={C.followers} backHref="/me" backLabel={T.me}>
      <FollowList tab="followers" items={items} q={q} counts={counts} />
    </ProfileShell>
  )
}
