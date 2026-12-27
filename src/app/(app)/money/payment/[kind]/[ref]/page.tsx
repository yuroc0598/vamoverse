import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Fragment } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { formatMoney } from '@/lib/format'
import { firstName } from '@/lib/move-format'
import { formatSessionRange } from '@/lib/time'
import { knownPlace, safeFrom, withFrom } from '@/lib/back'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getBooking, getRegistration, getToPay, listLedger } from '@/api/sdk.gen'
import type { LedgerRow, ListLedgerResponse } from '@/api/types.gen'
import { billMessageTarget, billedDaysText, campBillRows, childrenRow, classBillRows, detailRowFor, detailsCardFeeFromLabel, detailsDayLabel, detailsDaysText, detailsFromToLabel, detailsIsRefund, detailsMethodLabel, detailsPayByText, detailsSignedCents, getOrderPayment, personLabel, rowDetailsPath, rowNameFields, statusNameFields, ownDueText, severalDays } from '@/lib/payment-details'
import type { MoneyNameFields } from '@/lib/payment-details'
import { DetailsActions } from './details-actions'

async function findRow(kind: string, ref: string, timeZone: string | null, refund: string | null): Promise<LedgerRow | null> {
  let before: string | null = null
  for (let index = 0; index < 6; index++) {
    const data: ListLedgerResponse = await ask(listLedger, { query: { timezone: timeZone ?? undefined, before: before ?? undefined, messageRefs: true } })
    const rows = (index === 0 ? data.pending : []).concat(data.completed.flatMap((m) => m.rows))
    const found = detailRowFor(rows, kind, ref, refund)
    if (found) return found
    before = data.nextBefore
    if (!before) return null
  }
  return null
}

