import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Avatar } from '@/components/avatar'
import { SubHeader } from '@/components/hub-rows'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, ME_TABS_COPY, MY_PAGE_COPY as C } from '@/lib/format'
import { MY_PAGE_ORIGIN, myRole, ownRating, START_COACHING_FROM_MY_PAGE, startCoachingEligible } from '@/lib/my-page'
import { canAddFirstChild } from '@/lib/settings-layout'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

const outlined = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex h-11 w-full items-center justify-center rounded-lg border-clay-500 bg-white text-clay-500 shadow-none hover:bg-clay-50 active:bg-clay-50')

const compactTitle = 'max-md:[&_h1]:text-[17px] max-md:[&_h1]:font-bold max-md:[&_h1]:leading-tight max-md:[&_h1]:tracking-normal'

export default async function MyPage() {
  const actor = await requireOnboarded()
  if (actor.providerId) redirect('/me/public')
  const run = runAs(actor)
  const [me, account] = await Promise.all([run('me.get', {}).catch(() => null), run('account.get', {})])
  const rating = ownRating(me?.groups.find((g) => g.key === 'you')?.rows.find((r) => r.key === 'profile')?.detail, ME_COPY.addRating)
  const noChildren = me ? await canAddFirstChild(async () => me) : false
  const role = me ? myRole(noChildren, me.groups.some((g) => g.key === 'family')) : null
  const name = account.displayName || actor.displayName
  const compact = role === 'parent' || role === 'player'
  const small = 'text-sm text-muted-foreground'
  const header = <SubHeader href="/me" back={ME_TABS_COPY.me} title={C.title} />
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      {compact ? <div className={compactTitle}>{header}</div> : header}
      <div className={cn('space-y-3 px-4', compact && 'max-md:px-0')}>
        <div className="flex items-center gap-3.5 rounded-xl border bg-white p-3.5" data-log="myPage.card">
          <Avatar name={name} photoUrl={account.photoUrl} size={72} shape="round" className={cn('border border-[#ededee]', compact && 'max-md:!h-[60px] max-md:!w-[60px]')} />
          <div className="min-w-0 flex-1">
            <p className={cn('text-[clamp(1.28rem,3.1vw,1.7rem)] font-[740] leading-[1.15] tracking-[-0.035em] [overflow-wrap:anywhere]', compact && 'max-md:text-base max-md:font-bold max-md:leading-tight max-md:tracking-normal')}>{name}</p>
            {account.username && <p className={cn(small, compact && 'max-md:text-[15px]')}>@{account.username}</p>}
            {role && <p className={cn(small, compact && 'max-md:text-[15px]')}>{role === 'parent' ? C.roleParent : C.rolePlayer}</p>}
            {rating && <p className={small}>{rating}</p>}
          </div>
        </div>
        {account.aboutMe && (
          <section aria-label={C.about} className="rounded-xl border bg-white p-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{C.about}</h2>
            <p className="mt-1 whitespace-pre-line text-sm">{account.aboutMe}</p>
          </section>
        )}
        <Link href={`/settings/profile?from=${MY_PAGE_ORIGIN}`} className={cn(outlined, compact && 'max-md:h-12')} data-log="myPage.edit">{C.edit}</Link>
        {startCoachingEligible(actor) && <Link href={START_COACHING_FROM_MY_PAGE} className={cn(outlined, compact && 'max-md:h-12')} data-log="myPage.startCoaching">{C.startCoaching}</Link>}
      </div>
    </div>
  )
}
