import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { EmptyState, Section } from '@/components/page'
import { SessionRow } from '@/components/session-row'
import { BOOKING_STATUS_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { ask, everything } from '@/web/ask'
import { listBookings, listCredits, listMyCoaches, listRegistrations } from '@/api/sdk.gen'
import { bookingPath } from '@/web/links'
import { registrationPath } from '@/web/links'

export async function PlayerBookings({ actor, compact = false, extrasOnly = false }: { actor: { displayName: string }; compact?: boolean; extrasOnly?: boolean }) {
  const [bookings, credits, coaches, signUps, timeZone] = await Promise.all([
    everything(listBookings, {}),
    ask(listCredits).then((answer) => answer.items),
    ask(listMyCoaches).then((answer) => answer.items),
    everything(listRegistrations, {}),
    viewerTimeZone(),
  ])
  const activeCredits = credits.filter((c) => c.status === 'active' && c.creditsUsed < c.creditsTotal)
  if (compact && !bookings.length && !signUps.length) return null
  return (
    <>
      {!extrasOnly && <Section title="Your bookings">
        {bookings.length === 0 && signUps.length === 0 ? (
          <EmptyState title="Nothing booked yet" description="Find a coach, a group lesson, or a paid hitting partner." action={{ href: '/find', label: 'Find lessons' }} />
        ) : (
          <div className="space-y-2">
            {[
              ...bookings.map((b) => ({ at: new Date(b.session.startsAt).getTime(), node: b.inviteGroup ? (
                <Link key={b.id} href={bookingPath(b.id)} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-3 text-sm hover:border-clay-500">
                  <span className="font-medium">{b.inviteGroup.text}</span>
                  <span className="shrink-0 font-medium text-court-500">{b.inviteGroup.actionLabel}</span>
                </Link>
              ) : (
                <SessionRow key={b.id} session={b.session} href={bookingPath(b.id)} priceText={b.priceText}
                  aside={<Badge variant={b.status === 'confirmed' ? 'success' : 'warning'}>{b.playerName === actor.displayName ? '' : `${b.playerName} · `}{BOOKING_STATUS_LABELS[b.status] ?? b.status}</Badge>} />
              ) })),
              ...signUps.map((r) => ({ at: r.days[0] ? new Date(r.days[0].startsAt).getTime() : Number.MAX_SAFE_INTEGER, node: (
                <Link key={r.id} href={registrationPath(r.id)} className="block rounded-xl border bg-white p-3 text-sm hover:border-clay-500">
                  <span className="font-medium">{r.event.title}</span>
                  <span className="block text-muted-foreground">{[r.playerName === actor.displayName ? null : r.playerName, r.groupLine].filter(Boolean).join(' · ')}</span>
                  <span className="block">{r.statusText}</span>
                </Link>
              ) })),
            ].sort((a, b) => a.at - b.at).map((x) => x.node)}
          </div>
        )}
      </Section>}
      {!compact && activeCredits.length > 0 && (
        <Section title="Packages">
          <ul className="space-y-1 text-sm">
            {activeCredits.map((c) => <li key={c.id}>{c.creditsTotal - c.creditsUsed} left · {c.name} with {c.providerName}{c.expiresAt ? ` · until ${formatDateTime(c.expiresAt, timeZone, { hour: undefined, minute: undefined })}` : ''}</li>)}
          </ul>
        </Section>
      )}
      {!compact && coaches.length > 0 && (
        <Section title="Your coaches">
          <ul className="space-y-2">
            {coaches.map((c) => <li key={c.providerId}><Link href={`/p/${c.slug}`} className="block rounded-xl border p-3 text-sm hover:border-clay-500"><span className="font-medium">{c.name}</span>{c.headline ? ` · ${c.headline}` : ''}</Link></li>)}
          </ul>
        </Section>
      )}
    </>
  )
}
