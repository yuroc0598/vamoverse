'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { getBooking, getJoinQuote, getSignedIn, quoteOrder } from '@/api/sdk.gen'
import type { HowToPay, TimedPayOption } from '@/api/types.gen'
import type { InviteCard as LibInviteCard } from '@/lib/invite-card'
import { send } from '@/lib/client/actions'
import { acceptInviteWish, declineInviteWish } from '@/lib/client/waitlist-calls'
import { askForLevel } from '@/lib/client/level-missing'
import { conflictDetails } from '@/lib/client/conflict'
import { INVITE_COPY, firstNameOf, formatMoney, seriesDatesLine, shortDayOf, weekdaySeriesLine } from '@/lib/format'
import { payWayLabel } from '@/lib/pay-quote'
import type { PayMethod } from '@/lib/pay-methods'
import { formatOccurrence } from '@/lib/time'
import { moveAnswerByLine } from '@/lib/move-card-view'
import { Button } from '@/components/ui/button'
import { FreshWords } from '@/components/fresh-words'
import { Sheet } from '@/components/sheet'
import { StickyActions } from '@/components/sticky-actions'
import { SendMoneyBlock } from '@/components/how-to-pay'
import { PayWaysPicker, type PayChoice } from '@/components/pay-ways-picker'

export interface InviteAcceptSheetProps {
  invite: InviteSheetInvite
  token?: string | null
  onClose: () => void
}

export interface InviteSheetInvite {
  bookingId: string | null
  inviteId: string
  kind: 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'
  title: string
  invitedBy: string
  startsAt: Date | string
  endsAt: Date | string
  timezone: string
  answerBy: Date | string | null
  priceCents: number
  forPlayer: { playerId: string; name: string | null } | null
  days?: { date: string; label: string; bookingId?: string | null }[]
}

export function inviteOpensSheet(kind: LibInviteCard['kind'], priceCents: number, dateCount = 1): boolean {
  return (kind === 'lesson' || kind === 'group' || kind === 'hitting') && priceCents > 0 && dateCount === 1
}

export function toSheetInvite(card: LibInviteCard): InviteSheetInvite {
  return {
    bookingId: card.inviteId,
    inviteId: card.inviteId,
    kind: card.kind,
    title: card.title,
    invitedBy: card.invitedBy,
    startsAt: card.startsAt,
    endsAt: card.endsAt,
    timezone: card.timezone,
    answerBy: card.answerBy,
    priceCents: card.priceCents,
    forPlayer: card.forPlayer,
  }
}

export function inviteSheetTitle(invite: InviteSheetInvite): string {
  if (invite.kind === 'group' || invite.kind === 'camp' || invite.kind === 'tournament') return invite.title
  const coach = firstNameOf(invite.invitedBy)
  if (invite.kind === 'hitting') return INVITE_COPY.hittingWith.replace('{coach}', coach)
  return (invite.days?.length ?? 0) > 1
    ? INVITE_COPY.lessonsWith.replace('{coach}', coach)
    : INVITE_COPY.lessonWith.replace('{coach}', coach)
}

