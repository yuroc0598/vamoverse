import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Rocket } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { HubBlock, HubItem, HubRow, SubHeader } from '@/components/hub-rows'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, ME_TABS_COPY, MY_PAGE_COPY as C } from '@/lib/format'
import { MY_PAGE_ORIGIN, ownRating, START_COACHING_PATH, startCoachingEligible } from '@/lib/my-page'
import { canAddFirstChild } from '@/lib/settings-layout'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MyPage() {
  const actor = await requireOnboarded()
  if (actor.providerId) redirect('/me/public')
  const run = runAs(actor)
  const [me, account] = await Promise.all([run('me.get', {}).catch(() => null), run('account.get', {})])
  const rating = ownRating(me?.groups.find((g) => g.key === 'you')?.rows.find((r) => r.key === 'profile')?.detail, ME_COPY.addRating)
  const noChildren = me ? await canAddFirstChild(async () => me) : false
  const name = account.displayName || actor.displayName
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <SubHeader href="/me" back={ME_TABS_COPY.me} title={C.title} />
      <div className="flex min-h-[92px] items-center gap-3.5 border-y bg-white px-4 py-3.5">
        <Avatar name={name} photoUrl={account.photoUrl} size={72} shape="square" className="border border-[#ededee]" />
        <div className="min-w-0 flex-1">
          <p className="text-[clamp(1.28rem,3.1vw,1.7rem)] font-[740] leading-[1.15] tracking-[-0.035em] [overflow-wrap:anywhere]">{name}</p>
          {account.username && <p className="text-sm text-muted-foreground">@{account.username}</p>}
          {rating && <p className="text-sm text-muted-foreground">{rating}</p>}
        </div>
        <Link href={`/settings/profile?from=${MY_PAGE_ORIGIN}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex h-11 shrink-0')} data-log="myPage.edit">{C.edit}</Link>
      </div>
      {startCoachingEligible(actor, noChildren) && (
        <HubBlock label={C.startCoaching}><HubItem><HubRow href={START_COACHING_PATH} icon={Rocket} title={C.startCoaching} chevron dataLog="myPage.startCoaching" /></HubItem></HubBlock>
      )}
    </div>
  )
}
