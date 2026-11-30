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

function Rows({ title, rows, children }: { title?: string; rows: Row[]; children?: React.ReactNode }) {
  if (!rows.length && !children) return null
  return (
    <section>
      {title && <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{title}</h2>}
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
        {children && <li>{children}</li>}
      </ul>
    </section>
  )
}

async function providerRows(actor: ProviderActor) {
  const run = runAs(actor)
  const [settings, nav] = await Promise.all([run('provider.settings', {}), run('coach.nav', {})])
  const tabs = new Set(nav.tabs.map((t) => t.key))
  const offer: Row[] = [
    ...(tabs.has('lessons') ? [{ href: '/lessons', label: ME_COPY.lessons }] : []),
    ...(tabs.has('hitting') ? [{ href: '/hitting', label: ME_COPY.hitting }] : []),
    ...(tabs.has('events') ? [{ href: '/events', label: ME_COPY.camps }] : []),
  ]
  const business: Row[] = [
    { href: '/settings/business', label: ME_COPY.business, hint: ME_COPY.businessHint },
    { href: '/settings/getting-paid', label: ME_COPY.gettingPaid, hint: ME_COPY.gettingPaidHint },
    { href: '/settings/payouts', label: ME_COPY.plan },
    ...(tabs.has('hitting') && !tabs.has('lessons') ? [{ href: '/crew', label: ME_COPY.bookedYou }] : []),
  ]
  return { slug: settings.slug, offer, business }
}

export default async function MePage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [family, account, provider] = await Promise.all([
    run('family.list', {}), run('account.get', {}), actor.providerId ? providerRows(actor as ProviderActor) : Promise.resolve(null),
  ])
  const me = family.find((p) => p.id === actor.playerId)
  const kids = family.filter((p) => p.guardianUserId)
  const publicUrl = provider ? `${appUrl()}/p/${provider.slug}` : null
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <section className="rounded-2xl border bg-white p-5">
        <Link href="/settings/account#profile" className="block hover:opacity-80">
          <h1 className="text-2xl font-bold">{actor.displayName}</h1>
          {me && levelText(me) && <p className="text-sm text-muted-foreground">{levelText(me)}</p>}
        </Link>
        {provider && publicUrl && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={`/p/${provider.slug}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{ME_COPY.publicPage}</Link>
            <ShareButton title={actor.displayName} url={publicUrl} label={ME_COPY.shareLink} />
          </div>
        )}
      </section>
      {kids.length > 0 && (
        <Rows title={ME_COPY.family} rows={[
          ...kids.map((k) => ({ href: `/settings/family#${k.id}`, label: k.displayName, hint: levelText(k) })),
          { href: '/settings/family#add', label: ME_COPY.addChild },
        ]} />
      )}
      <Rows rows={[{ href: '/money', label: ME_COPY.money }]} />
      {provider ? <>
        <Rows title={ME_COPY.whatIOffer} rows={provider.offer} />
        <Rows rows={provider.business} />
      </> : <Rows rows={[{ href: '/settings/business', label: ME_COPY.alsoCoach }]} />}
      <Rows rows={[
        { href: '/settings/account#notifications', label: ME_COPY.notifications },
        { href: '/settings/calendar', label: ME_COPY.calendarSync, hint: ME_COPY.calendarSyncHint },
        { href: '/settings/account#account', label: ME_COPY.account, hint: [formatPhone(account.phone), account.email ?? ME_COPY.noEmail].filter(Boolean).join(' · ') },
        ...(actor.isAdmin ? [{ href: '/admin', label: ME_COPY.admin }] : []),
      ]} />
      <Rows rows={[]}>
        <SignOutButton label={ME_COPY.signOut} />
      </Rows>
      <Rows rows={[{ href: '/settings/account#delete', label: ME_COPY.deleteAccount, danger: true }]} />
    </div>
  )
}
