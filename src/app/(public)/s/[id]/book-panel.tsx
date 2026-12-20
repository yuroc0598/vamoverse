"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useResetOnReturn } from '@/lib/client/use-reset-on-return'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/field'
import { call, useCommand } from '@/lib/client/api'
import { BOOKING_COPY, FAMILY_LINK_COPY, LEVEL_GATE_COPY, PAY_COPY } from '@/lib/format'
import { familyHref, useHere } from '@/lib/client/here'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayOption } from '@/server/modules/payments/payhow'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'
import { StickyActions } from '@/components/sticky-actions'

interface Props {
  sessionId: string
  signedIn: boolean
  family: { id: string; name: string; junior: boolean; needsRatingOrTier: boolean; needsApproval: boolean; blocked: string | null; note: string | null }[]
  picked: string[]
  credits: number
  full: boolean
  payOptions: PayOption[]
  suggestedMethod: PayMethod | null
  noun: string
  perLesson: boolean
}

type Quote = { playersText: string; lines: { label: string; amountText: string }[]; feeText: string | null; totalText: string }

export function BookPanel({ sessionId, signedIn, family, picked, credits, full, payOptions, suggestedMethod, noun, perLesson }: Props) {
  const here = useHere()
  const router = useRouter()
  const book = useCommand('bookings.create')
  const open = family.filter((p) => !p.blocked)
  const start = [...new Set(picked.filter((id) => open.some((p) => p.id === id)))]
  const initial = perLesson && start.length > 1 ? [] : start
  const [playerIds, setPlayerIds] = useState<string[]>(initial.length ? initial : family.length === 1 && open.length === 1 ? [open[0].id] : [])
  const [prepaidChoice, setPrepaidChoice] = useState<boolean | null>(null)
  const suggested = payOptions.find((o) => o.method === suggestedMethod)?.method ?? null
  const [method, setMethod] = useState<PayMethod | null>(payOptions.length === 1 ? payOptions[0].method : suggested)
  const [requestId] = useState(() => crypto.randomUUID())
  const [quote, setQuote] = useState<Quote | null>(null)
  const several = playerIds.length > 1
  const selected = family.find((p) => p.id === playerIds[0])
  const prepaidAvailable = playerIds.length === 1 && credits > 0 && !full && selected != null && !selected.blocked && !selected.needsRatingOrTier && !selected.needsApproval
  const useCredit = prepaidChoice ?? prepaidAvailable
  const creditPays = prepaidAvailable && useCredit
  const chosen = payOptions.find((o) => o.method === method)
  const label = !playerIds.length ? PAY_COPY.pickWho : full ? 'Join the waitlist' : creditPays ? 'Book' : chosen?.method === 'card' && chosen.cardTiming === 'at_booking' ? 'Book and pay' : chosen?.method === 'card' ? 'Book (pay after)' : 'Book'
  const missingLevel = family.filter((p) => playerIds.includes(p.id) && p.needsRatingOrTier)

  useEffect(() => {
    if (!signedIn || !several || full) return
    let live = true
    call('orders.quote', { sessionId, playerIds, method }).then((q) => { if (live) setQuote(q) }).catch(() => undefined)
    return () => { live = false }
  }, [signedIn, several, full, sessionId, playerIds, method])

  const [leaving, setLeavingState] = useState(false)
  const leavingRef = useRef(false)
  const setLeaving = useCallback((on: boolean) => { leavingRef.current = on; setLeavingState(on) }, [])
  const stopLeaving = useCallback(() => { if (!leavingRef.current) return; setLeaving(false); router.refresh() }, [router, setLeaving])
  const busy = book.pending || leaving
  useResetOnReturn(stopLeaving)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || leavingRef.current || (useCredit && !creditPays)) return
    setLeaving(true)
    if (creditPays) setPrepaidChoice(true)
    const result = await book.run({ sessionId, playerIds, useCredit: creditPays, ...(creditPays ? {} : { method }), requestId })
    if (!result) {
      setLeaving(false)
      if (creditPays) router.refresh()
      return
    }
    if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
    else router.push(result.manageUrl)
  }

  const toggle = (id: string, on: boolean) => setPlayerIds(on ? [...playerIds, id] : playerIds.filter((p) => p !== id))

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-white p-6">
      <h2 className="font-semibold">{full ? `This ${noun} is full` : 'Book your spot'}</h2>
      {full && <p className="text-sm text-muted-foreground">Join the waitlist. If a spot opens we’ll text and email you right away; nothing is charged until then.</p>}
      {signedIn ? (
        <>
          {family.length > 1 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Who’s playing?</legend>
              {family.map((p) => (
                <div key={p.id} className={p.blocked ? 'text-muted-foreground' : undefined}>
                  {perLesson ? (
                    <label className="flex items-start gap-3 text-sm">
                      <input type="radio" name="lesson-player" value={p.id} checked={playerIds.includes(p.id)} disabled={Boolean(p.blocked)}
                        onChange={() => setPlayerIds([p.id])} className="mt-1 h-4 w-4 accent-clay-500" />
                      {p.junior ? p.name : `${p.name} (me)`}
                    </label>
                  ) : <CheckboxField label={p.junior ? p.name : `${p.name} (me)`} checked={playerIds.includes(p.id)}
                    disabled={Boolean(p.blocked) || (full && !playerIds.includes(p.id) && playerIds.length > 0)} onChange={(e) => toggle(p.id, e.target.checked)} />}
                  {(p.blocked ?? p.note) && <p className="ml-7 text-xs text-muted-foreground">{p.blocked ?? p.note}</p>}
                </div>
              ))}
            </fieldset>
          )}
          {missingLevel.map((p) => (
            <p key={p.id} className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {LEVEL_GATE_COPY.addForPlayer.replace('{name}', p.name)}{' '}
              <Link className="underline" href={familyHref(here, p.id)}>Add it</Link>
            </p>
          ))}
          <PayOptionPicker name="pay-method" options={payOptions} value={useCredit ? null : method} onChange={(next) => { setPrepaidChoice(false); setMethod(next) }} hideFee={several} first={suggested}
            prepaid={prepaidAvailable ? { left: credits, selected: useCredit, onSelect: () => setPrepaidChoice(true) } : undefined} showSingle={useCredit} />
          {!useCredit && !prepaidAvailable && !several && payOptions.length === 1 && <p className="text-xs text-muted-foreground">{feeText(payOptions[0])}</p>}
          {several && quote && (
            <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm">
              {quote.lines.map((l) => <div key={l.label} className="flex justify-between"><span>{l.label}</span><span>{l.amountText}</span></div>)}
              {quote.feeText && <div className="flex justify-between text-muted-foreground"><span>{quote.feeText}</span></div>}
              <div className="flex justify-between font-medium"><span>{PAY_COPY.total}</span><span>{quote.totalText}</span></div>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{BOOKING_COPY.signInToBook}</p>
      )}
      {signedIn ? (
        <StickyActions>
          <Button className="w-full" disabled={busy || !playerIds.length || missingLevel.length > 0 || (useCredit && !creditPays) || (!creditPays && payOptions.length > 1 && !method)}>{busy ? 'Booking…' : label}</Button>
          <p className="text-center text-xs text-muted-foreground">{FAMILY_LINK_COPY.addingChild} <Link className="underline" href={familyHref(here, 'add')}>{FAMILY_LINK_COPY.addInFamily}</Link></p>
        </StickyActions>
      ) : (
        <Link href={`/login?next=${encodeURIComponent(`/s/${sessionId}`)}`}
          className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600">{BOOKING_COPY.signInButton}</Link>
      )}
    </form>
  )
}
