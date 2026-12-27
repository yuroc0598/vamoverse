"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Check } from 'lucide-react'
import { StickyActions } from '@/components/sticky-actions'
import { conflictDetails } from '@/lib/client/conflict'
import { callWaitlist } from '@/lib/client/waitlist-calls'
import { JOIN_REQUEST_COPY, cancelTermsLine, changeNewsRich, formatHeldUntil, formatMoney, joinSentLine, quoteFieldChanges, quoteTermsNews } from '@/lib/format'
import type { NewsSpan } from '@/lib/format'
import { formatDateTime, formatOccurrence, formatTime } from '@/lib/time'
import type { JoinQuote } from '@/lib/waitlist-types'

export type AskDateStatus = 'free' | 'asked' | 'booked' | 'waiting' | 'offered' | 'invited'

export interface AskDateState {
  status: AskDateStatus
  position: number | null
  heldUntil: string | null
  quote: JoinQuote
  askAgain: { playerId: string; requestId: string; note: string | null; changed: { field: string; old: unknown; new: unknown }[] } | null
}

export interface AskToJoinPanelProps {
  coachFirst: string
  playerName: string
  timeZone: string
  dates: AskDateState[]
  initialSessionId?: string | null
  playerIds: string[]
  cancelSentence: string | null
  supersedesRequestId?: string | null
  token?: string | null
}

function statusLine(d: AskDateState, coachFirst: string, timeZone: string): string | null {
  switch (d.status) {
    case 'asked':
      return JOIN_REQUEST_COPY.askedWaiting.replace('{coach}', coachFirst)
    case 'booked':
      return JOIN_REQUEST_COPY.alreadyBookedDate
    case 'waiting':
      return JOIN_REQUEST_COPY.onWaitlist.replace('{pos}', String(d.position ?? 1))
    case 'offered':
      return d.heldUntil ? JOIN_REQUEST_COPY.offeredHeld.replace('{when}', formatHeldUntil(d.heldUntil, timeZone)) : null
    case 'invited':
      return d.heldUntil ? JOIN_REQUEST_COPY.invitedHeld.replace('{when}', formatHeldUntil(d.heldUntil, timeZone)) : null
    default:
      return null
  }
}

