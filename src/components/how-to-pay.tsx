'use client'
import { useLayoutEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send, useAction } from '@/lib/client/actions'
import { FEE_COPY, INVITE_COPY, PAY_COPY, PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import { venmoExplainer, zelleCopyLabel, zelleExplainer } from '@/lib/pay-quote'
import { SENT_NOTHING_OWED, sentAmountChangedText } from '@/lib/sent-confirm'
import { billPlayersText } from '@/lib/order-status-label'
import type { DirectMethod, SentMethod } from '@/lib/pay-methods'
import { validPayScope } from '@/lib/pay-scope'
import type { HowToPay } from '@/api/types.gen'
import type { PaymentStopped } from '@/lib/payment-stopped'

export function StoppedBox({ stopped }: { stopped: { reason: string; lines: string[] } }) {
  if (!stopped.lines.length) return null
  return (
    <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
      <p className="font-semibold">{stopped.reason === 'unverifiable' ? 'Check before you pay' : 'What changed'}</p>
      {stopped.lines.map((line, i) => <p key={i} className={i === 0 ? 'mt-1' : undefined}>{line}</p>)}
    </div>
  )
}
import { getBooking, getRegistration, markBookingSent, markOrderSent, markRegistrationSent } from '@/api/sdk.gen'

type Target = ({ bookingId: string; registrationId?: never } | { registrationId: string; bookingId?: never }) & { orderId?: string | null }

export function CopyRow({ label, value, copyLabel }: { label: string; value: string; copyLabel?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="how-to-pay-copy-box rounded-lg bg-gray-50 px-3 py-2 text-sm">
      <div className="how-to-pay-copy">
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="break-words font-medium">{value}</div>
      </div>
      <Button size="sm" variant="ghost" onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        } catch { toast.error(value) }
      }}>{copied ? PAY_COPY.copied : (copyLabel ?? PAY_COPY.copy)}</Button>
      </div>
    </div>
  )
}

function QrImage({ svg, label, file }: { svg: string; label: string; file: string }) {
  return (
    <div className="space-y-2">
      <div role="img" aria-label={label} className="mx-auto w-full max-w-56 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      <a className="block text-center text-sm text-court-500 underline" download={`${file}.svg`} href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}>{PAY_COPY.saveQr}</a>
    </div>
  )
}

export function QrToggle({ svg, label, file }: { svg: string | null; label: string; file: string }) {
  const [open, setOpen] = useState(false)
  if (!svg) return null
  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" className="max-w-full whitespace-normal" onClick={() => setOpen(!open)}>{open ? PAY_COPY.hideQr : PAY_COPY.showQr}</Button>
      {open && <QrImage svg={svg} label={label} file={file} />}
    </div>
  )
}

const qrLabel = (coach: string, method: string) => PAY_COPY.qrLabel.replace('{coach}', coach).replace('{method}', method)

export function openVenmo(appUrl: string, webUrl: string) {
  const started = Date.now()
  const fallback = setTimeout(() => {
    if (document.visibilityState === 'visible' && Date.now() - started < 2500) window.location.assign(webUrl)
  }, 1200)
  document.addEventListener('visibilitychange', () => clearTimeout(fallback), { once: true })
  window.location.assign(appUrl)
}

export function canSendTo(h: HowToPay | null, method: 'venmo' | 'zelle'): boolean {
  return Boolean(method === 'venmo' ? h?.venmo?.handle : h?.zelle?.contact)
}

export function SendMoneyBlock({ howToPay: h, method, amountText, coachFirst }: {
  howToPay: HowToPay; method: 'venmo' | 'zelle'; amountText: string; coachFirst: string
}) {
  if (method === 'venmo' && h.venmo?.handle) {
    const venmo = h.venmo
    return (
      <div className="space-y-2">
        <p className="text-sm">{venmoExplainer({ amountText, coachFirst })}</p>
        <CopyRow label={PAY_COPY.venmoHandle} value={`@${venmo.handle}`} />
        <Button variant="outline" className="w-full" onClick={() => openVenmo(venmo.appUrl, venmo.webUrl)}>{PAY_COPY.openVenmo}</Button>
      </div>
    )
  }
  if (method === 'zelle' && h.zelle?.contact) {
    return (
      <div className="space-y-2">
        <p className="text-sm">{zelleExplainer({ amountText, contact: h.zelle.contact })}</p>
        <CopyRow label={PAY_COPY.zelleContact} value={h.zelle.contact} copyLabel={zelleCopyLabel(h.zelle.contact)} />
      </div>
    )
  }
  return null
}

