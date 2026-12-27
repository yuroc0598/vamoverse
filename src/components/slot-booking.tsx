'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { bookOpenTime, getSignedIn, listOpenTimes, listPlayers, quoteOpenTime } from '@/api/sdk.gen'
import type { FamilyPlayer, OpenSlot, SlotQuote } from '@/api/types.gen'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import type { PayMethod } from '@/lib/pay-methods'
import { formatMoney, firstNameOf } from '@/lib/format'
import { formatDateTime, timeRangeBetween } from '@/lib/time'
import { Button } from '@/components/ui/button'
import { FreshWords } from '@/components/fresh-words'
import { Sheet } from '@/components/sheet'
import { StickyActions } from '@/components/sticky-actions'
import { PayWaysPicker, type PayChoice } from '@/components/pay-ways-picker'
import { OPEN_TIMES_COPY, createSlotRace, slotCancelSentence, slotForPlayer, slotPlayerFor, slotPrepaidSentence } from '@/lib/open-times'
import { SendMoneyBlock } from '@/components/how-to-pay'
import { slotHowToPay } from '@/lib/open-times'

export function termsChangedOf(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.reason !== 'terms_changed') return null
  const lines = error.details.lines
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) return null
  return lines
}

export interface SlotBookingSheetProps {
  slot: OpenSlot
  quote: SlotQuote
  slug: string
  role: 'private' | 'hitting' | null
  coachName: string
  timeZone: string
  kindLabel: string
  lengthMinutes: number | null
  initialPlayerId?: string | null
  onTaken: (error: unknown) => void
  onClose: () => void
}