export function InviteAcceptSheet({ invite, token, onClose }: InviteAcceptSheetProps) {
  const router = useRouter()
  const [ways, setWays] = useState<TimedPayOption[] | null>(null)
  const [creditsLeft, setCreditsLeft] = useState(0)
  const [howToPay, setHowToPay] = useState<HowToPay | null>(null)
  const [sentences, setSentences] = useState<Partial<Record<PayMethod, string>> | null>(null)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [method, setMethod] = useState<PayMethod | null>(null)
  const [useCredit, setUseCredit] = useState(false)
  const [pending, setPending] = useState(false)
  const [seriesRule, setSeriesRule] = useState<string | null>(null)
  const [cardNeedsSave, setCardNeedsSave] = useState(false)
  const [methodTotals, setMethodTotals] = useState<Record<string, { totalCents: number; totalText: string }>>({})
  const [eachCents, setEachCents] = useState<number | null>(null)
  const [dateIds, setDateIds] = useState<Record<string, string>>({})
  const [showSome, setShowSome] = useState(false)
  const [pickedDates, setPickedDates] = useState<string[] | null>(null)
  const bookingId = invite.bookingId ?? invite.inviteId
  const forPlayerId = invite.forPlayer?.playerId ?? null
  const days = useMemo(() => invite.days ?? [], [invite.days])
  const isSeries = days.length > 1
  const canPickSome = isSeries && days.every((d) => dateIds[d.date.slice(0, 10)])
  const wanted = pickedDates ?? days.map((d) => d.date)
  const isPartial = isSeries && canPickSome && wanted.length < days.length && wanted.length > 0
  const kidName = invite.forPlayer?.name ? firstNameOf(invite.forPlayer.name) : null
  const coachFirst = firstNameOf(invite.invitedBy)
  const when = isSeries
    ? weekdaySeriesLine(invite.startsAt, invite.endsAt, invite.timezone)
    : formatOccurrence(invite.startsAt, invite.endsAt, invite.timezone) ?? ''
  const line1 = kidName ? `${kidName} · ${when}` : when
  const datesLine = isSeries ? seriesDatesLine(days.map((d) => d.date), invite.timezone) : null
  const answerBy = invite.answerBy ? moveAnswerByLine(invite.answerBy.toString(), invite.timezone).text : null
  const isChild = invite.forPlayer ? selfId !== null && invite.forPlayer.playerId !== selfId : false
  const noLoginLine = isChild && kidName ? INVITE_COPY.noLogin.replace('{kid}', kidName) : null

  useEffect(() => {
    let live = true
    async function load() {
      const [detail, signed] = await Promise.all([
        send(getBooking, { path: { bookingId } }).catch(() => null),
        send(getSignedIn, {}).then((a) => a?.playerId ?? null, () => null),
      ])
      if (!live || !detail) return
      setSelfId(signed)
      const options = detail.invite?.payOptions ?? []
      setWays(options)
      setCreditsLeft(detail.prepaidLessonsLeft ?? 0)
      setHowToPay(detail.howToPay ?? null)
      const terms = detail.cancelTerms
      if (terms) setSeriesRule([terms.rule, terms.summary].filter(Boolean).join(' '))
      setCardNeedsSave(detail.invite?.saveCard != null)
      const series = isSeries
      const first: PayMethod | null = series
        ? options[0]?.method ?? null
        : (detail.prepaidLessonsLeft ?? 0) > 0
          ? null
          : options.some((o) => o.method === 'card') ? 'card' : options[0]?.method ?? null
      setMethod(first)
      setUseCredit(!series && (detail.prepaidLessonsLeft ?? 0) > 0)
      const playerId = forPlayerId ?? signed
      if (!series && detail.session?.id && playerId) {
        const quote = await send(getJoinQuote, { path: { sessionId: detail.session.id }, query: { playerId } }).catch(() => null)
        if (!live) return
        const terms = (quote as { terms?: { sentences?: Partial<Record<PayMethod, string>> } } | null)?.terms
        if (terms?.sentences) setSentences(terms.sentences)
      }
      if (series && detail.session?.id && playerId && days.length > 0) {
        const sessionId = detail.session.id
        const untilDate = days[days.length - 1].date.slice(0, 10)
        const answers = await Promise.all(options.map((o) =>
          send(quoteOrder, { body: { sessionId, playerIds: [playerId], repeat: { untilDate }, method: o.method } }).catch(() => null)
        ))
        if (!live) return
        const totals: Record<string, { totalCents: number; totalText: string }> = {}
        answers.forEach((a, i) => {
          if (a) totals[options[i].method] = { totalCents: a.totalCents, totalText: a.totalText }
        })
        setMethodTotals(totals)
        const first = answers.find((a) => a)
        const mine = first?.players?.find((p) => p.playerId === playerId) ?? first?.players?.[0]
        const qdates = (mine?.dates ?? []) as { startsAt?: string | null; priceCents?: number | null; bookingId?: string | null }[]
        if (qdates.length > 0) {
          const ids: Record<string, string> = {}
          for (const qd of qdates) {
            if (qd.startsAt && qd.bookingId) ids[qd.startsAt.slice(0, 10)] = qd.bookingId
          }
          setDateIds(ids)
          if (qdates[0]?.priceCents != null) setEachCents(qdates[0].priceCents)
        }
      }
    }
    void load()
    return () => { live = false }
  }, [bookingId, forPlayerId, isSeries, days])

  const chosen = ways?.find((o) => o.method === method) ?? null
  const creditPays = !isSeries && useCredit && creditsLeft > 0
  const payChoice: PayChoice = creditPays ? 'prepaid' : (method ?? 'card')
  const sentence = isSeries ? seriesRule : creditPays ? null : chosen && sentences ? (sentences[chosen.method] ?? null) : null
  const totalCents = chosen?.totalCents ?? invite.priceCents
  const methodAll = method ? methodTotals[method] : undefined
  const wantedDays = days.filter((d) => wanted.includes(d.date))
  const confirmLabel = isPartial
    ? INVITE_COPY.confirmN.replace('{n}', String(wanted.length))
    : isSeries
      ? chosen?.method === 'card' && cardNeedsSave
        ? INVITE_COPY.nextAddCard
        : INVITE_COPY.confirmAll.replace('{n}', String(days.length))
      : creditPays
        ? INVITE_COPY.book
        : chosen?.method === 'card'
          ? INVITE_COPY.bookTotal.replace('{total}', formatMoney(totalCents))
          : chosen?.method === 'cash'
            ? INVITE_COPY.payAtCourt
            : INVITE_COPY.sentIt

  function closeOnConflict(error: unknown) {
    if (askForLevel(error)) return
    const details = conflictDetails(error)
    if (!details) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      return
    }
    toast.error(details.reason === 'offer_expired' ? INVITE_COPY.inviteEnded : error instanceof Error ? error.message : INVITE_COPY.inviteEnded)
    onClose()
    router.refresh()
  }

  async function confirm() {
    if (pending || (!creditPays && !chosen)) return
    if (isSeries && canPickSome && showSome && wanted.length === 0) return
    setPending(true)
    try {
      if (isPartial) {
        let checkout: string | null = null
        let firstId: string | null = null
        for (const day of wantedDays) {
          const id = dateIds[day.date.slice(0, 10)]
          const answer = await acceptInviteWish(id, chosen?.method ?? null, token)
          if (!firstId) firstId = id
          if (answer?.checkoutUrl && !checkout) checkout = answer.checkoutUrl
        }
        const declined: string[] = []
        for (const day of days) {
          if (wanted.includes(day.date)) continue
          await declineInviteWish(dateIds[day.date.slice(0, 10)], token)
          declined.push(INVITE_COPY.declinedDate.replace('{date}', shortDayOf(day.date, invite.timezone)))
        }
        if (declined.length > 0) toast.success(declined.join(' '))
        if (checkout) {
          window.location.assign(checkout)
          return
        }
        router.push(`/b/${firstId ?? bookingId}?paid=1`)
        router.refresh()
        return
      }
      const answer = isSeries
        ? await acceptInviteWish(bookingId, chosen?.method ?? null, token, { allInSeries: true })
        : await acceptInviteWish(bookingId, creditPays ? null : (chosen?.method ?? null), token,
          creditPays ? { useCredit: true } : (chosen?.method === 'venmo' || chosen?.method === 'zelle') ? { sent: true } : undefined)
      if (answer?.checkoutUrl) {
        window.location.assign(answer.checkoutUrl)
        return
      }
      router.push(`/b/${bookingId}?paid=1`)
      router.refresh()
    } catch (error) {
      closeOnConflict(error)
    } finally {
      setPending(false)
    }
  }

  const seriesBox = isSeries && chosen ? (
    <dl className="mt-4 space-y-1 text-sm">
      <div className="flex justify-between"><dt className="text-muted-foreground">Player</dt><dd className="font-medium">{kidName ?? 'Me'}</dd></div>
      <div className="flex justify-between"><dt className="text-muted-foreground">Method</dt><dd className="font-medium">{payWayLabel(chosen.method)}</dd></div>
      {eachCents != null && <div className="flex justify-between"><dt className="text-muted-foreground">{INVITE_COPY.eachLesson}</dt><dd className="font-medium">{formatMoney(eachCents)}</dd></div>}
      {chosen.method === 'card' && (chosen.processingFeeCents ?? 0) > 0 && (
        <div className="flex justify-between"><dt className="text-muted-foreground">Card fee</dt><dd className="font-medium">{INVITE_COPY.feeEach.replace('{amount}', formatMoney(chosen.processingFeeCents ?? 0))}</dd></div>
      )}
      {methodAll && <div className="flex justify-between"><dt className="text-muted-foreground">{INVITE_COPY.allLessons.replace('{n}', String(days.length))}</dt><dd className="font-medium">{methodAll.totalText}</dd></div>}
    </dl>
  ) : null

  return (
    <Sheet title={inviteSheetTitle(invite)} open onClose={onClose} coversBar>
      <div className="space-y-4 pb-24">
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">{line1}</p>
          {datesLine && <p className="text-muted-foreground">{datesLine}</p>}
          {answerBy && <p className="text-muted-foreground">{answerBy}</p>}
          <p className="text-[28px] font-bold leading-9">{isSeries && eachCents != null ? INVITE_COPY.perLesson.replace('{amount}', formatMoney(eachCents)) : formatMoney(creditPays ? 0 : invite.priceCents)}</p>
        </div>
        {ways !== null && (
          <PayWaysPicker
            options={ways.map((o) => ({ method: o.method, totalCents: o.totalCents, feeCents: o.processingFeeCents }))}
            prepaid={!isSeries && creditsLeft > 0 ? { label: INVITE_COPY.prepaidLeft.replace('{n}', String(creditsLeft)) } : null}
            playersText={kidName ?? 'Me'}
            sentence={sentence}
            value={payChoice}
            onChange={(choice) => { if (choice === 'prepaid') setUseCredit(true); else { setUseCredit(false); setMethod(choice) } }}
            box={isSeries ? seriesBox : undefined}
          />
        )}
        {isSeries && canPickSome && (
          <div className="space-y-2">
            <button type="button" className="text-sm font-medium underline" onClick={() => setShowSome((s) => !s)}>{INVITE_COPY.someOfThem}</button>
            {showSome && (
              <fieldset className="space-y-2">
                {days.map((d) => (
                  <label key={d.date} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm">
                    <input
                      type="checkbox"
                      className="accent-[#4F7463]"
                      checked={wanted.includes(d.date)}
                      onChange={() => setPickedDates((prev) => {
                        const cur = prev ?? days.map((x) => x.date)
                        return cur.includes(d.date) ? cur.filter((x) => x !== d.date) : [...cur, d.date]
                      })}
                    />
                    <span className="font-medium">{d.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )}
        {noLoginLine && <p className="text-sm text-muted-foreground">{noLoginLine}</p>}
        {!isSeries && !creditPays && howToPay && (chosen?.method === 'venmo' || chosen?.method === 'zelle') && (
          <SendMoneyBlock howToPay={howToPay} method={chosen.method} amountText={formatMoney(invite.priceCents)} coachFirst={coachFirst} />
        )}
        <StickyActions>
          <Button className="w-full" disabled={pending || (!creditPays && !chosen) || (isSeries && showSome && wanted.length === 0)} onClick={confirm}><FreshWords>{pending ? INVITE_COPY.booking : confirmLabel}</FreshWords></Button>
        </StickyActions>
      </div>
    </Sheet>
  )
}
