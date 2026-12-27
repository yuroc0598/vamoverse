"use client"

import * as Dialog from '@radix-ui/react-dialog'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Avatar, initialsOf } from '@/components/avatar'
import { photoSrc } from '@/lib/photo-src'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { PaySheet } from '@/components/pay-sheet'
import { SentReportSheet } from '@/components/sent-report-sheet'
import { EP } from '@/components/emerald/styles'
import { ApiError } from '@/lib/api'
import { conflictDetails } from '@/lib/client/conflict'
import { send, sendRequest } from '@/lib/client/actions'
import { listLedger } from '@/api/sdk.gen'
import { withFrom } from '@/lib/back'
import { cn } from '@/lib/utils'
import { personLabel, rowDetailsPath } from '@/lib/payment-details'
import type { MoneyNameFields } from '@/lib/payment-details'
import { CARD_FAILED_LINE, compactLedgerLabel, ledgerActionIsPrimary, ledgerActionLabel, ledgerActionRequest, moneyMethodLabel, pendingAmountSpeech, refundGotItDirect, reportPresetOf, type MoneyRowData } from './money-ledger-row-data'
import { SENT_NOTHING_OWED, SENT_REPORT_COPY, sentAmountChangedText, sentReportTitle, unsignedAmount } from '@/lib/sent-confirm'
import { GOT_IT_COPY, gotItFallbackTitle } from '@/lib/got-it-confirm'
import { billParts, payDayLine, type BillPart } from '@/lib/pay-parts'
import { billBeyondRow, paidNow } from '@/lib/pay-for'
import { campBillStart, campPayCancel, campStartFor, earliestScheduledStart, sheetMoney } from '@/lib/pay-quote'
import { REMIND_COPY, remindDoneText } from '@/lib/remind-confirm'
import { formatMoney } from '@/lib/format'
import { REFUND_COPY, lessonDateOf, recordRefundBody, recordRefundTitle } from '@/lib/refund-confirm'
import { firstName } from '@/lib/move-format'
import { getBooking, getRegistration, listPlayers } from '@/api/sdk.gen'
import { isJuniorPlayer } from '@/lib/kid-hit'
import type { ActionRequest, CardQuote, HowToPay } from '@/api/types.gen'

type Action = MoneyRowData['actions'][number]
const primary = 'grid min-h-[52px] w-full grid-cols-[28px_minmax(0,1fr)_minmax(min(30%,76px),auto)] items-center gap-2.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green'

const MINUS = '\u2212'