export function SlotBookingSheet({ slot, quote, slug, role, coachName, timeZone, kindLabel, lengthMinutes, initialPlayerId, onTaken, onClose }: SlotBookingSheetProps) {
  const router = useRouter()
  const [family, setFamily] = useState<FamilyPlayer[] | null>(null)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [playerId, setPlayerId] = useState<string | null>(initialPlayerId ?? null)
  const [liveSlot, setLiveSlot] = useState<OpenSlot>(slot)
  const [slotFor, setSlotFor] = useState<string | null>(initialPlayerId ?? null)
  const [loadingSlot, setLoadingSlot] = useState(false)
  const [slotFailed, setSlotFailed] = useState(false)
  const [race] = useState(createSlotRace)
  const [step, setStep] = useState<'who' | 'pay'>('who')
  const [method, setMethod] = useState<PayMethod | null>(quote.payOptions[0]?.method ?? null)
  const [useCredit, setUseCredit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<SlotQuote>(quote)
  const [notice, setNotice] = useState<string[] | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([send(listPlayers, {}).then((f) => f.items, () => []), send(getSignedIn, {}).then((a) => a?.playerId ?? null, () => null)]).then(([items, self]) => {
      if (!live) return
      setFamily(items)
      setSelfId(self)
      const oldest = [...items].filter((p) => p.id !== self).sort((a, b) => (a.birthDate ?? '9999').localeCompare(b.birthDate ?? '9999'))[0]?.id ?? null
      setPlayerId((current) => current ?? oldest ?? self ?? items[0]?.id ?? null)
    })
    return () => { live = false }
  }, [])

  const fetchFor = useCallback(async (want: string | null) => {
    const gen = race.start()
    setLoadingSlot(true)
    setSlotFailed(false)
    try {
      const open = await send(listOpenTimes, { path: { slug }, query: { role: role ?? undefined, days: 42, ...(want ? { forPlayerId: want } : {}) } })
      if (!race.isCurrent(gen)) return
      const hit = slotForPlayer(open, slot)
      if (!hit) {
        onTaken(new Error(OPEN_TIMES_COPY.linkTaken.replace('{coach}', firstNameOf(coachName))))
        return
      }
      const fresh = await send(quoteOpenTime, { body: { slotToken: hit.slotToken } })
      if (!race.isCurrent(gen)) return
      setLiveSlot(hit)
      setShown(fresh)
      setSlotFor(want)
      if (method && !fresh.payOptions.some((o) => o.method === method)) setMethod(fresh.payOptions[0]?.method ?? null)
    } catch {
      if (race.isCurrent(gen)) setSlotFailed(true)
    } finally {
      if (race.isCurrent(gen)) setLoadingSlot(false)
    }
  }, [slug, role, coachName, method, race, onTaken, slot])

  useEffect(() => {
    if (!playerId) return
    const want = slotPlayerFor(playerId, selfId)
    if (want !== slotFor) {
      void fetchFor(want)
      return
    }
    race.start()
    setLoadingSlot(false)
    setSlotFailed(false)
  }, [playerId, selfId, slotFor, fetchFor, race])

  const picked = family?.find((p) => p.id === playerId) ?? null
  const pickedName = picked ? (picked.id === selfId ? 'Me' : firstNameOf(picked.displayName)) : 'Me'
  const orderedFamily = [...(family ?? [])].sort((a, b) => Number(a.id === selfId) - Number(b.id === selfId) || (a.birthDate ?? '9999').localeCompare(b.birthDate ?? '9999'))
  const [orderBy] = useState(method)
  const wayOptions = [...shown.payOptions]
    .sort((a, b) => (a.method === orderBy ? 0 : 1) - (b.method === orderBy ? 0 : 1))
    .map((o) => ({ method: o.method, totalCents: o.totalCents, feeCents: o.processingFeeCents }))
  const chosen = shown.payOptions.find((o) => o.method === method) ?? null
  const howToPay = slotHowToPay(shown)
  const creditPays = useCredit && shown.credits > 0
  const totalCents = chosen?.totalCents ?? shown.priceCents
  const sentence = creditPays
    ? slotPrepaidSentence(shown, picked && picked.id !== selfId ? firstNameOf(picked.displayName) : null)
    : slotCancelSentence(shown, chosen?.method ?? null, picked && picked.id !== selfId ? firstNameOf(picked.displayName) : null)
  const dayLine = `${formatDateTime(liveSlot.startsAt, timeZone, { hour: undefined, minute: undefined })} · ${timeRangeBetween(liveSlot.startsAt, liveSlot.endsAt, timeZone)}`
  const headerLine = lengthMinutes ? `${kindLabel} · ${lengthMinutes} min` : kindLabel
  const payChoice: PayChoice = creditPays ? 'prepaid' : (method ?? 'card')
  const bookLabel = creditPays ? 'Book' : chosen?.method === 'card' ? `Book · ${formatMoney(totalCents)}` : chosen?.method === 'venmo' || chosen?.method === 'zelle' ? 'I’ve sent it' : 'Book'

  async function book() {
    if (busy || !playerId || loadingSlot || slotFailed || (!creditPays && !method)) return
    setBusy(true)
    try {
      const version = (shown as SlotQuote & { termsVersion?: string }).termsVersion ?? null
      const result = await send(bookOpenTime, { body: {
        slotToken: liveSlot.slotToken,
        ...(playerId !== selfId ? { playerId } : {}),
        ...(creditPays ? { useCredit: true } : method ? { method } : {}),
        ...(version ? { termsVersion: version } : {}),
      } })
      if (result.checkoutUrl) {
        window.location.assign(result.checkoutUrl)
      } else {
        router.push(`${result.manageUrl}${result.manageUrl.includes('?') ? '&' : '?'}paid=1`)
      }
    } catch (error) {
      const changed = termsChangedOf(error)
      if (changed) {
        const fresh = await send(quoteOpenTime, { body: { slotToken: liveSlot.slotToken } }).catch(() => null)
        if (fresh) {
          setShown(fresh)
          if (method && !fresh.payOptions.some((o) => o.method === method)) setMethod(fresh.payOptions[0]?.method ?? null)
        }
        setNotice(changed)
      } else if (error instanceof ApiError && error.code === 'conflict') onTaken(error)
      else toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={kindLabel} open onClose={onClose} coversBar>
      <div className="space-y-4">
        {step === 'who' && (
          <div className="space-y-1 text-sm">
            <p className="text-muted-foreground">{headerLine}</p>
            <p className="font-medium">{liveSlot.priceText}</p>
            {loadingSlot && <p className="text-muted-foreground">Updating the price…</p>}
            <p className="text-muted-foreground">{coachName} · {dayLine}</p>
          </div>
        )}
        {step === 'who' ? (
          family === null ? (
            <p className="text-sm text-muted-foreground">Loading your family…</p>
          ) : (
            <>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Who’s playing?</legend>
              {orderedFamily.map((p) => (
                <label key={p.id} className="flex min-h-[46px] cursor-pointer items-center gap-3 rounded-xl border bg-white p-3 text-sm font-medium">
                  <input type="radio" name="slot-player" value={p.id} checked={playerId === p.id}
                    onChange={() => setPlayerId(p.id)} className="h-4 w-4 accent-clay-500" />
                  {p.id === selfId ? `${p.displayName} (me)` : p.displayName}
                </label>
              ))}
            </fieldset>
            {slotFailed && !loadingSlot && (
              <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-medium">Couldn’t load the price.</p>
                <Button type="button" variant="outline" onClick={() => { if (playerId) void fetchFor(slotPlayerFor(playerId, selfId)) }}>Try again</Button>
              </div>
            )}
            </>
          )
        ) : (
          <>
            <button type="button" onClick={() => setStep('who')} className="flex min-h-11 items-center text-sm font-medium text-court-500 hover:underline">‹ Back</button>
            <div className="space-y-1 text-sm">
              <p className="font-semibold">{kindLabel}</p>
              <p className="text-muted-foreground">{coachName} · {dayLine}</p>
              <p className="text-[28px] font-bold leading-9">{formatMoney(creditPays ? 0 : totalCents)}</p>
            </div>
            {notice && (
              <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-semibold">What changed</p>
                {notice.map((line) => <p key={line}>{line}</p>)}
              </div>
            )}
            <PayWaysPicker
              options={wayOptions}
              prepaid={shown.credits > 0 ? { label: `Use a prepaid lesson (${shown.credits} left)` } : null}
              playersText={pickedName}
              sentence={sentence}
              value={payChoice}
              onChange={(choice) => { if (choice === 'prepaid') setUseCredit(true); else { setUseCredit(false); setMethod(choice) } }}
            />
            {!creditPays && howToPay && (method === 'venmo' || method === 'zelle') && (
              <SendMoneyBlock howToPay={howToPay} method={method} amountText={howToPay.amountText} coachFirst={firstNameOf(coachName)} />
            )}
          </>
        )}
        <StickyActions>
          {step === 'who' ? (
            <Button className="w-full" disabled={!playerId || loadingSlot || slotFailed} onClick={() => setStep('pay')}>Next</Button>
          ) : (
            <Button className="w-full" disabled={busy || !playerId || loadingSlot || slotFailed || (!creditPays && !method)} onClick={book}><FreshWords>{busy ? 'Booking…' : bookLabel}</FreshWords></Button>
          )}
        </StickyActions>
      </div>
    </Sheet>
  )
}
