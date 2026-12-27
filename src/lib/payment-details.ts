import { client } from '@/api/client.gen'
import type { Client } from '@/api/client'
import { PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import { dayText, monthDay, startText } from '@/lib/move-format'
import { joinNames } from '@/lib/cancel-question'

export type OrderPaymentLine = {
  whenText: string; place: string | null; playersText: string; amountCents: number
  lateFeeCents: number; lateBilled?: boolean; cancelled: boolean; billed?: boolean; backText: string | null
}

export type OrderPayment = {
  title: string; amountCents: number; dateText: string; method: string | null; status: 'paid' | 'due' | 'failed' | 'sent'
  fromName: string; toName: string; players: string[]; playersText: string; cardFeeCents: number | null
  lines: OrderPaymentLine[]; lateFeeCents: number; leftToPayCents: number; orderStatus: string | null
  providerId: string; eventId: string | null; eventKind: 'camp' | 'clinic' | 'tournament' | null; messageTarget: { kind: string; id: string }
}

type OrderPaymentResponses = { 200: OrderPayment }

type OrderPaymentErrors = { 404: { error: { code: string; message: string } } }

export const getOrderPayment = ((options?: { path: { orderId: string }; client?: Client }) =>
  (options?.client ?? client).get<OrderPaymentResponses, OrderPaymentErrors, true, 'data'>({
    responseStyle: 'data',
    security: [{ scheme: 'bearer', type: 'http' }, { in: 'cookie', name: '__Host-vamo_session', type: 'apiKey' }],
    url: '/v1/orders/{orderId}/payment',
    ...options,
  } as never) as Promise<OrderPayment | undefined>) as (options: { path: { orderId: string }; client?: Client }) => Promise<OrderPayment | undefined>

export type CampBillRow = {
  label: string
  value: string
}

function billDayLabel(whenText: string): string {
  const date = whenText.split(' · ')[0] ?? whenText
  return date.replace(/^[A-Za-z]+, /, '')
}

function billSessionLabel(whenText: string): string {
  const parts = whenText.split(' · ')
  if (parts.length < 2) return whenText
  const start = parts[1].split('–')[0]?.split('-')[0]?.trim() ?? ''
  const short = start.replace(/:00( |$)/, '$1').trim()
  return short ? `${parts[0]} at ${short}` : whenText
}

export function campBillRows(lines: OrderPaymentLine[]): CampBillRow[] {
  const live = lines.filter((line) => line.billed ?? !line.cancelled)
  const isLate = (line: OrderPaymentLine) => line.lateBilled ?? line.lateFeeCents > 0
  const late = live.filter(isLate)
  const normal = live.filter((line) => !isLate(line))
  const rows: CampBillRow[] = []
  const whenByDay = new Map<string, Set<string>>()
  for (const line of normal) {
    const day = billDayLabel(line.whenText)
    if (!whenByDay.has(day)) whenByDay.set(day, new Set())
    whenByDay.get(day)!.add(line.whenText)
  }
  const sessionDays = new Set([...whenByDay].filter(([, whens]) => whens.size > 1).map(([day]) => day))
  const multiChild = new Set(normal.map((line) => line.playersText)).size > 1
  const byChild = new Map<string, OrderPaymentLine[]>()
  for (const line of normal) {
    if (sessionDays.has(billDayLabel(line.whenText))) {
      const label = multiChild && line.playersText ? `${line.playersText} · ${billSessionLabel(line.whenText)}` : billSessionLabel(line.whenText)
      rows.push({ label, value: formatMoney(Math.abs(line.amountCents)) })
    } else {
      byChild.set(line.playersText, [...(byChild.get(line.playersText) ?? []), line])
    }
  }
  const daySets = [...byChild.values()].map((group) => [...new Set(group.map((line) => billDayLabel(line.whenText)))])
  if (late.length === 0 && daySets.length > 0 && daySets.every((days) => days.join('|') === daySets[0].join('|'))) {
    const days = daySets[0]
    rows.push({ label: days.length > 1 ? 'Camp days' : 'Camp day', value: joinNames(days) })
  } else {
    for (const [child, group] of byChild) {
      const days = [...new Set(group.map((line) => billDayLabel(line.whenText)))]
      const total = group.reduce((sum, line) => sum + Math.abs(line.amountCents), 0)
      rows.push({ label: [child, joinNames(days)].filter(Boolean).join(' · '), value: formatMoney(total) })
    }
  }
  for (const line of late) {
    const label = [line.playersText, billDayLabel(line.whenText), 'late fee'].filter(Boolean).join(' · ')
    rows.push({ label, value: formatMoney(Math.abs(line.lateFeeCents)) })
  }
  return rows
}

export function classBillRows(lines: OrderPaymentLine[]): CampBillRow[] {
  const live = lines.filter((line) => line.billed ?? !line.cancelled)
  const isLate = (line: OrderPaymentLine) => line.lateBilled ?? line.lateFeeCents > 0
  const late = live.filter(isLate)
  const normal = live.filter((line) => !isLate(line))
  const bySession = new Map<string, OrderPaymentLine[]>()
  for (const line of normal) {
    bySession.set(line.whenText, [...(bySession.get(line.whenText) ?? []), line])
  }
  if (bySession.size === 1 && late.length === 0) {
    return [{ label: 'Date', value: billSessionLabel(normal[0].whenText) }]
  }
  const rows = [...bySession].map(([whenText, group]) => ({
    label: billSessionLabel(whenText),
    value: formatMoney(group.reduce((sum, line) => sum + Math.abs(line.amountCents), 0)),
  }))
  for (const line of late) rows.push({ label: `${billSessionLabel(line.whenText)} · late fee`, value: formatMoney(Math.abs(line.lateFeeCents)) })
  return rows
}

export function orderLineValue(line: OrderPaymentLine): string {
  if (line.cancelled) return line.backText ?? 'Cancelled'
  const parts = [line.place, line.playersText].filter((part): part is string => Boolean(part))
  parts.push(formatMoney(Math.abs(line.amountCents)))
  return parts.join(' · ')
}

export function detailsDaysText(dates: { startsAt: Date; status?: string }[], timeZone: string): string {
  const kept = dates.filter((d) => d.status === undefined || d.status === 'scheduled')
  const byDay = new Map<string, string[]>()
  for (const d of kept) {
    const key = d.startsAt.toLocaleDateString('en-CA', { timeZone })
    byDay.set(key, [...(byDay.get(key) ?? []), d.startsAt.toISOString()])
  }
  const days = [...byDay.keys()].sort((a, b) => (byDay.get(a)![0] < byDay.get(b)![0] ? -1 : 1))
  if (days.length > 0 && days.some((key) => byDay.get(key)!.length > 1)) {
    const parts = days.map((key) => {
      const moments = byDay.get(key)!.sort()
      const head = dayText(moments[0], timeZone)
      return moments.length === 1 ? head : `${head} at ${moments.map((m) => startText(m, timeZone)).join(' and ')}`
    })
    if (parts.length === 1) return parts[0]
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
    return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  }
  const keys = kept.map((d) => d.startsAt.toLocaleDateString('en-CA', { timeZone }))
  const parts: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.length === 0) return
    if (run.length < 3) {
      for (const instant of run) parts.push(monthDay(instant, timeZone))
    } else {
      const first = monthDay(run[0], timeZone)
      const last = monthDay(run[run.length - 1], timeZone)
      parts.push(first.split(' ')[0] === last.split(' ')[0] ? `${first}–${last.split(' ')[1]}` : `${first}–${last}`)
    }
    run = []
  }
  keys.forEach((key, index) => {
    if (index > 0 && Date.parse(key) - Date.parse(keys[index - 1]) !== 86400000) flush()
    run.push(kept[index].startsAt.toISOString())
  })
  flush()
  if (parts.length === 0) return ''
  if (parts.length === 1 && kept.length === 1) return dayText(kept[0].startsAt.toISOString(), timeZone)
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