export const CARD_PENDING_REASON = 'card_checkout_pending'
const CARD_PENDING_STATUS = 409
const CARD_PENDING_CODE = 'conflict'

export interface Dispatch {
  generation: number
  scope: string
}

export const refusalApplies = (dispatched: Dispatch, now: Dispatch): boolean => dispatched.generation === now.generation && dispatched.scope === now.scope

export function cardScope(h: HowToPay, target: Target, marker: string | null): string {
  return JSON.stringify([
    target.bookingId ?? null, target.registrationId ?? null, target.orderId ?? null, marker,
    h.method, h.payNow, h.canMarkSent, h.sentLabel, h.amountCents, Boolean(h.venmo), Boolean(h.zelle), h.cash,
    h.sent ? [h.sent.method, h.sent.amountCents, h.sent.at] : null, h.notReceivedAt ?? null,
  ])
}

export function HowToPayCard({ howToPay: h, target, token, qr, otherWays = null, sentShownAbove = false, payScope = null, playersText = null, stopped = null, cardFirst = false }: {
  howToPay: HowToPay; target: Target; token: string | null; qr: { venmo: string | null; zelle: string | null }; otherWays?: React.ReactNode; sentShownAbove?: boolean; payScope?: string | null; playersText?: string | null; stopped?: PaymentStopped | null; cardFirst?: boolean
}) {
  const router = useRouter()
  const marker = target.bookingId && validPayScope(payScope) ? payScope : null
  const venmo = h.venmo?.handle ? h.venmo : null
  const zelle = h.zelle
  const scope = cardScope(h, target, marker)
  const [notice, setNotice] = useState<string | null>(null)
  const current = useRef(scope)
  const generation = useRef(0)
  const busy = useRef(false)
  useLayoutEffect(() => {
    current.current = scope
    generation.current += 1
    setNotice(null)
  }, [scope])
  const cardPending = notice === scope
  const quiet = marker ? { reason: CARD_PENDING_REASON, status: CARD_PENDING_STATUS, code: CARD_PENDING_CODE } : undefined
  const markBooking = useAction(markBookingSent, { quiet })
  const markEvent = useAction(markRegistrationSent)
  const markOrder = useAction(markOrderSent, { quiet })
  const pending = markBooking.pending || markEvent.pending || markOrder.pending
  const refetchPay = async (): Promise<HowToPay | null | undefined> => {
    try {
      if (target.bookingId) return (await send(getBooking, { path: { bookingId: target.bookingId }, headers: { 'X-Link-Token': token } })).howToPay
      return (await send(getRegistration, { path: { registrationId: target.registrationId! }, headers: { 'X-Link-Token': token } })).howToPay
    } catch {
      return undefined
    }
  }
  const reportSent = async (snapshotCents: number, method: string | null) => {
    if (target.bookingId && busy.current) return
    const fresh = await refetchPay()
    if (fresh === undefined) {
      toast.error('Something went wrong.')
      return
    }
    if (!fresh || !fresh.canMarkSent) {
      if (fresh?.sent) router.refresh()
      else toast.error(SENT_NOTHING_OWED)
      return
    }
    if (fresh.amountCents !== snapshotCents) {
      toast.error(sentAmountChangedText(formatMoney(Math.abs(fresh.amountCents))))
      router.refresh()
      return
    }
    await markSent(method as SentMethod)
  }
  const markSent = async (method: SentMethod) => {
    if (target.bookingId) {
      if (busy.current) return
      busy.current = true
    }
    generation.current += 1
    const dispatched: Dispatch = { generation: generation.current, scope }
    setNotice(null)
    const onRefused = marker ? () => {
      if (refusalApplies(dispatched, { generation: generation.current, scope: current.current })) setNotice(dispatched.scope)
    } : undefined
    try {
      const done = target.orderId ? await markOrder.run({ path: { orderId: target.orderId }, body: { method } }, { onRefused }) : target.bookingId
        ? await markBooking.run({ path: { bookingId: target.bookingId }, body: { method }, headers: { 'X-Link-Token': token } }, { onRefused })
        : await markEvent.run({ path: { registrationId: target.registrationId! }, body: { method }, headers: { 'X-Link-Token': token } })
      if (done) router.refresh()
    } finally {
      if (target.bookingId) busy.current = false
    }
  }
  const available: DirectMethod[] = [...(venmo ? ['venmo' as const] : []), ...(zelle ? ['zelle' as const] : []), ...(h.cash ? ['cash' as const] : [])]
  const order = h.method ? [h.method, ...available.filter((m) => m !== h.method)] : available
  const sendable = available.filter((m): m is SentMethod => m !== 'cash')
  const [others, setOthers] = useState(false)
  const shown = h.method && !others && !cardFirst ? order.slice(0, 1) : order
  const sentShown = h.method && !others && !cardFirst ? sendable.filter((m) => m === h.method) : sendable
  const coach = h.payeeName.trim().split(/\s+/)[0] || h.payeeName
  const billPlayers = billPlayersText(playersText)
  const showSent = Boolean(h.sent) && !sentShownAbove
  if (h.sent && !showSent && !h.payNow && !(h.canMarkSent && sentShown.length > 0) && !((!h.method || others) && otherWays)) return null

  return (
    <section className="how-to-pay space-y-4 rounded-2xl border bg-white p-6">
      {stopped && stopped.lines.length > 0 && <StoppedBox stopped={stopped} />}
      <div>
        {h.payNow && <h2 className="text-lg font-semibold">{PAY_COPY.howToPay}</h2>}
        {h.payNow && <p className="text-sm text-muted-foreground">{PAY_COPY.payTo.replace('{coach}', h.payeeName)} {formatMoney(h.amountCents)}{billPlayers ? ` for ${billPlayers}` : ` · ${FEE_COPY.noFee}`}</p>}
      </div>
      {showSent && h.sent && (
        <p className="rounded-xl bg-green-50 p-3 text-sm text-green-900">
          {PAY_COPY.sentNote.replace('{coach}', coach).replace('{amount}', formatMoney(h.sent.amountCents)).replace('{method}', PAY_METHOD_LABELS[h.sent.method])}
          {' '}{PAY_COPY.sentWaiting.replace('{coach}', coach)}
        </p>
      )}
      {!h.sent && h.notReceivedAt && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{PAY_COPY.notReceived.replace('{coach}', h.payeeName)}</p>
      )}
      {cardFirst && otherWays}
      {h.payNow && shown.map((m) => {
        if (m === 'venmo' && venmo) {
          return (
            <div key="venmo" className="space-y-2 rounded-xl border p-4">
              <Button className="w-full" onClick={() => openVenmo(venmo.appUrl, venmo.webUrl)}>{PAY_COPY.payWithVenmo}</Button>
              <CopyRow label={PAY_COPY.venmoHandle} value={`@${venmo.handle}`} />
              <QrToggle svg={qr.venmo} label={qrLabel(h.payeeName, PAY_METHOD_LABELS.venmo)} file="venmo-qr" />
            </div>
          )
        }
        if (m === 'zelle' && zelle) {
          return (
            <div key="zelle" className="space-y-2 rounded-xl border p-4">
              <div className="font-medium">{PAY_COPY.payWithZelle}</div>
              <p className="text-sm text-muted-foreground">{PAY_COPY.zelleHelp}</p>
              {qr.zelle && <QrImage svg={qr.zelle} label={qrLabel(h.payeeName, PAY_METHOD_LABELS.zelle)} file="zelle-qr" />}
              {zelle.contact && <CopyRow label={PAY_COPY.zelleContact} value={zelle.contact} />}
              <CopyRow label={PAY_COPY.amount} value={h.amountText} />
              <CopyRow label={PAY_COPY.note} value={h.note} />
            </div>
          )
        }
        if (m === 'cash') return <p key="cash" className="rounded-xl border p-4 text-sm">{PAY_COPY.cashLine.replace('{coach}', h.payeeName)}</p>
        return null
      })}
      {h.canMarkSent && sentShown.length > 0 && (
        <div className={`how-to-pay-sent${sentShown.length > 1 ? ' how-to-pay-sent-2' : ''}`}>
          {sentShown.map((m) => (
            <Button key={m} variant="outline" className="min-w-0 whitespace-normal" disabled={pending} onClick={() => void reportSent(h.amountCents, m)}>
              {sentShown.length === 1 ? h.sentLabel : PAY_COPY.sentWith.replace('{method}', PAY_METHOD_LABELS[m])}
            </Button>
          ))}
        </div>
      )}
      {h.canMarkSent && sentShown.length > 0 && marker && (
        <p role="status" className={cardPending ? 'rounded-xl bg-amber-50 p-3 text-sm text-amber-900' : undefined}>{cardPending ? PAY_COPY.cardStillProcessing : null}</p>
      )}
      {!cardFirst && (!h.method || others) && otherWays}
      {h.payNow && h.method && !others && !cardFirst && (shown.length < order.length || otherWays || sentShown.length < sendable.length) && (
        <button type="button" className="inline-flex min-h-11 items-center text-sm text-court-500 underline" data-log="booking.payAnotherWay" onClick={() => setOthers(true)}>{INVITE_COPY.payAnotherWay}</button>
      )}
    </section>
  )
}
