"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useResetOnReturn } from '@/lib/client/use-reset-on-return'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { FreshWords } from '@/components/fresh-words'
import { CheckboxField } from '@/components/ui/field'
import { ApiError } from '@/lib/api'
import { send, useAction } from '@/lib/client/actions'
import { BOOKING_COPY, CARD_TIMING_LABELS, CLASS_WAITLIST_COPY, FAMILY_LINK_COPY, JOIN_REQUEST_COPY, OFFER_COPY, PAY_COPY, formatHeldUntil, formatMoney, policyLabel } from '@/lib/format'
import { familyHref, useHere } from '@/lib/client/here'
import type { PayMethod } from '@/lib/pay-methods'
import type { HowToPay, PayOption, SessionWithOptions } from '@/api/types.gen'
import { businessNow } from '@/web/config'
import { AskToJoinPanel, type AskToJoinPanelProps } from '@/components/ask-to-join'
import { PayWaysPicker, type PayChoice } from '@/components/pay-ways-picker'
import { SendMoneyBlock } from '@/components/how-to-pay'
import { StickyActions } from '@/components/sticky-actions'
import { createBooking, getSession, quoteOrder } from '@/api/sdk.gen'
import { bookingDoneLine, bookingSnapshotOf, capacityNoticeOf, cardChargeSentence, changeLines, firstBookedStartsAt, joinDateLabels, onceFallbackCents, onceInOf, quoteShortOf, reportsSent, shortDay, shortMonthDay, singlePaySentence, snapshotDiff, splitPicked, startsNear, weeklyCardSentence, weeklyCashSentence, weeklyDoneLine, weeklyLines, weeklyOutsideSentence, weeklyPayRows } from './which-date'
import type { BookingSnapshot, QuoteOnceIn, WeeklyPayPlayer, WeeklyQuotePlayer } from './which-date'
import { formatDateTime, timeRangeBetween } from '@/lib/time'
import { toast } from 'sonner'

