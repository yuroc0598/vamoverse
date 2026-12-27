"use client"
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { PaySheet } from '@/components/pay-sheet'
import { CampDeclineDialog, openCampDecline } from '@/components/camp-decline-dialog'
import { SentReportSheet } from '@/components/sent-report-sheet'
import { SENT_REPORT_COPY, sentReportTitle } from '@/lib/sent-confirm'
import { moneyMethodLabel } from '@/app/(app)/money/money-ledger-row-data'
import { SENT_METHODS } from '@/lib/pay-methods'
import { InviteAcceptSheet, inviteOpensSheet, toSheetInvite } from '@/components/invite-sheet'
import { send, sendRequest } from '@/lib/client/actions'
import { askForLevel } from '@/lib/client/level-missing'
import { acceptInvite, getBooking, getRegistration } from '@/api/sdk.gen'
import { inviteOf, type InviteCard as LibInviteCard } from '@/lib/invite-card'
import { reasonOf } from '@/lib/auth-flow'
import { firstName } from '@/lib/move-format'
import { paidNow } from '@/lib/pay-for'
import { campBillStart, campPayCancel, campStartFor, earliestScheduledStart, sheetMoney } from '@/lib/pay-quote'
import { formatMoney } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { moveConflictCard, type MoveCard } from '@/lib/move-card'
import { CONFIRM_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Action, ActionRequest, CardQuote, HowToPay, TodoItem } from '@/api/types.gen'

const DESTRUCTIVE = new Set(['decline', 'cant', 'cant_make_it', 'cantMakeIt'])

export interface ActionDeps {
  push: (path: string) => void
  open: (url: string) => void
  invoke: (request: ActionRequest) => Promise<unknown>
  success: (text: string) => void
  failure: (text: string) => void
  conflict?: (reason: string, card: MoveCard) => void
}

export type SentAction = Action & { methods?: string[] | null; defaultMethod?: string | null }

export function sentPresetOf(action: Action): string | null {
  const input = (action.input ?? {}) as { method?: unknown }
  const fallback = typeof input.method === 'string' && input.method !== '' ? input.method : null
  const preset = (action as SentAction).defaultMethod ?? fallback
  return typeof preset === 'string' && preset !== '' ? preset : null
}

export function sentMethodsOf(action: Action): { value: string; label: string }[] {
  const preset = sentPresetOf(action)
  if (preset) return [{ value: preset, label: moneyMethodLabel(preset) }]
  const server = (action as SentAction).methods
  const ways = server && server.length > 0 ? server : [...SENT_METHODS]
  return ways.map((value) => ({ value, label: moneyMethodLabel(value) }))
}

export async function performTodoAction(action: Action, deps: ActionDeps): Promise<'navigated' | 'done' | 'failed' | 'skipped' | 'conflict'> {  if (action.path) {
    deps.push(action.path)
    return 'navigated'
  }
  if (!action.request) return 'skipped'
  try {
    const result = await deps.invoke(action.request) as { message?: unknown; checkoutUrl?: unknown } | null
    if (result && typeof result.checkoutUrl === 'string' && result.checkoutUrl !== '') {
      deps.open(result.checkoutUrl)
      return 'navigated'
    }
    deps.success(result && typeof result.message === 'string' ? result.message : CONFIRM_COPY.done)
    return 'done'
  } catch (failure) {
    if (askForLevel(failure)) return 'navigated'
    const conflict = deps.conflict ? moveConflictCard(failure) : null
    if (conflict) {
      deps.conflict!(conflict.reason, conflict.card)
      return 'conflict'
    }
    deps.failure(failure instanceof Error ? failure.message : 'Something went wrong.')
    return 'failed'
  }
}

