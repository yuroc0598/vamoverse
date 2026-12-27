import { CalendarDays, DollarSign, MapPin, Users } from 'lucide-react'
import { CARD_TIMING_LABELS, KIND_LABELS, PAY_METHOD_LABELS, SERIES_GAP_COPY, SESSION_STATUS_COPY, coachSeatsLabel, formatMoney, levelLabel, policyLabel, priceLabel, seatsLabel } from '@/lib/format'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { formatSessionRange } from '@/lib/time'
import type { SessionView } from '@/api/types.gen'

export function SessionDetails({ session, showSeats = true, coach = false, priceText = null, firstMethod = null, hideNote = false }: { session: SessionView; showSeats?: boolean; coach?: boolean; priceText?: string | null; firstMethod?: PayMethod | null; hideNote?: boolean }) {
  const ways = PAY_METHODS.filter((m) => session.methods.includes(m))
  const ordered = firstMethod && ways.includes(firstMethod) ? [firstMethod, ...ways.filter((m) => m !== firstMethod)] : ways
  const price = session.priceCents > 0 && ordered.length ? `${formatMoney(session.priceCents)} · ${ordered.map((m) => PAY_METHOD_LABELS[m]).join(', ')}` : priceLabel(session.priceCents, session.methods)
  const level = levelLabel(session.levelSystem, session.levelMin, session.levelMax)
  const mapsQuery = encodeURIComponent([session.locationName, session.locationAddress].filter(Boolean).join(', '))
  return (
    <div className="space-y-3 text-sm">
      <p className="flex items-start gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{formatSessionRange(session.startsAt, session.endsAt, session.timezone)}</p>
      {session.locationName && (
        <p className="flex items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <a className="underline" href={`https://maps.google.com/?q=${mapsQuery}`} target="_blank" rel="noreferrer">{session.locationName}</a>
            {session.locationAddress && <span className="block text-muted-foreground">{session.locationAddress}</span>}
            {session.locationNote && <span className="block text-muted-foreground">{session.locationNote}</span>}
            {session.courtStatus === 'booked' && <span className="block text-green-800">Court booked{session.courtConfirmation ? ` · #${session.courtConfirmation}` : ''}</span>}
            {session.courtStatus === 'walk_up' && <span className="block text-muted-foreground">First-come courts: arrive a few minutes early.</span>}
          </span>
        </p>
      )}
      <p className="flex items-start gap-2"><DollarSign className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {priceText ? <span>{priceText}</span> : <span>{price}{session.priceCents > 0 && session.kind === 'private' && session.capacity === 1 && session.acceptsCredits ? ' · Prepaid lessons accepted' : ''}{session.priceCents > 0 && session.cardTiming === 'after_session' && session.methods.length === 1 && session.methods[0] === 'card' && <span className="block text-muted-foreground">{CARD_TIMING_LABELS.after_session}</span>}</span>}
      </p>
      <p className="flex items-start gap-2"><Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{KIND_LABELS[session.kind]}{level ? ` · ${level}` : ''}{session.audience !== 'adults' ? ` · ${session.audience === 'juniors' ? 'Juniors' : 'Adults and juniors'}` : ''}
          {showSeats && <span className="block text-muted-foreground">{session.status === 'cancelled' ? SESSION_STATUS_COPY.cancelled : session.offeringStatus !== 'active' ? SERIES_GAP_COPY.stoppedSeats : coach ? coachSeatsLabel(session.seatsTaken, session.capacity, session.waitlistCount, session.invitedCount) : seatsLabel(session.seatsTaken, session.capacity, session.waitlistCount)}</span>}</span>
      </p>
      {!hideNote && session.note && <p className="rounded-lg bg-amber-50 p-3">{session.note}</p>}
      {!hideNote && session.description && <p className="whitespace-pre-line text-muted-foreground">{session.description}</p>}
      {session.priceCents > 0 && <p className="text-xs text-muted-foreground">{policyLabel(session.cancelWindowHours, session.lateCancelFeePct, session.noShowFeePct)}</p>}
    </div>
  )
}