interface Props {
  session: SessionWithOptions
  signedIn: boolean
  family: { id: string; name: string; junior: boolean; needsRatingOrTier: boolean; needsApproval: boolean; blocked: string | null; note: string | null }[]
  picked: string[]
  credits: number
  full: boolean
  payOptions: PayOption[]
  suggestedMethod: PayMethod | null
  noun: string
  perLesson: boolean
  plan: { untilDate: string; sentence: string; count: number } | null
  defaultStep?: 'who' | 'pay'
  onStep?: (step: 'who' | 'check' | 'pay') => void
  ask?: AskToJoinPanelProps | null
  sessionHow?: HowToPay | null
  invites?: { playerId: string; line: string; inviteLink: string }[]
  nowMs?: number | null
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

export function BookPanel({ session, signedIn, family, picked, credits, full, payOptions, suggestedMethod, noun, perLesson, plan, defaultStep = 'who', onStep, ask, sessionHow = null, invites = [], nowMs = null }: Props) {
  const here = useHere()
  const router = useRouter()
  const book = useAction(createBooking)
  const open = family.filter((p) => !p.blocked)
  const start = [...new Set(picked.filter((id) => open.some((p) => p.id === id)))]
  const initial = perLesson && start.length > 1 ? [] : start
  const [playerIds, setPlayerIds] = useState<string[]>(initial.length ? initial : family.length === 1 && open.length === 1 ? [open[0].id] : [])
  const [prepaidChoice, setPrepaidChoice] = useState<boolean | null>(false)
  const [step, setStep] = useState<'who' | 'check' | 'pay'>(defaultStep)
  useEffect(() => { onStep?.(step) }, [step, onStep])
  const [overrideSession, setOverrideSession] = useState<SessionWithOptions | null>(null)
  const [snapshot, setSnapshot] = useState(() => bookingSnapshotOf(session))
  const [notice, setNotice] = useState<{ before: BookingSnapshot; after: BookingSnapshot; changed: string[] } | null>(null)
  const [invitedFlash, setInvitedFlash] = useState<{ message: string; inviteLink: string | null } | null>(null)
  const [struck, setStruck] = useState<{ playerId: string; line: string; inviteLink: string }[]>([])
  const struckById = new Map(struck.map((s) => [s.playerId, s]))
  const shownFamily = struck.length ? family.map((p) => struckById.has(p.id) ? { ...p, blocked: struckById.get(p.id)!.line } : p) : family
  const shownInvites = struck.length ? [...invites.filter((i) => !struckById.has(i.playerId)), ...struck] : invites
  const invitedOnly = playerIds.length > 0 && playerIds.every((id) => shownInvites.some((i) => i.playerId === id))
  const live = overrideSession ?? session
  const livePayOptions = overrideSession?.payOptions ?? payOptions
  const [method, setMethod] = useState<PayMethod | null>(livePayOptions.find((o) => o.method === suggestedMethod)?.method ?? livePayOptions[0]?.method ?? null)
  const [totals, setTotals] = useState<Record<string, { total: string; totalCents: number; howToPay: HowToPay | null; feeText: string | null; payPlayers: WeeklyPayPlayer[] }> | null>(null)
  const selected = family.find((p) => p.id === playerIds[0])
  const { bookableIds, needyIds } = splitPicked(family, playerIds)
  const mixed = !full && needyIds.length > 0 && bookableIds.length > 0
  const free = !full && live.priceCents === 0
  const lessons = plan ? plan.count : 1
  const prepaidAvailable = playerIds.length === 1 && credits > 0 && !full && !free && !plan && selected != null && !selected.blocked && !selected.needsRatingOrTier && !selected.needsApproval
  const useCredit = prepaidChoice ?? prepaidAvailable
  const creditPays = prepaidAvailable && useCredit
  const quoteIds = mixed ? bookableIds : playerIds
  const needsQuote = quoteIds.length > 1 || plan !== null
  const spotsLeft = live.capacity - live.seatsTaken
  const overPicked = !full && plan == null && quoteIds.length > spotsLeft && quoteIds.length > 0
  const [capacityFlash, setCapacityFlash] = useState<number | null>(null)
  const capacityBlocked = overPicked || capacityFlash != null
  const capacityLeft = overPicked ? spotsLeft : capacityFlash

  useEffect(() => { setCapacityFlash(null) }, [playerIds])
  const askInstead = ask != null && playerIds.length > 0 && playerIds.every((id) => family.find((p) => p.id === id)?.needsApproval)
  const namesFor = (ids: string[]) => ids.map((id) => { const p = family.find((x) => x.id === id); return p && (p.junior ? firstName(p.name) : 'Me') }).filter((n): n is string => Boolean(n))
  const whoNames = namesFor(playerIds)
  const bookableNames = namesFor(bookableIds)
  const needyNames = namesFor(needyIds)
  const inClause = (names: string[]) => names.length === 1 ? (names[0] === 'Me' ? 'you’re in' : `${names[0]} is in`) : 'they’re in'
  const stepOneTotal = plan ? live.priceCents * plan.count * Math.max(1, playerIds.length) : live.priceCents * Math.max(1, playerIds.length)
  const eachCents = live.priceCents * lessons
  const payBase = (plan ? live.priceCents * plan.count : live.priceCents) * Math.max(1, quoteIds.length)
  const [checkAsk, setCheckAsk] = useState<{ label: string; text: string } | null>(null)
  const [onceIn, setOnceIn] = useState<QuoteOnceIn | null>(null)
  const [weekQuote, setWeekQuote] = useState<{ players: WeeklyQuotePlayer[]; totalCents: number; repeatVersion: string | null } | null>(null)
  const [quoteKey, setQuoteKey] = useState(0)
  const onceCents = onceIn?.totalCents ?? onceFallbackCents(live.priceCents, lessons, needyIds.length)
  const week = plan && weekQuote && playerIds.length > 0 ? weeklyLines(weekQuote.players, playerIds, live.timezone, (id) => { const m = family.find((x) => x.id === id); return m ? (m.junior ? firstName(m.name) : 'me') : null }) : null
  const weekEach = week && week.booked.length > 0 && week.booked.every((b) => b.priceCents === (week.booked[0] as { priceCents: number }).priceCents) ? week.booked[0] : null
  const allWait = plan != null && week != null && week.booked.length === 0 && week.waitCount > 0
  const label = !playerIds.length ? PAY_COPY.pickWho : full ? 'Join the waitlist' : askInstead ? JOIN_REQUEST_COPY.askToJoin : allWait ? 'Join the waitlist' : free ? 'Book' : 'Next'
  const weekBase = plan && weekQuote ? weekQuote.totalCents : payBase

  useEffect(() => {
    if (step !== 'who' || !signedIn || full || (needyIds.length === 0 && plan == null)) return
    let liveFetch = true
    send(quoteOrder, { body: { sessionId: session.id, playerIds, ...(plan ? { repeat: { untilDate: plan.untilDate } } : {}) } }).then(
      (q) => {
        if (!liveFetch) return
        setOnceIn(onceInOf(q))
        setCheckAsk(q.ask ? { label: q.ask.label, text: q.ask.text } : null)
        setWeekQuote({ players: (q.players ?? []).map((p) => ({ playerId: p.playerId, dates: (p.dates ?? []).map((d) => ({ sessionId: d.sessionId, startsAt: d.startsAt, priceCents: d.priceCents, status: d.status })) })), totalCents: q.totalCents, repeatVersion: q.repeatVersion ?? null })
      },
      () => undefined,
    ).catch(() => undefined)
    return () => { liveFetch = false }
  }, [step, signedIn, full, session.id, playerIds, plan, needyIds.length, quoteKey])

  useEffect(() => {
    if (step !== 'pay' || !signedIn || !needsQuote || full) return
    let liveFetch = true
    const methods = livePayOptions.map((o) => o.method)
    Promise.all(methods.map((m) => send(quoteOrder, { body: { sessionId: session.id, playerIds: quoteIds, method: m, ...(plan ? { repeat: { untilDate: plan.untilDate } } : {}) } }).then(
      (q) => [m, q] as const,
      () => [m, null] as const,
    ))).then((rows) => {
      if (!liveFetch) return
      const first = rows.map(([, q]) => q).find((q) => q != null)
      if (plan == null && first && quoteShortOf(first.players)) {
        setCapacityFlash(spotsLeft)
        setStep('who')
        router.refresh()
        return
      }
      const map: Record<string, { total: string; totalCents: number; howToPay: HowToPay | null; feeText: string | null; payPlayers: WeeklyPayPlayer[] }> = {}
      for (const [m, q] of rows) if (q) map[m] = { total: q.totalText, totalCents: q.totalCents, howToPay: (q as typeof q & { howToPay?: HowToPay | null }).howToPay ?? null, feeText: q.feeText ?? null, payPlayers: (q.players ?? []).map((p) => ({ playerId: p.playerId, name: p.name ?? null, dates: (p.dates ?? []).map((d) => ({ sessionId: d.sessionId, startsAt: d.startsAt, endsAt: (d as typeof d & { endsAt?: string | null }).endsAt ?? null, priceCents: d.priceCents, feeCents: (d as typeof d & { feeCents?: number }).feeCents ?? 0, chargeAt: 'chargeAt' in d ? (d as typeof d & { chargeAt?: string | null }).chargeAt ?? null : undefined, status: d.status })) })) }
      setTotals(map)
    }).catch(() => undefined)
    return () => { liveFetch = false }
  }, [step, signedIn, needsQuote, full, session.id, quoteIds, plan, livePayOptions, router, spotsLeft])

  const [leaving, setLeavingState] = useState(false)
  const leavingRef = useRef(false)
  const setLeaving = useCallback((on: boolean) => { leavingRef.current = on; setLeavingState(on) }, [])
  const stopLeaving = useCallback(() => { if (!leavingRef.current) return; setLeaving(false); router.refresh() }, [router, setLeaving])
  const [booking, setBooking] = useState(false)
  const busy = book.pending || booking || leaving
  useResetOnReturn(stopLeaving)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || leavingRef.current || (useCredit && !creditPays)) return
    if (!full && step === 'who' && askInstead) return
    if (!full && step === 'who' && capacityBlocked) return
    if (!full && (step === 'who' || step === 'check')) {
      if (step === 'who') {
        setSnapshot(bookingSnapshotOf(session))
        setNotice(null)
      }
      const target = step === 'who'
        ? (free || allWait ? 'book' : mixed && checkAsk ? 'check' : 'pay')
        : (free ? 'book' : 'pay')
      if (target !== 'book') {
        setStep(target)
        return
      }
    }
    setLeaving(true)
    setInvitedFlash(null)
    try {
      if (!full) {
        const fresh = await send(getSession, { path: { sessionId: session.id } }).catch(() => null)
        if (fresh) {
          const diff = snapshotDiff(snapshot, bookingSnapshotOf(fresh.session))
          if (diff.length) {
            const after = bookingSnapshotOf(fresh.session)
            setOverrideSession(fresh.session)
            setNotice({ before: snapshot, after, changed: diff })
            setSnapshot(after)
            setLeaving(false)
            return
          }
        }
      }
      if (creditPays) setPrepaidChoice(true)
      const bookIds = mixed ? bookableIds : playerIds
      const askRes = mixed ? await book.run({ body: { sessionId: session.id, requestPlayerIds: needyIds } }) : null
      if (mixed && !askRes) {
        setLeaving(false)
        return
      }
      setBooking(true)
      let result: Awaited<ReturnType<typeof send<typeof createBooking>>> | undefined
      try {
        const sentNow = reportsSent({ creditPays, free, full, allWait, method })
        result = await send(createBooking, { body: { sessionId: session.id, playerIds: bookIds, useCredit: creditPays, ...(creditPays || free ? {} : { method }), ...(plan && !full ? { repeat: { untilDate: plan.untilDate } } : {}), ...(plan && weekQuote?.repeatVersion ? { repeatVersion: weekQuote.repeatVersion } : {}), ...(sentNow ? { sent: true, seenTotalCents: payTotalCents ?? weekBase } : {}) } })
      } catch (error) {
        if (error instanceof ApiError && error.reason === 'not_enough_spots' && plan == null) {
          const left = typeof error.details.spotsLeft === 'number' ? error.details.spotsLeft : spotsLeft
          setCapacityFlash(left)
          setStep('who')
          setBooking(false)
          setLeaving(false)
          router.refresh()
          return
        }
        if (error instanceof ApiError && ['amount_changed', 'version_changed'].includes(error.reason ?? '')) {
          toast.error(error.message)
          setCapacityFlash(null)
          setTotals(null)
          if (plan) setQuoteKey((k) => k + 1)
          setStep('who')
          setBooking(false)
          setLeaving(false)
          router.refresh()
          return
        }
        if (error instanceof ApiError && error.reason === 'already_invited') {
          const playerId = typeof error.details.playerId === 'string' ? error.details.playerId : null
          const fresh = await send(getSession, { path: { sessionId: session.id } }).catch(() => null)
          const live = fresh?.invitedPlayers.find((p) => p.playerId === playerId) ?? fresh?.invitedPlayers[0] ?? null
          const entry = live
            ? { playerId: live.playerId, line: live.holdUntil ? JOIN_REQUEST_COPY.invitedHeld.replace('{when}', formatHeldUntil(live.holdUntil, session.timezone)) : CLASS_WAITLIST_COPY.invitedBadge, inviteLink: live.inviteLink }
            : invites.find((i) => i.playerId === playerId) ?? invites[0] ?? null
          if (entry) {
            setStruck((s) => s.some((x) => x.playerId === entry.playerId) ? s : [...s, entry])
            setPlayerIds((ids) => ids.filter((id) => id !== entry.playerId))
          }
          setInvitedFlash({ message: error.message, inviteLink: entry?.inviteLink ?? null })
          setStep('who')
          setBooking(false)
          setLeaving(false)
          return
        }
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
        result = undefined
      }
      setBooking(false)
      if (!result) {
        setLeaving(false)
        if (plan) setQuoteKey((k) => k + 1)
        if (creditPays) router.refresh()
        return
      }
      const asked = askRes?.requested ?? []
      if (result.checkoutUrl) {
        if (asked.length && askRes) toast.success(askRes.message)
        window.location.assign(result.checkoutUrl)
      } else {
        const dateLabelOf = (sessionId: string | null) => {
          const hit = weekQuote?.players.flatMap((p) => p.dates).find((d) => d.sessionId === sessionId)
          return hit?.startsAt ? shortMonthDay(hit.startsAt, live.timezone) : null
        }
        const weeklyMessage = plan && weekQuote ? (() => {
          const booked = [...new Set(result.bookings.map((b) => b.sessionId))].map(dateLabelOf).filter((l): l is string => l != null)
          const waited = [...new Set(result.waitlisted.map((b) => b.sessionId))].map(dateLabelOf).filter((l): l is string => l != null)
          return weeklyDoneLine(booked, waited) ?? (booked.length === 0 && waited.length > 0 ? result.message : null)
        })() : null
        const position = (result.waitlisted[0] as unknown as { position?: number | null } | undefined)?.position ?? null
        const only = whoNames.length === 1 ? whoNames[0] : undefined
        const subject = only == null ? 'they' : only === 'Me' ? 'you' : only
        toast.success(bookingDoneLine({
          booked: result.bookings.length,
          waitlisted: result.waitlisted.length,
          requested: asked.length + result.requested.length,
          message: weeklyMessage ?? (asked.length && askRes ? `${result.message} ${askRes.message}` : result.message),
          position,
          askedSubject: subject,
          title: session.title,
          who: whoNames,
        }, firstName(session.providerName)))
        setLeaving(false)
        router.push(result.manageUrl)
      }
    } catch {
      setLeaving(false)
    }
  }

  const toggle = (id: string, on: boolean) => setPlayerIds(on ? [...playerIds, id] : playerIds.filter((p) => p !== id))
  const chosen = livePayOptions.find((o) => o.method === method) ?? null
  const payHow = method != null && totals != null ? totals[method]?.howToPay ?? sessionHow : sessionHow
  const totalsReady = !needsQuote || totals !== null
  const totalFor = (m: PayMethod): string | null => {
    if (!needsQuote) { const o = livePayOptions.find((x) => x.method === m); return o ? formatMoney(o.totalCents) : null }
    return totals?.[m]?.total ?? null
  }
  const payTotal = method ? totalFor(method) : null
  const payTotalCents = method ? (!needsQuote ? (livePayOptions.find((x) => x.method === method)?.totalCents ?? null) : (totals?.[method]?.totalCents ?? null)) : null
  const feeCents = method === 'card' ? (!needsQuote ? (chosen?.processingFeeCents ?? 0) : (payTotalCents != null && payTotalCents > weekBase ? payTotalCents - weekBase : 0)) : 0
  const centsFor = (m: PayMethod): { totalCents: number; feeCents: number } | null => {
    if (!needsQuote) { const o = livePayOptions.find((x) => x.method === m); return o ? { totalCents: o.totalCents, feeCents: o.processingFeeCents } : null }
    const t = totals?.[m]
    return t ? { totalCents: t.totalCents, feeCents: Math.max(0, t.totalCents - weekBase) } : null
  }
  const [orderBy] = useState(method)
  const wayOptions = totalsReady ? [...livePayOptions]
    .sort((a, b) => (a.method === orderBy ? 0 : 1) - (b.method === orderBy ? 0 : 1))
    .map((o) => ({ method: o.method, ...(centsFor(o.method) ?? { totalCents: 0, feeCents: 0 }) })) : []
  const payChoice: PayChoice = creditPays ? 'prepaid' : (method ?? 'card')
  const juniorFirst = playerIds.map((id) => family.find((x) => x.id === id)).find((p) => p?.junior)?.name
  const singleMethod = payChoice === 'prepaid' ? 'prepaid' : method
  const single = plan == null && singleMethod != null && payTotalCents != null ? singlePaySentence({
    method: singleMethod,
    priceCents: singleMethod === 'card' ? Math.max(0, payTotalCents - feeCents) : payTotalCents,
    windowHours: live.cancelWindowHours, feePct: live.lateCancelFeePct, startsAt: live.startsAt, nowMs: nowMs ?? businessNow().getTime(),
    cardTiming: chosen?.cardTiming ?? null, coachFirst: firstName(session.providerName), timeZone: live.timezone,
    kind: session.kind as string, cardFeeCents: singleMethod === 'card' ? feeCents : 0,
    childFirstName: juniorFirst ? firstName(juniorFirst) : null,
  }) : null
  const payPlayers = method && totals ? totals[method]?.payPlayers ?? null : null
  const payDated = payPlayers != null && payPlayers.some((p) => p.dates.some((d) => d.chargeAt !== undefined))
  const firstNear = payPlayers != null && startsNear(firstBookedStartsAt(payPlayers, playerIds), live.cancelWindowHours, nowMs ?? businessNow().getTime())
  const datePrices = payPlayers != null ? (() => {
    const bySession = new Map<string, { startsAt: string; priceCents: number }>()
    for (const p of payPlayers) {
      if (p.playerId == null || !playerIds.includes(p.playerId)) continue
      for (const d of p.dates) {
        if (d.status !== 'book' || !d.startsAt) continue
        const key = d.sessionId ?? d.startsAt
        const row = bySession.get(key) ?? { startsAt: d.startsAt, priceCents: 0 }
        row.priceCents += d.priceCents
        bySession.set(key, row)
      }
    }
    return [...bySession.values()].sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1))
  })() : []
  const weeklyCard = plan != null && chosen?.method === 'card' && !creditPays
    ? weeklyCardSentence({ windowHours: live.cancelWindowHours, priceCents: live.priceCents, lateFeePct: live.lateCancelFeePct, firstNear, playerCount: playerIds.length, datePrices, timeZone: live.timezone })
    : null
  const cardSentence = single ?? weeklyCard ?? (chosen?.method === 'card' && !creditPays ? cardChargeSentence({
    windowHours: live.cancelWindowHours, startsAt: live.startsAt, timeZone: live.timezone, priceCents: plan ? weekBase : live.priceCents,
    lateFeePct: live.lateCancelFeePct, cardFeeCents: feeCents, totalCents: payTotalCents ?? weekBase,
    timing: chosen.cardTiming ?? 'at_booking', childFirstName: juniorFirst ? firstName(juniorFirst) : null,
  }) : null)
  const weeklyOutside = plan != null && !creditPays && (method === 'venmo' || method === 'zelle')
    ? weeklyOutsideSentence({ windowHours: live.cancelWindowHours, priceCents: live.priceCents, lateFeePct: live.lateCancelFeePct, coachFirst: firstName(session.providerName), playerCount: playerIds.length, firstNear, datePrices, timeZone: live.timezone })
    : plan != null && !creditPays && method === 'cash'
      ? weeklyCashSentence({ windowHours: live.cancelWindowHours, priceCents: live.priceCents, lateFeePct: live.lateCancelFeePct, playerCount: playerIds.length, firstNear, datePrices, timeZone: live.timezone })
      : null
  const payRows = plan != null && !creditPays && payDated && payPlayers && (method === 'card' || method === 'venmo' || method === 'zelle' || method === 'cash')
    ? weeklyPayRows(payPlayers, playerIds, (id) => {
        const p = family.find((x) => x.id === id)
        if (p) return firstName(p.name)
        const qp = payPlayers.find((x) => x.playerId === id)
        return qp?.name ? firstName(qp.name) : null
      }, method === 'card', live.cancelWindowHours, live.timezone)
    : null
  const payFeeLine = method === 'card' && totals && totals[method]?.feeText ? totals[method].feeText!.replace(/^Card fee /, '') : null
  const timing = chosen && chosen.method === 'card' && chosen.cardTiming !== 'at_booking' && chosen.cardTiming ? CARD_TIMING_LABELS[chosen.cardTiming as keyof typeof CARD_TIMING_LABELS] : null
  const bookLabel = creditPays ? 'Book' : chosen?.method === 'card' ? `Book · ${payTotal ?? ''}`.trimEnd() : chosen?.method === 'venmo' || chosen?.method === 'zelle' ? 'I’ve sent it' : 'Book'
  const dayLine = `${formatDateTime(live.startsAt, live.timezone, { hour: undefined, minute: undefined })} · ${timeRangeBetween(live.startsAt, live.endsAt, live.timezone)}`
  const panelName = playerIds.length === 1
    ? (() => { const p = family.find((x) => x.id === playerIds[0]); return p == null ? ask?.playerName ?? 'Me' : p.junior ? firstName(p.name) : 'Me' })()
    : whoNames.join(', ')
  const soloBlocked = family.length === 1 && family[0].blocked != null ? family[0].blocked : null
  const picker = family.length > 1 && (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Who’s playing?</legend>
      {shownFamily.map((p) => (
        <div key={p.id} className={p.blocked ? 'text-muted-foreground' : undefined}>
          {perLesson ? (
            <label className="flex items-start gap-3 text-sm">
              <input type="radio" name="lesson-player" value={p.id} checked={playerIds.includes(p.id)} disabled={Boolean(p.blocked)}
                onChange={() => setPlayerIds([p.id])} className="mt-1 h-4 w-4 accent-clay-500" />
              {p.junior ? p.name : `${p.name} (me)`}
            </label>
          ) : <CheckboxField label={p.junior ? p.name : `${p.name} (me)`} checked={playerIds.includes(p.id)}
            disabled={Boolean(p.blocked) || (full && !playerIds.includes(p.id) && playerIds.length > 0)} onChange={(e) => toggle(p.id, e.target.checked)} />}
          {(p.blocked ?? (playerIds.includes(p.id) && p.needsApproval ? `${firstName(session.providerName)} answers first.` : p.note)) && <p className="ml-7 text-xs text-muted-foreground">{p.blocked ?? (playerIds.includes(p.id) && p.needsApproval ? `${firstName(session.providerName)} answers first.` : p.note)}</p>}
        </div>
      ))}
    </fieldset>
  )

  const flatAsk = step === 'who' && askInstead && ask != null
  return (
    <form onSubmit={submit} className={flatAsk ? 'space-y-4' : 'space-y-4 rounded-2xl border bg-white p-6'}>
      {step === 'who' && <h2 className="font-semibold">{full ? `This ${noun} is full` : 'Book your spot'}</h2>}
      {step === 'who' && full && <p className="text-sm text-muted-foreground">{JOIN_REQUEST_COPY.fullTold}</p>}
      {step === 'who' && invitedFlash && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p>{invitedFlash.message}</p>
          {invitedFlash.inviteLink && <Button variant="outline" size="sm" asChild className="mt-2"><Link href={invitedFlash.inviteLink}>{OFFER_COPY.reviewInvite}</Link></Button>}
        </div>
      )}
      {signedIn ? (
        <>
          {step === 'who' ? (
            <>
            {shownInvites.length > 0 && (
              <div className="space-y-2">
                {shownInvites.map((i) => (
                  <div key={i.playerId} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-4 text-sm">
                    <p className="font-medium">{i.line}</p>
                    <Button variant="outline" size="sm" asChild><Link href={i.inviteLink}>{OFFER_COPY.reviewInvite}</Link></Button>
                  </div>
                ))}
              </div>
            )}
            {askInstead && ask ? (
              <>
                {picker}
                <AskToJoinPanel {...ask} playerIds={playerIds} playerName={panelName} flat />
              </>
            ) : (
            <>
              {picker}
              {soloBlocked && <p className="text-sm text-muted-foreground">{soloBlocked}</p>}
              {!full && plan && week && playerIds.length > 0 && (
                <>
                  {week.bookLine && <p className="text-sm text-muted-foreground">{week.bookLine}</p>}
                  {week.alreadyOn.map((a) => {
                    const m = family.find((x) => x.id === a.playerId)
                    if (!m) return null
                    const line = m.junior ? `${firstName(m.name)} is already booked on ${joinDateLabels(a.parts)}.` : `You're already booked on ${joinDateLabels(a.parts)}.`
                    return <p key={a.playerId} className="text-sm text-muted-foreground">{line}</p>
                  })}
                  {week.lines.filter((l) => l !== week.bookLine).map((line) => (
                    <p key={line} className="text-sm text-muted-foreground">{line}</p>
                  ))}
                </>
              )}
              {!full && plan && week && week.booked.length > 0 && (
                <div className="space-y-2">
                  <h2 className="text-sm font-medium">Plan</h2>
                  <dl className="space-y-1 rounded-[17px] border border-[#E4E8E6] bg-white p-4 text-sm">
                    {week.booked.map((b) => (
                      <div key={`${b.label}-${b.priceCents}`} className="flex justify-between"><dt className="text-muted-foreground">{b.label}{b.who ? ` · ${b.who}` : ''}</dt><dd className="font-medium">{formatMoney(b.priceCents * b.spots)}</dd></div>
                    ))}
                  </dl>
                </div>
              )}
              {capacityBlocked && capacityLeft != null ? (
                <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <p>{capacityNoticeOf(capacityLeft)}</p>
                </div>
              ) : !full && !invitedOnly && (
                <dl className="space-y-1 rounded-[17px] border border-[#E4E8E6] bg-white p-4 text-sm">
                  {playerIds.length === 0 ? (
                    <div className="flex justify-between"><dt className="text-muted-foreground">Price</dt><dd className="font-medium">{formatMoney(eachCents)} per player</dd></div>
                  ) : plan && week && weekQuote ? (
                    <>
                      {weekEach && (
                        <div className="flex justify-between"><dt className="text-muted-foreground">Price</dt><dd className="font-medium">{week.booked.some((b) => b.spots !== playerIds.length) ? `${formatMoney(weekEach.priceCents)} × ${week.spots} spots` : `${formatMoney(weekEach.priceCents)} per lesson × ${week.booked.length}${playerIds.length > 1 ? ` × ${playerIds.length}` : ''}`}</dd></div>
                      )}
                      <div className="flex justify-between"><dt className="text-muted-foreground">To pay · {whoNames.length ? whoNames.join(', ') : 'Me'}</dt><dd className="font-medium">{formatMoney(weekQuote.totalCents)}</dd></div>
                    </>
                  ) : mixed ? (
                    <>
                      <div className="flex justify-between"><dt className="text-muted-foreground">To pay · {bookableNames.join(', ')}</dt><dd className="font-medium">{formatMoney(payBase)}</dd></div>
                      <div className="flex justify-between"><dt className="text-muted-foreground">To pay once {inClause(needyNames)}</dt><dd className="font-medium">{formatMoney(onceCents)}</dd></div>
                    </>
                  ) : free ? (
                    <div className="flex justify-between"><dt className="text-muted-foreground">Price</dt><dd className="font-medium">Free</dd></div>
                  ) : (
                    <>
                      <div className="flex justify-between"><dt className="text-muted-foreground">Price</dt><dd className="font-medium">{formatMoney(stepOneTotal)}</dd></div>
                      <div className="flex justify-between"><dt className="text-muted-foreground">To pay · {whoNames.length ? whoNames.join(', ') : 'Me'}</dt><dd className="font-medium">{formatMoney(stepOneTotal)}</dd></div>
                    </>
                  )}
                </dl>
              )}
            </>
            )}
            </>
          ) : step === 'check' ? (
            <>
              <button type="button" onClick={() => setStep('who')} className="flex min-h-11 items-center text-sm font-medium text-court-500 hover:underline">‹ Back</button>
              <div className="rounded-[17px] border border-[#E4E8E6] bg-white p-4 text-sm">
                <p className="font-semibold">{checkAsk?.label}</p>
                <p className="mt-1 text-muted-foreground">{checkAsk?.text}</p>
              </div>
            </>
          ) : step === 'pay' ? (
            <>
              <button type="button" onClick={() => setStep('who')} className="flex min-h-11 items-center text-sm font-medium text-court-500 hover:underline">‹ Back</button>
              <div className="space-y-1 text-sm">
                <p className="font-semibold">{live.title}</p>
                <p className="text-muted-foreground">{live.providerName} · {plan && week && week.booked.length ? joinDateLabels(week.booked.map((b) => b.label)) : plan ? plan.sentence.replace(/^You book /, '').replace(/\.$/, '') : dayLine}</p>
                {plan && week && week.lines.filter((l) => l !== week.bookLine).map((line: string) => (
                  <p key={line} className="text-sm text-muted-foreground">{line}</p>
                ))}
                <p className="text-[28px] font-bold leading-9">{creditPays ? formatMoney(0) : payTotal ?? formatMoney(weekBase)}</p>
              </div>
              {payRows && payRows.length > 0 && (
                <dl className="space-y-1 rounded-[17px] border border-[#E4E8E6] bg-white p-4 text-sm">
                  {payRows.map((r) => (
                    <div key={`${r.left} · ${r.right}`} className="flex justify-between gap-3"><dt className="text-muted-foreground">{r.left}</dt><dd className="text-right font-medium">{r.right}</dd></div>
                  ))}
                  {payFeeLine && (
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Card fee</dt><dd className="text-right font-medium">{payFeeLine}</dd></div>
                  )}
                </dl>
              )}
              {notice && (
                <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-semibold">What changed</p>
                  {changeLines(notice.before, notice.after, notice.changed, firstName(session.providerName), live.timezone, plan ? shortDay(session.startsAt, live.timezone) : 'It').map((line) => <p key={line}>{line}</p>)}
                  <p>Nothing was booked or charged.</p>
                </div>
              )}
              {totalsReady ? (
                <>
                <PayWaysPicker
                  options={wayOptions}
                  prepaid={prepaidAvailable ? { label: `Use a prepaid lesson (${credits} left)` } : null}
                  playersText={mixed ? bookableNames.join(', ') : whoNames.join(', ')}
                  sentence={single ?? weeklyOutside ?? cardSentence ?? `${policyLabel(live.cancelWindowHours, live.lateCancelFeePct, live.noShowFeePct)}${timing ? ` ${timing}` : ''}`}
                  value={payChoice}
                  onChange={(choice) => { if (choice === 'prepaid') setPrepaidChoice(true); else { setPrepaidChoice(false); setMethod(choice) } }}
                />
                {!creditPays && payHow && (method === 'venmo' || method === 'zelle') && (
                  <SendMoneyBlock howToPay={payHow} method={method} amountText={payHow.amountText} coachFirst={firstName(session.providerName)} />
                )}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Getting the totals…</p>
              )}
            </>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{BOOKING_COPY.signInToBook}</p>
      )}
      {signedIn ? (
        step === 'who' && (askInstead || capacityBlocked || invitedOnly) ? null : (
        <>
        <StickyActions>
          <Button
            className="w-full"
            disabled={busy || !playerIds.length || (useCredit && !creditPays) || (step === 'check' && !checkAsk) || (step === 'pay' && !full && !totalsReady) || (step === 'pay' && !full && !creditPays && !method)}
          ><FreshWords>{busy && leaving ? 'Booking…' : step === 'who' ? label : step === 'check' ? 'Book and ask' : bookLabel}</FreshWords></Button>
          {step === 'who' && <p className="text-center text-xs text-muted-foreground">{FAMILY_LINK_COPY.addingChild} <Link className="relative underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" href={familyHref(here, 'add')}>{FAMILY_LINK_COPY.addInFamily}</Link></p>}
        </StickyActions>
        {step === 'who' && full && <div aria-hidden="true" className="h-[104px]" />}
        </>
        )
      ) : (
        <Link href={`/login?next=${encodeURIComponent(`/s/${session.id}`)}`}
          className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600">{BOOKING_COPY.signInButton}</Link>
      )}
    </form>
  )
}
