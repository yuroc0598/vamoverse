import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { ShareButton } from '@/components/share-button'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, RATING_SYSTEM_LABELS, TIER_LABELS } from '@/lib/format'
import { formatPhone } from '@/lib/phone'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { appUrl } from '@/server/config'
import type { PlayerView } from '@/server/modules/users/players'
import { SignOutButton } from './sign-out-button'

interface Row { href: string; label: string; hint?: string | null; danger?: boolean }

const levelText = (p: PlayerView) => p.ratings.length ? p.ratings.map((r) => `${RATING_SYSTEM_LABELS[r.system]} ${r.value}`).join(' · ') : p.tier ? TIER_LABELS[p.tier] : null

function Group({ title, rows, children }: { title: string; rows: Row[]; children?: React.ReactNode }) {
  if (!rows.length && !children) return null
  return (
    <section>
      <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{title}</h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
        {rows.map((r) => (
          <li key={`${r.href}-${r.label}`}>
            <Link href={r.href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50">
              <span className="min-w-0">
                <span className={cn('block text-sm font-medium', r.danger && 'text-red-700')}>{r.label}</span>
                {r.hint && <span className="block truncate text-xs text-muted-foreground">{r.hint}</span>}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
        {children}
      </ul>
    </section>
  )
}

async function coachingRows(actor: ProviderActor): Promise<{ slug: string; rows: Row[] }> {
  const run = runAs(actor)
  const [settings, nav] = await Promise.all([run('provider.settings', {}), run('coach.nav', {})])
  const tabs = new Set(nav.tabs.map((t) => t.key))
  const rows: Row[] = [
    ...(tabs.has('lessons') ? [{ href: '/lessons', label: ME_COPY.lessons }] : []),
    ...(tabs.has('hitting') ? [{ href: '/hitting', label: ME_COPY.hitting }] : []),
    ...(tabs.has('events') ? [{ href: '/events', label: ME_COPY.camps }] : []),
    { href: '/settings/payouts', label: ME_COPY.packages },
    { href: '/settings/business#rates', label: ME_COPY.prices, hint: ME_COPY.pricesHint },
    { href: '/settings/business#profile', label: ME_COPY.bio, hint: ME_COPY.bioHint },
    { href: '/settings/business#courts', label: ME_COPY.courts, hint: ME_COPY.courtsHint },
    { href: '/settings/business#certifications', label: ME_COPY.certifications },
    ...(tabs.has('lessons') ? [{ href: '/settings/business#safety', label: ME_COPY.safety }] : []),
    ...(tabs.has('hitting') && !tabs.has('lessons') ? [{ href: '/crew', label: ME_COPY.bookedYou }] : []),
  ]
  return { slug: settings.slug, rows }
}

export default async function MePage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [family, account, coaching] = await Promise.all([
    run('family.list', {}), run('account.get', {}), actor.providerId ? coachingRows(actor as ProviderActor) : Promise.resolve(null),
  ])
  const me = family.find((p) => p.id === actor.playerId)
  const level = me ? levelText(me) : null
  const kids = family.filter((p) => p.guardianUserId)
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <section>
        <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{ME_COPY.you}</h2>
        <div className="rounded-2xl border bg-white p-5">
          <Link href="/settings/account#profile" className="block hover:opacity-80">
            <h1 className="text-2xl font-bold">{actor.displayName}</h1>
            {level && <p className="text-sm text-muted-foreground">{level}</p>}
          </Link>
          {coaching && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={`/p/${coaching.slug}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{ME_COPY.publicPage}</Link>
              <ShareButton title={actor.displayName} url={`${appUrl()}/p/${coaching.slug}`} label={ME_COPY.share} />
            </div>
          )}
        </div>
      </section>
      {kids.length > 0 && (
        <Group title={ME_COPY.family} rows={[
          ...kids.map((k) => ({ href: `/settings/family#${k.id}`, label: k.displayName, hint: levelText(k) })),
          { href: '/settings/family#add', label: ME_COPY.addChild },
        ]} />
      )}
      <Group title={ME_COPY.money} rows={[{ href: '/money', label: ME_COPY.money, hint: ME_COPY.moneyHint }]} />
      <Group title={ME_COPY.coaching} rows={coaching ? coaching.rows : [{ href: '/settings/business', label: ME_COPY.startCoaching, hint: ME_COPY.startCoachingHint }]} />
      <Group title={ME_COPY.settings} rows={[
        { href: '/settings/account#notifications', label: ME_COPY.notifications },
        { href: '/settings/calendar', label: ME_COPY.calendarSync },
        { href: '/settings/account#account', label: ME_COPY.account, hint: [formatPhone(account.phone), account.email ?? ME_COPY.noEmail].filter(Boolean).join(' · ') },
        { href: '/settings/account#password', label: ME_COPY.password },
        ...(actor.isAdmin ? [{ href: '/admin', label: ME_COPY.admin }] : []),
      ]}>
        <li><SignOutButton label={ME_COPY.signOut} /></li>
        <li>
          <Link href="/settings/account#delete" className="flex items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-red-700 hover:bg-gray-50">
            {ME_COPY.deleteAccount}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      </Group>
    </div>
  )
}
