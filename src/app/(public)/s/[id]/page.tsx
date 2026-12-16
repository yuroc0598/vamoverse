import type { Metadata } from 'next'
import Link from 'next/link'
import { withFrom } from '@/lib/back'
import { ChevronLeft } from 'lucide-react'
import { BackLink } from '@/components/back-to-me'
import { SessionDetails } from '@/components/session-details'
import { ShareButton } from '@/components/share-button'
import { Badge } from '@/components/ui/badge'
import { formatDateTime } from '@/lib/time'
import { bookingPath } from '@/server/modules/bookings/links'
import { OPEN_STATUSES, type BookingStatus } from '@/server/modules/bookings/status'
import { isPerLesson } from '@/server/modules/bookings/payment-scope'
import { orNotFound, currentVisitor } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { AppError } from '@/server/errors'
import { BookPanel } from './book-panel'
import { cameFromFind, FIND_ORIGIN } from '@/lib/find-r4'
import { OFFERING_NOUNS, ERROR_REASONS, ME_TABS_COPY } from '@/lib/format'

async function load(id: string) {
  const actor = await currentVisitor()
  try {
    return { actor, view: await orNotFound(runAs(actor)('sessions.view', { sessionId: id })), blocked: null as string | null }
  } catch (error) {
    if (error instanceof AppError && error.code === 'forbidden') return { actor, view: null, blocked: error.message }
    throw error
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { view } = await load((await params).id).catch(() => ({ view: null }))
  if (!view) return { title: 'Tennis lesson' }
  const { session } = view
  const title = `${session.title} · ${session.providerName}`
  const description = `${formatDateTime(session.startsAt, session.timezone)}${session.locationName ? ` at ${session.locationName}` : ''}. Book in seconds; no app needed.`
  return { title, description, openGraph: { title, description } }
}

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cancelled?: string; players?: string; from?: string | string[] }> }) {
  const { id } = await params
  const query = await searchParams
  const { actor, view, blocked } = await load(id)
  if (!view) {
    return (
      <section className="rounded-2xl border bg-white p-6">
        <h1 className="text-lg font-semibold">{blocked ?? 'This lesson isn’t available.'}</h1>
        {!actor ? (
          <Link href={`/login?next=${encodeURIComponent(`/s/${id}`)}`} className="mt-4 block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">Sign in to see it</Link>
        ) : (
          <Link href={FIND_ORIGIN} className="mt-4 block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">Find a coach</Link>
        )}
      </section>
    )
  }
  const { session } = view
  const openBookings = view.bookings.filter((b) => OPEN_STATUSES.includes(b.status as BookingStatus))
  const hitting = session.kind === 'hitting'
  const full = session.seatsTaken >= session.capacity
  const family = hitting ? view.family.filter((p) => !openBookings.some((b) => b.playerId === p.id)) : view.family
  const eligible = (p: (typeof family)[number]) => p.eligibility.eligible || p.eligibility.reason === 'rating_or_tier_missing'
  const showPanel = view.bookable && (!openBookings.length || (hitting && !full && family.some(eligible)))
  const displayedBookings = hitting ? openBookings : openBookings.slice(0, 1)
  return (
    <div className="space-y-6">
      {cameFromFind(query.from) && <BackLink href={FIND_ORIGIN} label={ME_TABS_COPY.find} />}
      <section className="rounded-2xl border bg-white p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link href={withFrom(`/p/${session.providerSlug}`, `/s/${session.id}`)} className="-ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-court-500 hover:underline"><ChevronLeft className="h-4 w-4" aria-hidden />{session.providerName}</Link>
            <h1 className="text-2xl font-bold">{session.title}</h1>
          </div>
          <ShareButton title={session.title} />
        </div>
        {session.status === 'cancelled' && <Badge variant="error" className="mt-2">Cancelled{session.cancelReason ? `: ${session.cancelReason}` : ''}</Badge>}
        <div className="mt-4"><SessionDetails session={session} firstMethod={view.bookable && !view.isOwner ? view.suggestedMethod : null} /></div>
      </section>

      {query.cancelled && <p className="rounded-xl bg-amber-50 p-4 text-sm">Payment was cancelled. Your spot is held for a few minutes; book again to finish.</p>}

      {view.isOwner ? (
        <div className="space-y-2">
          <p className="text-center text-sm text-muted-foreground">{ERROR_REASONS.own_session}</p>
          <Link href={withFrom(`/sessions/${session.id}`, `/s/${session.id}`)} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">{`Manage this ${OFFERING_NOUNS[session.kind]}`}</Link>
        </div>
      ) : (
        <>
          {displayedBookings.map((b) => {
            const player = hitting ? view.family.find((p) => p.id === b.playerId) : null
            return <Link key={b.id} href={withFrom(bookingPath(b.id), `/s/${session.id}`)} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">
              {player?.guardianUserId ? `${player.displayName} has` : 'You have'} a booking here ({b.status}). View or change it →
            </Link>
          })}
          {showPanel ? (
            <BookPanel key={hitting ? family.map((p) => p.id).join(',') : session.id} sessionId={session.id} signedIn={Boolean(actor)} family={family.map((p) => ({ id: p.id, name: p.displayName, junior: Boolean(p.guardianUserId), needsRatingOrTier: p.needsRatingOrTier, needsApproval: p.eligibility.needsApproval, blocked: eligible(p) ? null : p.eligibility.message, note: p.eligibility.eligible ? p.eligibility.message : null }))}
              picked={(typeof query.players === 'string' ? query.players : '').split(',').filter(Boolean)} noun={OFFERING_NOUNS[session.kind]} credits={view.credits} full={full} payOptions={session.payOptions} suggestedMethod={view.suggestedMethod} perLesson={isPerLesson(session)} />
          ) : !displayedBookings.length && (
            <p className="text-center text-sm text-muted-foreground">{view.busyText ?? `This ${OFFERING_NOUNS[session.kind]} is no longer open for booking.`}</p>
          )}
        </>
      )}
    </div>
  )
}