export function severalDays(text: string): boolean {
  return (text.replace(/\d{1,2}(:\d{2})? [AP]M/g, '').match(/\b\d{1,2}\b/g) ?? []).length > 1
}

export function detailsDayLabel(kind: string, dayCount: number): string {
  if (kind === 'match') return dayCount === 1 ? 'Tournament' : 'Dates'
  return dayCount === 1 ? 'Camp day' : 'Camp days'
}

export function billedDaysText(row: { state: string; forText?: string | null; whenText?: string | null } | null): string | null {
  if (row?.state === 'paid') return row.forText?.replace(/^For /, '') ?? null
  return row?.state === 'sent' ? row.whenText || null : null
}

export function detailsPayByText(dueText: string | null | undefined): string | null {
  if (!dueText) return null
  return dueText.startsWith('Pay by ') ? dueText.slice('Pay by '.length) : dueText
}

export function ownDueText(item: { dueText: string | null; amountText: string; atCourt: boolean } | null | undefined, ownAmountText: string): string | null {
  const text = item?.atCourt ? item.dueText?.replace(item.amountText, ownAmountText) : item?.dueText
  return detailsPayByText(text)
}

export function detailsCardFeeFromLabel(label: string): string | null {
  const match = label.match(/includes (\$[\d,.]+) card fee/)
  return match ? match[1] : null
}

