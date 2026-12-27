"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { CopyRow, StoppedBox, openVenmo } from '@/components/how-to-pay'
import { sendRequest, useAction } from '@/lib/client/actions'
import { conflictDetails } from '@/lib/client/conflict'
import { PAY_COPY, formatMoney } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { campKidSentence, payCancelSentence, payConfirmLabel, payWayOptions, sentWaitingLine, venmoExplainer, zelleCopyLabel, zelleExplainer, type PayCancelInput, type PayWay } from '@/lib/pay-quote'
import { PayWaysPicker, type PayChoice } from '@/components/pay-ways-picker'
import type { ActionRequest, CardQuote, HowToPay } from '@/api/types.gen'
import { buyPackage, markBookingSent, markOrderSent, markRegistrationSent } from '@/api/sdk.gen'

export interface PayBill {
  title: string
  subtitle: string
  amountText: string
  playersText: string
  parts?: { label: string; amountText: string }[]
  feeOnly?: boolean
  kidHit?: boolean
}

export function PaySheet({ bill, payByCard, how, target, token, payRequest, cancel, qrNote, extraLines, reportLines, topNotice = null, stopped = null, hidePay = false, onDone, onClose, onPriceChanged }: {
  bill: PayBill
  payByCard: CardQuote | null
  how: HowToPay
  target: { bookingId?: string; registrationId?: string; orderId?: string | null; packageId?: string; packVersion?: string }
  token: string | null
  payRequest: ActionRequest | null
  cancel: Omit<PayCancelInput, 'method'> | null
  qrNote: string | null
  extraLines?: string[]
  reportLines?: string[]
  topNotice?: string | null
  stopped?: { reason: string; lines: string[] } | null
  hidePay?: boolean
  onDone: () => void
  onClose: () => void
  onPriceChanged?: (message: string) => void
}) {
  const options = payWayOptions({ payByCard, how })
  const [method, setMethod] = useState<PayWay>(options[0]?.method ?? 'card')
  const picked = options.find((o) => o.method === method) ?? options[0]
  const coach = how.payeeName.trim().split(/\s+/)[0] || how.payeeName
  const markBooking = useAction(markBookingSent)
  const markEvent = useAction(markRegistrationSent)
  const markOrder = useAction(markOrderSent)
  const markPack = useAction(buyPackage, { quiet: { reason: 'amount_changed' } })
  const [paying, setPaying] = useState(false)
  const busy = markBooking.pending || markEvent.pending || markOrder.pending || markPack.pending || paying
  const sentence = cancel && picked ? (cancel.kidCancels ? campKidSentence(cancel.kidCancels, cancel.coachFirst, picked.method, cancel.noun) : payCancelSentence({ ...cancel, method: picked.method })) : null

  async function payByCardNow() {
    if (!payRequest || paying) return
    setPaying(true)
    try {
      const result = await sendRequest(payRequest) as { checkoutUrl?: string | null; message?: string } | null
      if (result?.checkoutUrl) window.location.assign(result.checkoutUrl)
      else if (result?.message) toast.success(result.message)
      else onDone()
    } catch (error) {
      const details = conflictDetails(error)
      if (details?.reason === 'amount_changed' && onPriceChanged && error instanceof Error) {
        onPriceChanged(error.message)
        return
      }
      const ids = details?.registrationIds ?? (typeof details?.registrationId === 'string' ? [details.registrationId] : null)
      if ((details?.reason === 'event_full' || details?.reason === 'not_payable') && Array.isArray(ids) && ids.length > 0 && typeof ids[0] === 'string') {
        window.location.assign(`/r/${ids[0]}`)
        return
      }
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPaying(false)
    }
  }

  async function markSent() {
    if (!picked || picked.method === 'cash' || picked.method === 'card') return
    const sentMethod = picked.method as SentMethod
    if (target.packageId) {
      const bought = await markPack.run({ path: { packageId: target.packageId }, body: { method: sentMethod, seenCents: how.amountCents, version: target.packVersion } }, { onRefused: onPriceChanged })
      if (bought) {
        toast.success(sentWaitingLine({ amountText: formatMoney(how.amountCents), coachFirst: coach }))
        onDone()
      }
      return
    }
    const done = target.orderId
      ? await markOrder.run({ path: { orderId: target.orderId }, body: { method: sentMethod } })
      : target.bookingId
        ? await markBooking.run({ path: { bookingId: target.bookingId }, body: { method: sentMethod }, headers: { 'X-Link-Token': token } })
        : target.registrationId
          ? await markEvent.run({ path: { registrationId: target.registrationId }, body: { method: sentMethod }, headers: { 'X-Link-Token': token } })
          : undefined
    if (done) {
      toast.success(sentWaitingLine({ amountText: formatMoney(how.amountCents), coachFirst: coach }))
      onDone()
    }
  }

  function confirm() {
    if (!picked || busy) return
    if (picked.method === 'card') void payByCardNow()
    else if (picked.method === 'cash') {
      if (target.packageId) void buyCashPack()
      else onClose()
    } else void markSent()
  }

  async function buyCashPack() {
    if (!target.packageId || markPack.pending) return
    const bought = await markPack.run({ path: { packageId: target.packageId }, body: { method: 'cash', seenCents: how.amountCents, version: target.packVersion } }, { onRefused: onPriceChanged })
    if (bought) {
      if (bought.message) toast.success(bought.message)
      onDone()
    }
  }

  if (!picked) return null
  const venmo = how.venmo?.handle ? how.venmo : null
  return (
    <Sheet title={bill.title} open onClose={onClose}>
      {stopped && stopped.lines.length > 0 && <div className="mb-3"><StoppedBox stopped={stopped} /></div>}
      {topNotice && <p role="status" className="mb-3 rounded-xl bg-emerald-pearl-pearl-white p-3 text-sm font-semibold text-emerald-pearl-readable">{topNotice}</p>}
      <p className="text-sm text-muted-foreground">{bill.subtitle}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{bill.amountText}</p>
      {(bill.parts ?? []).length > 0 && (
        <dl className="mt-2 space-y-1 text-sm">
          {(bill.parts ?? []).map((part) => <div key={part.label} className="flex justify-between gap-3"><dt className="text-muted-foreground">{part.label}</dt><dd className="tabular-nums">{part.amountText}</dd></div>)}
        </dl>
      )}
      {bill.feeOnly && <p className="mt-2 text-sm text-muted-foreground">{picked.method === 'card' ? 'Your card is charged now. These days were cancelled. Only the late fees remain.' : 'These days were cancelled. Only the late fees remain.'}</p>}
      {bill.kidHit && bill.playersText && (
        <p className="mt-2 text-sm text-muted-foreground">{/ and |,/.test(bill.playersText) ? `${bill.playersText} have no login. Only you can change or cancel this booking.` : `${bill.playersText} has no login. Only you can change or cancel this booking.`}</p>
      )}
      <PayWaysPicker
        options={options}
        prepaid={null}
        playersText={bill.playersText}
        sentence={sentence}
        value={picked.method}
        onChange={(choice: PayChoice) => { if (choice !== 'prepaid') setMethod(choice) }}
      />
      {qrNote && <p className="mt-2 text-sm text-muted-foreground">{qrNote}</p>}
      {(extraLines ?? []).map((line) => <p key={line} className="mt-2 text-sm text-muted-foreground">{line}</p>)}
      {picked.method !== 'card' && (reportLines ?? []).map((line) => <p key={line} className="mt-2 text-sm text-muted-foreground">{line}</p>)}
      {picked.method === 'venmo' && venmo && (
        <div className="mt-3 space-y-2">
          <p className="text-sm">{venmoExplainer({ amountText: formatMoney(how.amountCents), coachFirst: coach })}</p>
          <CopyRow label={PAY_COPY.venmoHandle} value={`@${venmo.handle}`} />
          <Button variant="outline" className="w-full" onClick={() => openVenmo(venmo.appUrl, venmo.webUrl)}>{PAY_COPY.openVenmo}</Button>
        </div>
      )}
      {picked.method === 'zelle' && how.zelle && (
        <div className="mt-3 space-y-2">
          <p className="text-sm">{zelleExplainer({ amountText: formatMoney(how.amountCents), contact: how.zelle.contact ?? '' })}</p>
          {how.zelle.contact && <CopyRow label={PAY_COPY.zelleContact} value={how.zelle.contact} copyLabel={zelleCopyLabel(how.zelle.contact)} />}
        </div>
      )}
      {!hidePay && (
      <div className="mt-4 max-md:pb-[calc(var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))-1.25rem)]">
        <EpButton surface="sheet" variant="primary" className="min-h-12 w-full" disabled={busy} onClick={confirm}>
          {busy ? 'Paying…' : payConfirmLabel(picked.method, picked.totalCents)}
        </EpButton>
      </div>
      )}
    </Sheet>
  )
}