export function TodoActions({ item, onDone, onConflict, compact = false, timeZone = 'UTC' }: { item: TodoItem; onDone?: () => void; onConflict?: (reason: string, card: MoveCard) => void; compact?: boolean; timeZone?: string }) {
  const router = useRouter()
  const inFlight = useRef(false)
  const [asking, setAsking] = useState<Action | null>(null)
  const [campDecline, setCampDecline] = useState<{ preview: import('@/api/types.gen').DeclineInvitePreview; detail: import('@/api/types.gen').RegistrationDetail } | null>(null)
  const [reporting, setReporting] = useState<Action | null>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [reportFault, setReportFault] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [inviting, setInviting] = useState<LibInviteCard | null>(null)
  const [paying, setPaying] = useState<{
    bill: { title: string; subtitle: string; amountText: string; playersText: string }
    payByCard: CardQuote | null; how: HowToPay
    target: { bookingId?: string; registrationId?: string; orderId?: string | null }
    payRequest: ActionRequest
    cancel: { rule: string | null; coachFirst: string; priceCents: number; lateCents: number; backCents: number; paidCents: number; cardFeeCents: number; feePercent: number | null; campStartText: string | null; prepaidUsed: boolean }
  } | null>(null)

  async function openSheet(path: string) {
    const match = /^\/(r|b)\/([^/?]+)/.exec(path)
    if (!match) return false
    const ref = match[2]
    try {
      if (match[1] === 'b') {
        const detail = await send(getBooking, { path: { bookingId: ref } })
        const how = detail.howToPay
        if (!how) return false
        const orderId = detail.order?.id ?? null
        const money = sheetMoney(detail.cancelQuote, detail.payFor)
        const players = detail.payFor.playersText
        setPaying({
          bill: {
            title: `${detail.session?.title ?? ''} · ${players}`,
            subtitle: detail.session ? `${firstName(how.payeeName)} · ${formatSessionRange(detail.session.startsAt, detail.session.endsAt, detail.session.timezone)}` : firstName(how.payeeName),
            amountText: formatMoney(detail.balanceDueCents ?? detail.payByCard?.amountCents ?? how.amountCents),
            playersText: players,
          },
          payByCard: detail.payByCard, how,
          target: { bookingId: ref, orderId },
          payRequest: (orderId
            ? { method: 'POST', path: `/v1/orders/${orderId}/pay-by-card`, body: {} }
            : { method: 'POST', path: `/v1/bookings/${ref}/pay-balance`, body: {} }) as ActionRequest,
          cancel: {
            rule: detail.cancelTerms?.rule ?? null, coachFirst: firstName(how.payeeName),
            priceCents: detail.payByCard?.amountCents ?? detail.balanceDueCents ?? how.amountCents,
            lateCents: money?.lateFeeCents ?? 0, backCents: money?.back.totalCents ?? 0, paidCents: money?.paidCents ?? 0,
            cardFeeCents: detail.payByCard?.processingFeeCents ?? 0, feePercent: money?.feePercent ?? null,
            campStartText: null, prepaidUsed: money?.prepaidUsed ?? false,
          },
        })
      } else {
        const detail = await send(getRegistration, { path: { registrationId: ref } })
        const how = detail.howToPay
        if (!how) return false
        const orderId = detail.order?.id ?? null
        const paying = paidNow(detail.cancelQuote?.players, detail.payFor)
        const firstDay = campBillStart(paying) ?? earliestScheduledStart(detail.days)
        const totalCents = detail.payByCard?.amountCents ?? detail.balanceDueCents ?? how.amountCents
        setPaying({
          bill: {
            title: `${detail.event.title} · ${detail.payFor.playersText}`,
            subtitle: `${firstName(how.payeeName)} · ${detail.groupLine}`,
            amountText: formatMoney(totalCents),
            playersText: detail.payFor.playersText,
          },
          payByCard: detail.payByCard, how,
          target: { registrationId: ref, orderId },
          payRequest: (orderId
            ? { method: 'POST', path: `/v1/orders/${orderId}/pay-by-card`, body: {} }
            : { method: 'POST', path: `/v1/registrations/${ref}/pay-balance`, body: {} }) as ActionRequest,
          cancel: campPayCancel({
            together: sheetMoney(detail.cancelQuote, detail.payFor), timeZone: detail.event.timezone,
            firstDayStartsAt: firstDay, coachFirst: firstName(how.payeeName), eventKind: detail.event.kind,
            priceCents: totalCents, cardFeeCents: detail.payByCard?.processingFeeCents ?? 0,
            kids: {
              players: paying.map((p) => ({ name: p.name, freeUntil: p.money.freeUntil, feePercent: p.money.feePercent, startsAt: campStartFor(p) })),
              parts: detail.parts ?? [],
              refundFullDaysBefore: detail.event.refund?.fullRefundDaysBefore ?? null,
            },
          }),
        })
      }
      return true
    } catch {
      return false
    }
  }

  async function startCampDecline(registrationId: string) {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      setCampDecline(await openCampDecline(registrationId))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  function tap(action: Action) {
    const registrationId = (action.input as { registrationId?: unknown } | null)?.registrationId
    if (action.key === 'decline' && action.command === 'events.declineInvite' && typeof registrationId === 'string' && registrationId !== '') {
      void startCampDecline(registrationId)
      return
    }
    if (action.confirm) setAsking(action)
    else void run(action)
  }

  const campDeclineDialog = campDecline ? (
    <CampDeclineDialog preview={campDecline.preview} detail={campDecline.detail} timeZone={timeZone}
      onDone={(message) => { setCampDecline(null); toast.success(message); onDone?.(); router.refresh() }}
      onBack={() => setCampDecline(null)} />
  ) : null

  async function run(action: Action) {
    if (inFlight.current) return
    if (action.key === 'iPaid') {
      setReportFault(null)
      setReporting(action)
      return
    }
    if (action.key === 'accept') {
      const card = inviteOf(item)
      if (card && (card.kind === 'lesson' || card.kind === 'group' || card.kind === 'hitting')) {
        const dates = (item as unknown as { days?: { date: string }[] | null }).days
        const dateCount = dates?.length ?? 1
        if (inviteOpensSheet(card.kind, card.priceCents, dateCount)) {
          setInviting(card)
          return
        }
        if (dateCount === 1 && card.priceCents === 0) {
          inFlight.current = true
          setPending(true)
          try {
            await send(acceptInvite, { path: { bookingId: card.inviteId }, body: {} })
            if (action.path) router.push(action.path)
            router.refresh()
          } catch (error) {
            if (askForLevel(error)) return
            if (reasonOf(error) === 'method_required') return router.push(`/b/${card.inviteId}`)
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          } finally {
            inFlight.current = false
            setPending(false)
          }
          return
        }
      }
    }
    if (action.key === 'pay' && action.path) {
      inFlight.current = true
      setPending(true)
      try {
        if (await openSheet(action.path)) return
      } finally {
        inFlight.current = false
        setPending(false)
      }
    }
    inFlight.current = true
    setPending(true)
    try {
      const outcome = await performTodoAction(action, {
        push: (path) => router.push(path), open: (url) => window.location.assign(url), invoke: sendRequest, success: (text) => toast.success(text), failure: (text) => toast.error(text),
        ...(onConflict ? { conflict: onConflict } : {}),
      })
      if (outcome === 'done') {
        setAsking(null)
        onDone?.()
        router.refresh()
      } else if (outcome === 'conflict') {
        setAsking(null)
        router.refresh()
      }
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  async function reportSent(action: Action, method: string | null) {
    if (!action.request || reportBusy) return
    setReportBusy(true)
    try {
      const request = method ? { ...action.request, body: { ...(action.request.body as Record<string, unknown>), method } } : action.request
      const result = await sendRequest(request) as { message?: unknown } | null
      setReporting(null)
      setReportFault(null)
      toast.success(result && typeof result.message === 'string' ? result.message : CONFIRM_COPY.done)
      onDone?.()
      router.refresh()
    } catch (error) {
      setReportFault(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setReportBusy(false)
    }
  }

  const reportPreset = reporting ? sentPresetOf(reporting) : null
  const reportItemTitle = item.title.replace(/^Pay for /, '')
  const reportSheet = reporting ? (
    <SentReportSheet
      title={sentReportTitle({ amountText: item.amount?.text ?? '', coachName: item.payee?.name ?? '', itemTitle: reportItemTitle, methodLabel: reportPreset ? moneyMethodLabel(reportPreset) : null, method: reportPreset })}
      body={SENT_REPORT_COPY.body}
      methods={sentMethodsOf(reporting)}
      pending={reportBusy}
      fault={reportFault}
      onReport={(method) => void reportSent(reporting, method)}
      onBack={() => { if (!reportBusy) { setReporting(null); setReportFault(null) } }}
    />
  ) : null

  if (item.actions.length === 0) return null
  if (asking?.confirm) {
    return (
      <div role="alertdialog" aria-label={asking.confirm.text} className="mt-2 space-y-2 rounded-[10px] bg-emerald-pearl-pearl-white p-3 text-[14px]">
        <p>{asking.confirm.text}</p>
        <div className="flex flex-wrap gap-2">
          <EpButton surface="sheet" variant="secondary" aria-disabled={pending || undefined} data-todo-cancel onClick={() => { if (!pending) setAsking(null) }}>{CONFIRM_COPY.back}</EpButton>
          <EpButton surface="sheet" variant={DESTRUCTIVE.has(asking.key) ? 'destructive' : 'primary'} aria-disabled={pending || undefined} onClick={() => run(asking)}>{asking.confirm.confirmLabel}</EpButton>
        </div>
      </div>
    )
  }
  if (compact) {
    return (
      <>
      <div className="mt-2 flex min-h-[44px] flex-wrap items-center gap-x-4 gap-y-2" data-todo-actions>
        {item.actions.map((a, i) => DESTRUCTIVE.has(a.key) ? (
          <button key={a.key} type="button" aria-disabled={pending || undefined} data-todo-action={a.key}
            onClick={() => tap(a)}
            className="flex min-h-[44px] items-center text-[15px] font-semibold text-[#A7202D] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">{a.label}</button>
        ) : (
          <button key={a.key} type="button" aria-disabled={pending || undefined} data-todo-action={a.key}
            onClick={() => tap(a)}
            className="flex min-h-[44px] items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
            <span className={cn('flex h-9 items-center rounded-full px-4 text-[15px] font-semibold', i === 0 ? 'bg-[#4F7463] text-white' : (a.key === 'paid' || a.label === 'I paid') ? 'bg-[#E8F1EC] text-[#335746]' : 'border border-[#CCDCD3] bg-white text-[#1D2124]')}>{a.label}</span>
          </button>
        ))}
      </div>
      {paying && (
        <PaySheet bill={paying.bill} payByCard={paying.payByCard} how={paying.how} target={paying.target} token={null}
          payRequest={paying.payRequest} cancel={paying.cancel} qrNote={null}
          onDone={() => { setPaying(null); onDone?.(); router.refresh() }} onClose={() => setPaying(null)} />
      )}
      {inviting && (
        <InviteAcceptSheet invite={toSheetInvite(inviting)} onClose={() => { setInviting(null); router.refresh() }} />
      )}
      {reportSheet}
      {campDeclineDialog}
      </>
    )
  }
  return (
    <>
    <div className="mt-2 flex flex-wrap justify-center gap-2" data-todo-actions>
      {item.actions.map((a, i) => (
        <EpButton key={a.key} surface="sheet" variant={i === 0 ? 'primary' : DESTRUCTIVE.has(a.key) ? 'destructive' : 'secondary'} aria-disabled={pending || undefined}
          data-todo-action={a.key} onClick={() => tap(a)}>{a.label}</EpButton>
      ))}
    </div>
    {paying && (
      <PaySheet bill={paying.bill} payByCard={paying.payByCard} how={paying.how} target={paying.target} token={null}
        payRequest={paying.payRequest} cancel={paying.cancel} qrNote={null}
        onDone={() => { setPaying(null); onDone?.(); router.refresh() }} onClose={() => setPaying(null)} />
    )}
    {inviting && (
      <InviteAcceptSheet invite={toSheetInvite(inviting)} onClose={() => { setInviting(null); router.refresh() }} />
    )}
    {reportSheet}
    {campDeclineDialog}
    </>
  )
}