export function detailsMethodLabel(method: string | null, completed: boolean): string {
  if (!method) return completed ? 'Not recorded' : 'Not selected'
  if (method === 'cash') return 'Cash at court'
  return PAY_METHOD_LABELS[method as keyof typeof PAY_METHOD_LABELS] ?? method
}

export function detailsSignedCents(rowCents: number | null | undefined, statusCents: number | null | undefined, receive: boolean): number {
  if (rowCents != null) return rowCents
  if (statusCents != null) return receive ? Math.abs(statusCents) : -Math.abs(statusCents)
  return 0
}

export function detailsIsRefund(receive: boolean, state: string, amountCents: number): boolean {
  return state === 'refunded' || (amountCents !== 0 && receive !== (amountCents > 0))
}

export function detailsFromToLabel(receive: boolean, state: string, amountCents: number): 'From' | 'To' {
  const isRefund = detailsIsRefund(receive, state, amountCents)
  return receive !== isRefund ? 'From' : 'To'
}

export type DetailRow = { id: string; kind: string; ref: string; refund?: boolean; covers?: string[] }

export const ANY_REFUND = '1'

export function detailRowFor<T extends DetailRow>(rows: T[], kind: string, ref: string, refund: string | null): T | null {
  const same = rows.filter((row) => (row.refund ?? false) === (refund !== null))
  return same.find((row) => row.id === refund)
    ?? same.find((row) => row.kind === kind && row.ref === ref)
    ?? same.find((row) => row.covers?.includes(ref))
    ?? null
}

export function paymentDetailsPath(kind: string, ref: string, refund: string | null = null): string {
  return `/money/payment/${kind}/${ref}${refund ? `?refund=${encodeURIComponent(refund)}` : ''}`
}

export const rowDetailsPath = (row: DetailRow): string => paymentDetailsPath(row.kind, row.ref, row.refund ? row.id : null)

export function childrenRow(childrenText: string | null | undefined): { label: string; value: string }[] {
  return childrenText ? [{ label: / and |,/.test(childrenText) ? 'Players' : 'Player', value: childrenText }] : []
}

export type BillMessageTarget =
  | { messageRef: string }
  | { providerId: string }
  | { registrationId: string }
  | { playerId: string }

export function billMessageTarget(input: {
  messageRef?: string | null
  receive: boolean
  coachTarget?: { registrationId: string } | { playerId: string } | null
  providerId?: string | null
}): BillMessageTarget | null {
  if (input.messageRef) return { messageRef: input.messageRef }
  if (input.receive) return input.coachTarget ?? null
  return input.providerId ? { providerId: input.providerId } : null
}

export type MoneyNameFields = {
  username?: string | null
  showUsername?: boolean | null
}

export function personLabel(today: string, full: string, fields?: MoneyNameFields | null): string {
  const username = fields?.username
  if (fields?.showUsername && username) return `${full} · @${username}`
  return today
}

export function statusNameFields(status?: MoneyNameFields | null, row?: MoneyNameFields | null): MoneyNameFields {
  return status ?? row ?? {}
}

export function rowNameFields(row: { personFull?: string | null } & MoneyNameFields, person: string): MoneyNameFields {
  if (row.personFull != null && row.personFull !== '' && row.personFull === person) return row
  return {}
}