function MoneyAvatar({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  if (!photoSrc(photoUrl)) return <Avatar name={name} photoUrl={photoUrl} size={28} />
  return (
    <span className="relative flex h-7 w-7 shrink-0">
      <span aria-hidden className="absolute inset-0 flex items-center justify-center rounded-full bg-emerald-pearl-pearl-white text-xs font-semibold text-emerald-pearl-readable">{initialsOf(name)}</span>
      <Avatar name={name} photoUrl={photoUrl} size={28} className="relative" />
    </span>
  )
}

function AmountText({ text }: { text: string }) {
  return <>{text.startsWith('-') && !text.startsWith(MINUS) ? MINUS + text.slice(1) : text}</>
}

export function MoneyLedgerRowView({ row, isPending, reload, origin, focused = false, timeZone, purchaseLeft = null, actionsOnly = false, trailing = null }: { row: MoneyRowData; isPending: boolean; reload: () => Promise<void>; origin?: string; focused?: boolean; timeZone?: string; purchaseLeft?: number | null; actionsOnly?: boolean; trailing?: React.ReactNode }) {
  const inFlight = useRef(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const self = useRef<HTMLLIElement | null>(null)
  useEffect(() => { if (focused) self.current?.scrollIntoView({ block: 'center' }) }, [focused])
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<Action | null>(null)
  const [reporting, setReporting] = useState<{ action: Action; amountCents: number; amountText: string } | null>(null)
  const [recording, setRecording] = useState<Action | null>(null)
  const [confirming, setConfirming] = useState<Action | null>(null)
  const [reminding, setReminding] = useState<Action | null>(null)
  const [paying, setPaying] = useState<{
    bill: { title: string; subtitle: string; amountText: string; playersText: string; parts?: { label: string; amountText: string }[]; feeOnly?: boolean; kidHit?: boolean }
    payByCard: CardQuote | null
    how: HowToPay
    target: { bookingId?: string; registrationId?: string; orderId?: string | null }
    payRequest: ActionRequest
    cancel: { rule: string | null; coachFirst: string; priceCents: number; lateCents: number; backCents: number; paidCents: number; cardFeeCents: number; feePercent: number | null; campStartText: string | null; prepaidUsed: boolean }
  } | null>(null)
  const [fault, setFault] = useState<string | null>(null)
  const regTitle = row.kind === 'registration' && row.title ? row.title : null
  const billTitle = row.title ? row.title : null
  const refundDue = row.actions.some((action) => action.key === 'iRefunded')
  const refundPaidBack = !refundDue && row.state === 'refunded' && row.amountCents < 0
  const campRefundLines = refundDue && row.sessionKind === 'camp' && row.forText ? [row.forText, 'Refund to send'] : null
  const details = campRefundLines
    ?? (refundDue
      ? [row.whenText, row.method && moneyMethodLabel(row.method), `Refund for the ${lessonDateOf(row.whenText)} payment`].filter(Boolean) as string[]
      : [row.dateText, row.method && moneyMethodLabel(row.method), row.forText, compactLedgerLabel(row.label)].filter(Boolean) as string[])
  const cardFailed = row.side === 'pay' && (row as unknown as { cardFailed?: boolean | null }).cardFailed === true
  const purchaseNote = purchaseLeft !== null && row.kind === 'purchase' ? `${purchaseLeft} prepaid lesson${purchaseLeft === 1 ? '' : 's'} left` : null
  const offered = row.actions.filter((action) => ledgerActionLabel(action) && action.methods?.length !== 0)
  const copy = (
    <>
      <MoneyAvatar name={row.person} photoUrl={row.photoUrl} />
      <span className="min-w-0 py-1">
        <span className={cn('block text-sm font-semibold', regTitle || billTitle ? 'break-words' : 'truncate', EP.text.title)}>{[personLabel(row.person, row.personFull ?? row.person, row as MoneyNameFields), billTitle ?? regTitle ?? row.what].filter(Boolean).join(' · ')}</span>
        {cardFailed && <span className="block break-words text-xs font-semibold text-red-700">{CARD_FAILED_LINE}</span>}
        {details.map((line, index) => <span key={index} className={cn('block break-words text-xs', EP.text.secondary)}>{line}</span>)}
        {purchaseNote && <span className={cn('block truncate text-xs', EP.text.secondary)}>{purchaseNote}</span>}
        {isPending && row.remindedText && <span className={cn('block break-words text-xs font-semibold', EP.text.secondary)}>{row.remindedText}</span>}
      </span>
      <span className="justify-self-end text-right text-sm tabular-nums">
        {isPending && <span className="sr-only">{pendingAmountSpeech(row.amountText)}</span>}
        <span aria-hidden={isPending || undefined} className={cn('inline-block px-1.5 py-0.5 font-semibold leading-tight', isPending ? EP.pendingBlock : 'rounded-lg border border-transparent', EP.text.link)}>{refundDue || refundPaidBack ? (<><span aria-hidden="true">💸 </span>{row.amountText}</>) : <AmountText text={row.amountText} />}</span>
      </span>
    </>
  )

  async function run(action: Action, method?: string, notice?: string) {
    const request = ledgerActionRequest(action, method)
    if (inFlight.current) return
    if (!request) {
      toast.error('Something went wrong.')
      return
    }
    inFlight.current = true
    setBusy(true)
    try {
      const result = await sendRequest(request) as { message?: string; checkoutUrl?: string | null } | null
      setAsking(null)
      if (notice) toast.success(notice)
      else if (result?.message) toast.success(result.message)
      if (result?.checkoutUrl && (action.key === 'pay' || action.key === 'tryAgain' || action.key === 'checkout')) {
        window.location.assign(result.checkoutUrl)
        return
      }
      await reload()
    } catch (error) {
      const fullDetails = conflictDetails(error)
      const fullIds = fullDetails?.registrationIds ?? (typeof fullDetails?.registrationId === 'string' ? [fullDetails.registrationId] : null)
      if ((fullDetails?.reason === 'event_full' || fullDetails?.reason === 'not_payable') && Array.isArray(fullIds) && fullIds.length > 0 && typeof fullIds[0] === 'string') {
        window.location.assign(`/r/${fullIds[0]}`)
        return
      }
      if (reporting && error instanceof ApiError && error.reason === 'nothing_owed') {
        setFault(SENT_NOTHING_OWED)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  async function openPay(action: Action) {
    const request = ledgerActionRequest(action)
    if (!request || inFlight.current) return
    const cardFirst = action.key === 'tryAgain'
    let kind = row.kind
    let ref = row.ref
    if (kind !== 'booking' && kind !== 'registration') {
      const match = /^\/(r|b)\/([^/?]+)/.exec(row.destination?.path ?? '')
      if (!match) {
        void run(action)
        return
      }
      kind = match[1] === 'r' ? 'registration' : 'booking'
      ref = match[2]
    }
    inFlight.current = true
    setBusy(true)
    let fallback = false
    try {
      if (kind === 'booking') {
        const [detail, players] = await Promise.all([send(getBooking, { path: { bookingId: ref } }), send(listPlayers, {}).catch(() => null)])
        const how = detail.howToPay
        if (!how) {
          fallback = true
          inFlight.current = false
          setBusy(false)
          void run(action)
          return
        }
        const money = sheetMoney(detail.cancelQuote, detail.payFor)
        setPaying({
          bill: {
            title: billBeyondRow(row, detail.payFor) ? `${detail.session?.title ?? ''} · ${detail.payFor.playersText}` : row.title,
            subtitle: `${row.person} · ${row.whenText}`,
            amountText: billBeyondRow(row, detail.payFor) ? formatMoney(how.amountCents) : unsignedAmount(row.amountText),
            playersText: detail.payFor.playersText,
            kidHit: isJuniorPlayer((players as { items?: { id: string; guardianUserId: string | null }[] } | null)?.items, detail.booking.playerId),
          },
          payByCard: detail.payByCard,
          how: cardFirst ? { ...how, method: null } : how,
          target: { bookingId: ref, orderId: detail.order?.id ?? (row.kind === 'order' ? row.ref : null) },
          payRequest: request,
          cancel: {
            rule: detail.cancelTerms?.rule ?? null,
            coachFirst: firstName(how.payeeName),
            priceCents: detail.payByCard?.amountCents ?? detail.balanceDueCents ?? how.amountCents,
            lateCents: money?.lateFeeCents ?? 0,
            backCents: money?.back.totalCents ?? 0,
            paidCents: money?.paidCents ?? 0,
            cardFeeCents: detail.payByCard?.processingFeeCents ?? 0,
            feePercent: money?.feePercent ?? null,
            campStartText: null,
            prepaidUsed: money?.prepaidUsed ?? false,
          },
        })
      } else {
        const [detail, players] = await Promise.all([send(getRegistration, { path: { registrationId: ref } }), send(listPlayers, {}).catch(() => null)])
        const how = detail.howToPay
        if (!how) {
          fallback = true
          inFlight.current = false
          setBusy(false)
          void run(action)
          return
        }
        const paying = paidNow(detail.cancelQuote?.players, detail.payFor)
        const firstDay = campBillStart(paying) ?? earliestScheduledStart(detail.days)
        const { parts, feeOnly } = billParts((detail as { parts?: BillPart[] }).parts, detail.days, detail.event.timezone)
        const dayLine = payDayLine((detail as { parts?: BillPart[] }).parts, (detail as { perDayCents?: number | null }).perDayCents, firstName(row.person))
        setPaying({
          bill: {
            title: billBeyondRow(row, detail.payFor) ? `${detail.event.title} · ${detail.payFor.playersText}` : row.title,
            subtitle: dayLine ?? `${row.person} · ${detail.groupLine}`,
            amountText: billBeyondRow(row, detail.payFor) ? formatMoney(how.amountCents) : unsignedAmount(row.amountText),
            playersText: detail.payFor.playersText,
            parts, feeOnly,
            kidHit: isJuniorPlayer((players as { items?: { id: string; guardianUserId: string | null }[] } | null)?.items, detail.registration.playerId),
          },
          payByCard: detail.payByCard,
          how: cardFirst ? { ...how, method: null } : how,
          target: { registrationId: ref, orderId: detail.order?.id ?? (row.kind === 'order' ? row.ref : null) },
          payRequest: request,
          cancel: campPayCancel({
            together: sheetMoney(detail.cancelQuote, detail.payFor),
            timeZone: detail.event.timezone,
            firstDayStartsAt: firstDay,
            eventKind: detail.event.kind,
            coachFirst: firstName(how.payeeName),
            priceCents: detail.payByCard?.amountCents ?? detail.balanceDueCents ?? how.amountCents,
            cardFeeCents: detail.payByCard?.processingFeeCents ?? 0,
            kids: {
              players: paying.map((p) => ({ name: p.name, freeUntil: p.money.freeUntil, feePercent: p.money.feePercent, startsAt: campStartFor(p) })),
              parts: detail.parts ?? [],
              refundFullDaysBefore: detail.event.refund?.fullRefundDaysBefore ?? null,
            },
          }),
        })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      if (!fallback) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }

  async function report(action: Action, snapshotCents: number, method: string | null) {
    if (timeZone) {
      try {
        const fresh = await send(listLedger, { query: { timezone: timeZone } })
        const now = fresh.pending.find((r) => r.id === row.id) ?? null
        if (!now) {
          setFault(SENT_NOTHING_OWED)
          return
        }
        if (now.amountCents !== snapshotCents) {
          setReporting({ action, amountCents: now.amountCents, amountText: now.amountText })
          setFault(sentAmountChangedText(formatMoney(Math.abs(now.amountCents))))
          return
        }
      } catch {
        toast.error('Something went wrong.')
        return
      }
    }
    setFault(null)
    await run(action, method ?? undefined)
    setReporting(null)
  }

  const reportPreset = reporting ? reportPresetOf(row.method, reporting.action.methods) : null

  function submitChoice(event: React.MouseEvent<HTMLButtonElement>) {
    if (asking) void run(asking, event.currentTarget.dataset.method)
  }

  const detailsPath = row.kind === 'booking' || row.kind === 'registration' || row.kind === 'order' ? rowDetailsPath(row) : null
  const linkPath = detailsPath ?? row.destination?.path ?? null
  return (
    <li ref={self} data-ledger-ref={row.ref} aria-current={focused || undefined} className={actionsOnly ? 'relative list-none' : cn(EP.row, 'relative py-1', focused && 'bg-emerald-pearl-pearl-white')}>
      {!actionsOnly && (linkPath ? <Link href={origin ? withFrom(linkPath, origin) : linkPath} className={primary}>{copy}</Link> : <div className={primary}>{copy}</div>)}
      {(offered.length > 0 || trailing) && (
        <div className={actionsOnly ? 'flex flex-wrap items-center gap-[10px] py-1' : cn('flex flex-wrap gap-x-2', 'pl-[38px]')}>
          {offered.map((action) => (
            <EpButton key={action.key} surface="sheet" variant={ledgerActionIsPrimary(action) ? 'primary' : 'secondary'} className={actionsOnly ? (ledgerActionIsPrimary(action) ? "relative h-9 min-h-0 rounded-full border-transparent bg-clay px-4 text-[15px] font-semibold text-white after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" : "relative h-9 min-h-0 rounded-full border-transparent bg-clay-50 px-4 text-[15px] font-semibold text-clay-700 after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']") : 'min-w-[44px] text-sm'} disabled={busy} onClick={(event) => {
              if (action.key === 'iPaid') {
                setFault(null)
                setReporting({ action, amountCents: row.amountCents, amountText: row.amountText })
              } else if (action.key === 'pay' || action.key === 'tryAgain' || action.key === 'checkout') {
                void openPay(action)
              } else if (action.key === 'iRefunded' && row.method) {
                setRecording(action)
              } else if (action.key === 'gotIt' && (!action.methods || action.defaultMethod)) {
                if (refundGotItDirect(action) || row.side === 'pay') void run(action, action.defaultMethod ?? undefined)
                else setConfirming(action)
              } else if (action.key === 'remind' && action.confirm && !action.methods) {
                setReminding(action)
              } else if (action.confirm || action.methods) {
                opener.current = event.currentTarget
                setAsking(action)
              } else void run(action)
            }}>{ledgerActionLabel(action)}</EpButton>
          ))}
          {trailing}
        </div>
      )}
      {paying && (
        <PaySheet
          bill={paying.bill}
          payByCard={paying.payByCard}
          how={paying.how}
          target={paying.target}
          token={null}
          payRequest={paying.payRequest}
          cancel={paying.cancel}
          qrNote={null}
          onDone={() => { setPaying(null); void reload() }}
          onClose={() => setPaying(null)}
        />
      )}
      {recording && row.method && (
        <SentReportSheet
          title={recordRefundTitle({ amountText: formatMoney(Math.abs(row.amountCents)), firstName: row.person.trim().split(/\s+/)[0] ?? row.person })}
          body={recordRefundBody({ whenText: row.whenText, kind: row.kind, methodLabel: moneyMethodLabel(row.method), name: `${row.what} ${row.title}`, sessionKind: row.sessionKind })}
          methods={null}
          pending={busy}
          fault={null}
          confirmLabel={REFUND_COPY.record}
          pendingLabel="Recording…"
          onReport={() => { const action = recording; setRecording(null); void run(action) }}
          onBack={() => { if (!busy) setRecording(null) }}
        />
      )}
      {reporting && (
        <SentReportSheet
          title={sentReportTitle({ amountText: formatMoney(Math.abs(reporting.amountCents)), coachName: row.person, itemTitle: row.title, methodLabel: reportPreset ? moneyMethodLabel(reportPreset) : null, method: reportPreset })}
          body={SENT_REPORT_COPY.body}
          methods={reportPreset ? [{ value: reportPreset, label: moneyMethodLabel(reportPreset) }] : (reporting.action.methods ?? []).map((m) => ({ value: m, label: moneyMethodLabel(m) }))}
          pending={busy}
          fault={fault}
          onReport={(method) => void report(reporting.action, reporting.amountCents, method)}
          onBack={() => { if (!busy) { setReporting(null); setFault(null) } }}
        />
      )}
      {confirming && (
        <SentReportSheet
          title={confirming.confirm || gotItFallbackTitle({ amountText: formatMoney(Math.abs(row.amountCents)), person: row.person, methodLabel: row.method ? moneyMethodLabel(row.method) : null, title: row.title })}
          body={GOT_IT_COPY.body}
          methods={null}
          pending={busy}
          fault={null}
          confirmLabel={GOT_IT_COPY.markReceived}
          pendingLabel={GOT_IT_COPY.marking}
          onReport={() => { const action = confirming; setConfirming(null); void run(action, action.defaultMethod ?? undefined, GOT_IT_COPY.received) }}
          onBack={() => { if (!busy) setConfirming(null) }}
        />
      )}
      {reminding && reminding.confirm && (
        <SentReportSheet
          title={reminding.confirm}
          body={REMIND_COPY.body}
          methods={null}
          pending={busy}
          fault={null}
          confirmLabel={REMIND_COPY.send}
          pendingLabel={REMIND_COPY.sending}
          onReport={() => { const action = reminding; setReminding(null); void run(action, undefined, remindDoneText(row.person)) }}
          onBack={() => { if (!busy) setReminding(null) }}
        />
      )}
      {asking && (
        <Dialog.Root open onOpenChange={(open) => { if (!open && !inFlight.current) setAsking(null) }}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 space-y-3 overflow-y-auto rounded-xl bg-white p-4 shadow-lg" onCloseAutoFocus={(event) => {
              event.preventDefault()
              opener.current?.focus()
            }}>
              <Dialog.Title className="font-semibold">{ledgerActionLabel(asking)}</Dialog.Title>
              <Dialog.Description className={asking.confirm ? 'text-sm' : 'sr-only'}>{asking.confirm || 'Choose a payment method.'}</Dialog.Description>
              <div className="flex flex-wrap gap-2">
                {asking.methods ? [...new Set(asking.methods)].map((method) => (
                  <Button key={method} type="button" className="min-h-11" variant={method === asking.defaultMethod ? 'default' : 'outline'} disabled={busy} data-method={method} onClick={submitChoice}>{moneyMethodLabel(method)}</Button>
                )) : <Button type="button" className="min-h-11" disabled={busy} onClick={submitChoice}>{ledgerActionLabel(asking)}</Button>}
                <Dialog.Close asChild><Button type="button" className="min-h-11" variant="outline" disabled={busy}>Cancel</Button></Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </li>
  )
}