function backOf(from: string | undefined): string {
  const path = safeFrom(from)
  return path && knownPlace(path.split(/[?#]/)[0]) ? path : '/money'
}

function toItsBill(row: LedgerRow | null, kind: string, ref: string, from: string | undefined): void {
  if (!row || (row.kind === kind && row.ref === ref)) return
  const path = rowDetailsPath(row)
  redirect(from ? withFrom(path, from) : path)
}

function DetailRows({ rows }: { rows: { label: string; value: React.ReactNode }[] }) {
  return (
    <>
      {rows.map((row, index) => (
        <Fragment key={row.label}>
          {index > 0 && <div className="ml-4 border-t border-[#E4E8E6]" aria-hidden="true" />}
          <div className="flex min-h-[49px] items-center justify-between gap-3 px-4">
            <dt className="shrink-0 text-[16px] text-[#1D2124]">{row.label}</dt>
            <dd className="min-w-0 text-right text-[15px] text-[#646B6F]">{row.value}</dd>
          </div>
        </Fragment>
      ))}
    </>
  )
}

export default async function PaymentDetailsPage({ params, searchParams }: { params: Promise<{ kind: string; ref: string }>; searchParams: Promise<{ from?: string; refund?: string }> }) {
  const [{ kind, ref }, { from, refund: refundParam }] = await Promise.all([params, searchParams])
  if (kind !== 'booking' && kind !== 'registration' && kind !== 'order') notFound()
  const actor = await requireOnboarded()
  const refund = refundParam || null
  const back = backOf(from)
  if (kind === 'booking') {
    const detail = await orNotFound(ask(getBooking, { path: { bookingId: ref } }))
    const timeZone = detail.session.timezone
    const row = await findRow(kind, ref, timeZone, refund).catch(() => null)
    toItsBill(row, kind, ref, from)
    const isRefundRow = row?.refund === true
    const status = (refund || isRefundRow) ? null : detail.orderStatus
    const state = row?.state ?? status?.state ?? 'due'
    const completed = state === 'paid' || state === 'refunded'
    const receive = (status?.side ?? row?.side ?? 'pay') === 'receive'
    const person = status?.person ?? row?.person ?? ''
    const personFull = status?.personFull ?? row?.personFull ?? person
    const nameFields = statusNameFields(status as MoneyNameFields | null, row as MoneyNameFields | null)
    const signedCents = detailsSignedCents(row?.amountCents, status?.amountCents, receive)
    const isRefund = detailsIsRefund(receive, state, signedCents)
    const playersValue = detail.order?.playersText ?? firstName(detail.booking.playerName)
    const ownBill = receive ? detail.booking.playerName.includes(person) : actor.playerId === detail.booking.playerId
    const toPay = !completed ? await ask(getToPay, {}).catch(() => null) : null
    const payBy = ownDueText(toPay?.items?.find((item) => item.bookingId === ref), formatMoney(Math.abs(status?.amountCents ?? row?.amountCents ?? 0)))
    const statusText = !completed
      ? (isRefund && receive ? `Refund to ${firstName(person)}` : (row?.label ?? status?.label ?? ''))
      : state === 'refunded'
        ? (receive ? `Refunded to ${personLabel(person, personFull, nameFields)}` : 'Refunded')
        : (row?.label.startsWith('includes ') ? 'Paid' : (row?.label ?? status?.label ?? ''))
    const cardFee = completed && !receive && row ? detailsCardFeeFromLabel(row.label) : null
    const messageTarget = billMessageTarget({ messageRef: row?.messageRef, receive, coachTarget: detail.booking.playerId ? { playerId: detail.booking.playerId } : null, providerId: detail.session.providerId })
    const rows: { label: string; value: React.ReactNode }[] = [
      { label: isRefund || completed || state === 'sent' ? 'Amount' : 'Amount due', value: formatMoney(Math.abs(status?.amountCents ?? row?.amountCents ?? 0)) },
      { label: detailsFromToLabel(receive, state, signedCents), value: <span className="inline-flex items-center gap-2"><Avatar name={receive ? person : detail.session.providerName} photoUrl={row?.photoUrl ?? null} size={20} />{receive ? personLabel(personFull, personFull, nameFields) : detail.session.providerName}</span> },
    ]
    rows.push(...(row ? childrenRow(row.childrenText) : ownBill ? [] : childrenRow(playersValue)))
    rows.push({ label: 'Method', value: detailsMethodLabel(status?.method ?? row?.method ?? null, completed) })
    if (!completed) rows.push({ label: 'Date', value: isRefund && row?.dateText ? row.dateText : formatSessionRange(detail.session.startsAt, detail.session.endsAt, timeZone) })
    if (completed && row) rows.push({ label: 'Date', value: row.dateText })
    if ((completed || isRefund) && row?.whenText && row.whenText !== row.dateText) rows.push({ label: 'Lesson date', value: row.whenText })
    if (payBy) rows.push({ label: 'Pay by', value: payBy })
    if (cardFee) rows.push({ label: 'Card fee', value: cardFee })
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div className="relative flex items-center justify-center py-2">
          <Link href={back} aria-label="Back" className="absolute left-0 flex min-h-11 min-w-11 items-center justify-center"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
          <div className="text-center">
            <h1 className="text-[17px] font-semibold">Payment details</h1>
            <p className="text-[13px] text-muted-foreground">{isRefund && row ? row.title : (row?.title ?? <>{detail.session.title} · {playersValue}</>)}</p>
          </div>
        </div>
        <dl className="overflow-hidden rounded-2xl border bg-white text-sm">
          <DetailRows rows={rows} />
          {statusText && (
            <>
              <div className="ml-4 border-t border-[#E4E8E6]" aria-hidden="true" />
              <div className="px-4 py-3">
                <dt className="text-[13px] text-[#646B6F]">Status</dt>
                <dd className="text-base font-bold">{statusText}</dd>
              </div>
            </>
          )}
        </dl>
        <DetailsActions kind={kind} billRef={ref} timeZone={timeZone} message={messageTarget ? { target: messageTarget, label: `Message ${personLabel(firstName(person), personFull, nameFields)}` } : null} initial={row ? { ...row, at: row.at instanceof Date ? row.at.toISOString() : row.at } : null} />
        <Link href={`/b/${ref}`} className="flex items-center justify-between rounded-2xl border bg-white p-4 text-sm font-medium">{detail.session.kind === 'hitting' ? 'View session' : 'View lesson'}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>
      </div>
    )
  }
  if (kind === 'order') {
    const found = await findRow(kind, ref, null, refund).catch(() => null)
    if (!found) notFound()
    const row = found
    const isRefundRow = row?.refund === true
    const pay = (refund || isRefundRow) ? null : await ask(getOrderPayment, { path: { orderId: ref } }).catch(() => null)
    const state = row.state
    const completed = state === 'paid' || state === 'refunded'
    const receive = row.side === 'receive'
    const person = pay ? (receive ? pay.fromName : pay.toName) : (row.personFull ?? row.person)
    const orderNameFields = rowNameFields(row as MoneyNameFields & { personFull?: string | null }, person)
    const isRefund = detailsIsRefund(receive, state, row.amountCents)
    const statusText = pay?.status === 'paid'
      ? 'Paid'
      : !completed
        ? row.label
        : state === 'refunded'
          ? (receive ? `Refunded to ${personLabel(firstName(person), person, orderNameFields)}` : 'Refunded')
          : (row.label.startsWith('includes ') ? 'Paid' : row.label)
    const cardFee = pay?.cardFeeCents != null ? formatMoney(pay.cardFeeCents) : (completed && !receive ? detailsCardFeeFromLabel(row.label) : null)
    const toPay = !completed ? await ask(getToPay, {}).catch(() => null) : null
    const payBy = detailsPayByText(toPay?.items?.find((item) => item.orderId === ref)?.dueText)
    const rows: { label: string; value: React.ReactNode }[] = [
      { label: isRefund || completed || state === 'sent' ? 'Amount' : 'Amount due', value: formatMoney(pay ? Math.abs(!completed ? pay.leftToPayCents : pay.amountCents) : Math.abs(row.amountCents)) },
      { label: detailsFromToLabel(receive, state, row.amountCents), value: <span className="inline-flex items-center gap-2"><Avatar name={person} photoUrl={row.photoUrl} size={20} />{personLabel(person, person, orderNameFields)}</span> },
    ]
    rows.push(...childrenRow(pay?.playersText ?? row.childrenText))
    if (pay) for (const line of (pay.eventKind === 'camp' ? campBillRows(pay.lines) : classBillRows(pay.lines))) rows.push({ label: line.label, value: line.value })
    rows.push({ label: 'Method', value: detailsMethodLabel(pay?.method ?? row.method, completed) })
    if (completed) rows.push({ label: isRefund ? 'Date' : 'Paid on', value: pay?.dateText ?? row.dateText })
    if (!pay && row.whenText) rows.push({ label: severalDays(row.whenText) ? 'Camp days' : 'Camp day', value: row.whenText })
    if (payBy && state !== 'sent') rows.push({ label: 'Pay by', value: payBy })
    if (cardFee) rows.push({ label: 'Card fee', value: cardFee })
    const payReg = pay?.messageTarget?.kind === 'registration' ? { registrationId: pay.messageTarget.id } : null
    const orderMessageTarget = billMessageTarget({ messageRef: row.messageRef, receive, coachTarget: payReg, providerId: pay?.providerId })
    const message = orderMessageTarget ? { target: orderMessageTarget, label: `Message ${personLabel(firstName(person), person, orderNameFields)}` } : null
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div className="relative flex items-center justify-center py-2">
          <Link href={back} aria-label="Back" className="absolute left-0 flex min-h-11 min-w-11 items-center justify-center"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
          <div className="text-center">
            <h1 className="text-[17px] font-semibold">Payment details</h1>
            <p className="text-[13px] text-muted-foreground">{pay?.title ?? row.title}</p>
          </div>
        </div>
        <dl className="overflow-hidden rounded-2xl border bg-white text-sm">
          <DetailRows rows={rows} />
          {statusText && (
            <>
              <div className="ml-4 border-t border-[#E4E8E6]" aria-hidden="true" />
              <div className="px-4 py-3">
                <dt className="text-[13px] text-[#646B6F]">Status</dt>
                <dd className="text-base font-bold">{statusText}</dd>
              </div>
            </>
          )}
        </dl>
        {pay?.eventId && <Link href={`/e/${pay.eventId}`} className="flex items-center justify-between rounded-2xl border bg-white p-4 text-sm font-medium">{pay.eventKind === 'tournament' ? 'View entry' : 'View camp'}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>}
        <DetailsActions kind={kind} billRef={ref} timeZone={null} message={message} initial={{ ...row, at: row.at instanceof Date ? row.at.toISOString() : row.at }} />
      </div>
    )
  }
  const detail = await orNotFound(ask(getRegistration, { path: { registrationId: ref } }))
  const timeZone = detail.event.timezone
  const row = await findRow(kind, ref, timeZone, refund).catch(() => null)
  toItsBill(row, kind, ref, from)
  const isRefundRow = row?.refund === true
  const status = (refund || isRefundRow) ? null : detail.orderStatus
  const state = row?.state ?? status?.state ?? 'due'
  const completed = state === 'paid' || state === 'refunded'
  const receive = (status?.side ?? row?.side ?? 'pay') === 'receive'
  const person = status?.person ?? row?.person ?? ''
  const personFull = status?.personFull ?? row?.personFull ?? person
  const nameFields = statusNameFields(status as MoneyNameFields | null, row as MoneyNameFields | null)
  const signedCents = detailsSignedCents(row?.amountCents, status?.amountCents, receive)
  const isRefund = detailsIsRefund(receive, state, signedCents)
  const playersValue = detail.order?.playersText ?? firstName(detail.registration.playerName)
  const ownBill = receive ? detail.registration.playerName.includes(person) : actor.playerId === detail.registration.playerId
  const toPay = !completed ? await ask(getToPay, {}).catch(() => null) : null
  const payBy = ownDueText(toPay?.items?.find((item) => item.registrationId === ref), formatMoney(Math.abs(status?.amountCents ?? row?.amountCents ?? 0)))
  const statusText = !completed
    ? (row?.label ?? status?.label ?? '')
    : state === 'refunded'
      ? (receive ? `Refunded to ${personLabel(person, personFull, nameFields)}` : 'Refunded')
      : (row?.label.startsWith('includes ') ? 'Paid' : (row?.label ?? status?.label ?? ''))
  const cardFee = completed && !receive && row ? detailsCardFeeFromLabel(row.label) : null
  const coachName = detail.hosts[0]?.name ?? person
  const messageTarget = billMessageTarget({ messageRef: row?.messageRef, receive, coachTarget: { registrationId: ref } })
  const rows: { label: string; value: React.ReactNode }[] = [
    { label: isRefund || completed || state === 'sent' ? 'Amount' : 'Amount due', value: formatMoney(Math.abs(status?.amountCents ?? row?.amountCents ?? 0)) },
    { label: detailsFromToLabel(receive, state, signedCents), value: <span className="inline-flex items-center gap-2"><Avatar name={receive ? person : coachName} photoUrl={row?.photoUrl ?? null} size={20} />{receive ? personLabel(personFull, personFull, nameFields) : coachName}</span> },
  ]
  rows.push(...(row ? childrenRow(row.childrenText) : ownBill ? [] : childrenRow(playersValue)))
  rows.push({ label: 'Method', value: detailsMethodLabel(status?.method ?? row?.method ?? null, completed) })
  if (completed && row) rows.push({ label: isRefund ? 'Date' : 'Paid on', value: row.dateText })
  if (!completed && isRefund && row?.dateText) rows.push({ label: 'Date', value: row.dateText })
  const refundDays = isRefund && row?.whenText ? row.whenText : null
  const billedDays = refundDays ?? billedDaysText(row)
  const dayCount = refundDays ? (severalDays(refundDays) ? 2 : 1) : billedDays ? (/ and |,|–/.test(billedDays) ? 2 : 1) : detail.days.length
  if (detail.days.length > 0) rows.push({ label: detailsDayLabel(detail.event.kind, dayCount), value: billedDays ?? detailsDaysText(detail.days, timeZone) })
  if (payBy) rows.push({ label: 'Pay by', value: payBy })
  if (cardFee) rows.push({ label: 'Card fee', value: cardFee })
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="relative flex items-center justify-center py-2">
        <Link href={back} aria-label="Back" className="absolute left-0 flex min-h-11 min-w-11 items-center justify-center"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
        <div className="text-center">
          <h1 className="text-[17px] font-semibold">Payment details</h1>
          <p className="text-[13px] text-muted-foreground">{row?.title ?? <>{detail.event.title} · {playersValue}</>}</p>
        </div>
      </div>
      <dl className="overflow-hidden rounded-2xl border bg-white text-sm">
        <DetailRows rows={rows} />
        {statusText && (
          <>
            <div className="ml-4 border-t border-[#E4E8E6]" aria-hidden="true" />
            <div className="px-4 py-3">
              <dt className="text-[13px] text-[#646B6F]">Status</dt>
              <dd className="text-base font-bold">{statusText}</dd>
            </div>
          </>
        )}
      </dl>
      <DetailsActions kind={kind} billRef={ref} timeZone={timeZone} message={messageTarget ? { target: messageTarget, label: `Message ${personLabel(firstName(receive ? person : coachName), receive ? personFull : coachName, receive ? nameFields : null)}` } : null} initial={row ? { ...row, at: row.at instanceof Date ? row.at.toISOString() : row.at } : null} />
      <Link href={`/e/${detail.event.id}`} className="flex items-center justify-between rounded-2xl border bg-white p-4 text-sm font-medium">{detail.event.kind === 'match' ? 'View entry' : 'View camp'}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>
    </div>
  )
}
