import { orNotFound, currentVisitor } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSchedule } from '@/api/sdk.gen'
import { OpenTimesSection } from '@/components/open-times'
import { openTimesSectionProps } from '@/lib/open-times-props'

export const dynamic = 'force-dynamic'

export default async function CoachBookPage({ params, searchParams }: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ date?: string; startsAt?: string; for?: string }>
}) {
  const { slug } = await params
  const { date, startsAt, for: forPlayerId } = await searchParams
  const actor = await currentVisitor()
  const { provider } = await orNotFound(ask(getCoachSchedule, { path: { slug } }))
  const query = new URLSearchParams({ ...(date ? { date } : {}), ...(startsAt ? { startsAt } : {}), ...(forPlayerId ? { for: forPlayerId } : {}) })
  const here = `/p/${slug}/book${query.size ? `?${query}` : ''}`
  const props = await openTimesSectionProps(slug, {
    signedIn: Boolean(actor),
    signInHref: `/login?next=${encodeURIComponent(here)}`,
    offersCoaching: provider.offersCoaching,
    offersHitting: provider.offersHitting,
    date: date ?? null,
    startsAt: startsAt ?? null,
    forPlayerId: forPlayerId ?? null,
  })
  return (
    <div data-ep-page className="bg-white">
      <OpenTimesSection {...props} />
    </div>
  )
}