export function AskToJoinPanel({ coachFirst, playerName, timeZone, dates, initialSessionId, playerIds, cancelSentence, supersedesRequestId, token, flat = false }: AskToJoinPanelProps & { flat?: boolean }) {
  const router = useRouter()
  const firstFree = dates.find((d) => d.status === 'free') ?? dates[0]
  const start = (initialSessionId && dates.find((d) => d.quote.sessionId === initialSessionId)) || firstFree
  const [sessionId, setSessionId] = useState<string>(start?.quote.sessionId ?? '')
  const current = dates.find((d) => d.quote.sessionId === sessionId) ?? start
  const [news, setNews] = useState<NewsSpan[][] | null>(null)
  const [pending, setPending] = useState(false)
  if (!current) return null
  const askAgain = current.status === 'asked' && current.askAgain && playerIds.includes(current.askAgain.playerId) ? current.askAgain : null
  const blocked = askAgain ? null : statusLine(current, coachFirst, timeZone)
  const askAgainLines = (() => {
    if (!askAgain) return null
    const rich = changeNewsRich(askAgain.changed, timeZone)
    if (rich.length === 0) return askAgain.note ? [[{ t: JOIN_REQUEST_COPY.askAgain.replace('{news}', askAgain.note) }]] : null
    const suffix = JOIN_REQUEST_COPY.askAgain.replace('{news}', '').trimStart()
    rich[rich.length - 1] = [...rich[rich.length - 1], { t: ` ${suffix}` }]
    return rich
  })()
  const shownNews = news ?? askAgainLines
  const quote = current.quote
  const when = formatOccurrence(quote.startsAt, quote.endsAt, timeZone) ?? quote.startsAt
  const terms = cancelSentence ?? cancelTermsLine(quote.cancelState, quote.freeCancelUntil, quote.lateCancelCents, quote.cancelWindowHours, timeZone)
  const dayOf = (startsAt: string) => formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })
  const chipLabel = (d: AskDateState) => {
    const day = dayOf(d.quote.startsAt)
    const twice = dates.some((o) => o !== d && dayOf(o.quote.startsAt) === day)
    return twice ? `${day} · ${formatTime(d.quote.startsAt, timeZone)}` : day
  }

  async function submit() {
    if (pending || !current || blocked) return
    setPending(true)
    try {
      await callWaitlist<{ manageUrl?: string }>(`/v1/bookings`, { sessionId: current.quote.sessionId, requestPlayerIds: playerIds, version: current.quote.version, ...((askAgain?.requestId ?? supersedesRequestId) ? { supersedesRequestId: (askAgain?.requestId ?? supersedesRequestId) as string } : {}) }, token)
      toast.success(joinSentLine(coachFirst, playerName, playerIds.length))
      router.refresh()
    } catch (error) {
      const details = conflictDetails(error)
      const fresh = details?.quote as JoinQuote | undefined
      if (details && fresh && typeof fresh.version === 'string') {
        setNews([...quoteTermsNews(quote, fresh, timeZone, coachFirst).map((t) => [{ t }]), ...changeNewsRich(quoteFieldChanges(quote, fresh), timeZone)])
        toast.error(JOIN_REQUEST_COPY.changedResend)
        router.refresh()
      } else {
        toast.error(error instanceof Error ? error.message : JOIN_REQUEST_COPY.cancelledOrStarted)
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <div className={flat ? 'space-y-4 pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] md:pb-0' : 'space-y-4 rounded-2xl border bg-white p-6'}>
      {!flat && dates.length > 1 && (
        <div>
          <p className="mb-2 text-sm font-medium">{JOIN_REQUEST_COPY.whichDate}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label={JOIN_REQUEST_COPY.whichDate}>
            {dates.map((d) => (
              <button key={d.quote.sessionId} type="button" aria-pressed={d.quote.sessionId === current.quote.sessionId} onClick={() => { setSessionId(d.quote.sessionId); setNews(null) }}
                className={`h-10 rounded-lg border px-3 text-sm ${d.quote.sessionId === current.quote.sessionId ? 'border-clay-500 bg-clay-500 text-white' : 'bg-white'}`}>
                {chipLabel(d)}
              </button>
            ))}
          </div>
        </div>
      )}
      {shownNews && shownNews.length > 0 && (
        <div className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">{JOIN_REQUEST_COPY.whatChanged}</p>
          {shownNews.map((line, i) => (
            <p key={line.map((s) => s.t).join('') + i}>
              {line.map((span, j) => (span.strike ? <s key={j}>{span.t}</s> : <span key={j}>{span.t}</span>))}
            </p>
          ))}
        </div>
      )}
      {!flat && <p className="text-sm font-medium">{JOIN_REQUEST_COPY.justDate.replace('{date}', when)}</p>}
      <div className="space-y-1 text-sm">
        <p className="font-medium">{JOIN_REQUEST_COPY.whosPlaying}</p>
        <p className="flex min-h-11 items-center justify-between gap-3 rounded-xl border bg-white px-4 font-medium">
          {playerName}
          <Check className="h-4 w-4 shrink-0" aria-hidden />
        </p>
        {blocked && <p className="text-muted-foreground">{blocked}</p>}
      </div>
      <p className="text-sm">
        {quote.levelNote} {terms}
      </p>
      <p className="text-sm font-semibold">{JOIN_REQUEST_COPY.spotsLeft.replace('{n}', String(quote.spotsLeft)).replace('{total}', String(quote.capacity))}</p>
      <dl className="divide-y divide-border rounded-xl border bg-white">
        <div className="flex items-start justify-between gap-3 px-4 py-2.5">
          <dt className="text-sm text-muted-foreground">Price</dt>
          <dd className="shrink-0 text-sm font-semibold">{formatMoney(quote.priceCents)}</dd>
        </div>
        <div className="flex items-start justify-between gap-3 px-4 py-2.5">
          <dt className="text-sm text-muted-foreground">{JOIN_REQUEST_COPY.toPayOnceIn}</dt>
          <dd className="shrink-0 text-sm font-semibold">{formatMoney(quote.owesIfAcceptedCents)}</dd>
        </div>
      </dl>
      {!blocked && (flat ? (
        <Button className="w-full" disabled={pending} onClick={submit}>{pending ? 'Sending…' : JOIN_REQUEST_COPY.askToJoin}</Button>
      ) : (
        <StickyActions>
          <Button className="w-full" disabled={pending} onClick={submit}>{pending ? 'Sending…' : JOIN_REQUEST_COPY.askToJoin}</Button>
        </StickyActions>
      ))}
    </div>
  )
}
