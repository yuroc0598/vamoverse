import { formatMoney } from '@/lib/format'
import { campDayKey } from '@/lib/event-page'
import type { CancelPreviewLine, CoachCancelPreview } from '@/api/types.gen'

export type CancelScope = 'session' | 'day' | 'camp'
export type CancelUnit = 'family' | 'player'

export type CancelFamilyRefund =
  | { kind: 'card'; cents: number }
  | { kind: 'direct'; method: 'venmo' | 'zelle' | 'cash'; cents: number; ifArrived?: boolean }
  | { kind: 'open'; cents: number }
  | { kind: 'reported'; text: string }
  | { kind: 'cardLater' }
  | { kind: 'prepaid'; count: number }
  | { kind: 'nothing' }

export type CancelQuestionData = {
  scope: CancelScope
  title: string
  dayLabel: string
  dayNumber?: number | null
  timeLabel?: string
  itemsText?: string
  toldCount: number
  unit: CancelUnit
  names: string[]
  waitlistCount: number
  inviteCloses: number
  inviteStays: boolean
  cardCents: number
  coachCents: number
  reportedLine?: string | null
  reportedLines?: string[]
  families: { name: string; refunds: CancelFamilyRefund[] }[]
  empty: boolean
}

export type CancelQuestionModel = {
  title: string
  what: string
  told: string
  extra: string[]
  cardLine: string | null
  coachLine: string | null
  familiesTitle: string
  families: { name: string; lines: string[] }[]
  familiesOpen: boolean
  onlySession: boolean
  empty: boolean
  reasonSees: string
  redLabel: string
  keepLabel: string
}

export function joinNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function campDayNumberOf(days: { id: string; startsAt: Date }[], dayId: string, timeZone: string): number | null {
  const order = [...days].sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
  const rank = new Map<string, number>()
  for (const d of order) {
    const key = campDayKey(d.startsAt, timeZone)
    if (!rank.has(key)) rank.set(key, rank.size + 1)
  }
  const mine = order.find((d) => d.id === dayId)
  return mine ? rank.get(campDayKey(mine.startsAt, timeZone))! : null
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

const cap = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1)

export function familyRefundLine(refund: CancelFamilyRefund): string {
  switch (refund.kind) {
    case 'card': return `${formatMoney(refund.cents)} goes back to the card.`
    case 'direct': return refund.method === 'cash'
      ? (refund.ifArrived ? `${formatMoney(refund.cents)} goes back in cash, if it arrived.` : `I send ${formatMoney(refund.cents)} back in cash.`)
      : (refund.ifArrived ? `${formatMoney(refund.cents)} goes back by ${cap(refund.method)}, if it arrived.` : `I send ${formatMoney(refund.cents)} back by ${cap(refund.method)}.`)
    case 'open': return `${formatMoney(refund.cents)} comes off the open bill.`
    case 'reported': return refund.text
    case 'cardLater': return `The card isn't charged.`
    case 'prepaid': return refund.count === 1 ? '1 prepaid lesson goes back.' : `${refund.count} prepaid lessons go back.`
    case 'nothing': return `Hadn't paid. Nothing goes back.`
  }
}

export function cancelQuestionModel(data: CancelQuestionData): CancelQuestionModel {
  const isCampDay = data.scope === 'camp' && data.dayLabel !== ''
  const title = data.scope === 'session' ? `Cancel ${data.title} on ${data.dayLabel}?` : data.scope === 'camp' ? (isCampDay ? `Cancel ${data.title} on ${data.dayLabel}?` : `Cancel ${data.title}?`) : `Cancel everything you teach on ${data.dayLabel}?`
  const what = data.scope === 'session' ? (data.timeLabel ? `${data.title} at ${data.timeLabel}.` : `${data.title}.`) : data.scope === 'camp' ? (isCampDay && data.dayNumber && data.timeLabel ? `${data.title} day ${data.dayNumber} at ${data.timeLabel}.` : `${data.title}.`) : data.itemsText ?? ''
  const unitWord = data.unit === 'family' ? 'family' : 'player'
  const unitPlural = data.unit === 'family' ? 'families' : 'players'
  let told: string
  if (data.empty) {
    told = 'No one is booked yet.'
  } else if (data.toldCount === 1) {
    told = data.names.length ? `1 ${unitWord} will be told: ${data.names[0]}.` : `1 ${unitWord} will be told.`
  } else if (data.toldCount <= 3 && data.names.length >= data.toldCount) {
    told = `${data.toldCount} ${unitPlural} will be told: ${joinNames(data.names.slice(0, data.toldCount))}.`
  } else {
    told = `${data.toldCount} ${unitPlural} will be told.`
  }
  const extra: string[] = []
  const invitePart = data.inviteCloses === 1 ? '1 open invite closes' : `${data.inviteCloses} open invites close`
  const waitPart = data.waitlistCount === 1 ? '1 on the waitlist is told' : `${data.waitlistCount} on the waitlist are told`
  if (data.inviteCloses > 0 && data.waitlistCount > 0) extra.push(`${invitePart} and ${data.waitlistCount} on the waitlist are told.`)
  else if (data.inviteCloses > 0) extra.push(`${invitePart}.`)
  else if (data.waitlistCount > 0) extra.push(`${waitPart}.`)
  if (data.inviteStays) extra.push('The open invite stays, for the days that are left.')
  if (data.reportedLine) extra.push(data.reportedLine)
  for (const line of data.reportedLines ?? []) extra.push(line)
  const showTotals = !data.empty && data.toldCount > 2
  const cardLine = showTotals && data.cardCents > 0 ? `${formatMoney(data.cardCents)} goes back to cards.` : null
  const coachLine = showTotals && data.coachCents > 0 ? `You send ${formatMoney(data.coachCents)} back yourself.` : null
  return {
    title,
    what,
    told,
    extra,
    cardLine,
    coachLine,
    familiesTitle: data.unit === 'family' ? 'What each family gets back' : 'What each player gets back',
    families: data.empty ? [] : data.families.map((f) => ({ name: f.name, lines: f.refunds.map(familyRefundLine) })),
    familiesOpen: !data.empty && data.toldCount <= 2,
    onlySession: (data.scope === 'session' || isCampDay) && !data.empty,
    empty: data.empty,
    reasonSees: data.toldCount === 1 && data.names[0] && !data.empty ? `${firstName(data.names[0])} sees this.` : 'Everyone who is told sees this.',
    redLabel: data.scope === 'session' ? `Cancel ${data.dayLabel} session` : data.scope === 'camp' ? (data.dayLabel !== '' ? `Cancel ${data.dayLabel} session` : `Cancel ${data.title}`) : 'Cancel all events',
    keepLabel: data.scope === 'session' || isCampDay ? 'Keep session' : 'Keep events',
  }
}

function refundOf(line: CancelPreviewLine): CancelFamilyRefund {
  switch (line.way) {
    case 'card': return { kind: 'card', cents: line.amountCents }
    case 'direct': return { kind: 'direct', method: line.method === 'venmo' || line.method === 'zelle' ? line.method : 'cash', cents: line.amountCents, ...((line as CancelPreviewLine & { ifArrived?: boolean | null }).ifArrived ? { ifArrived: true as const } : {}) }
    case 'open': return { kind: 'open', cents: line.amountCents }
    case 'card_later': return { kind: 'cardLater' }
    case 'prepaid': return { kind: 'prepaid', count: line.lessons ?? 1 }
    case 'nothing': return { kind: 'nothing' }
  }
}

export function cancelQuestionDataOf(preview: CoachCancelPreview, ctx: { scope: CancelScope; title: string; dayLabel: string; dayNumber?: number | null; timeLabel?: string; itemsText?: string }): CancelQuestionData {
  const byFamily = new Map<string, number>()
  for (const r of preview.reportedPayments) byFamily.set(r.name, (byFamily.get(r.name) ?? 0) + r.amountCents)
  const byName = [...byFamily].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const reportedLines = ctx.scope === 'camp'
    ? byName.length > 2
      ? byName.map(([name]) => `${name} reported a payment. See the list.`)
      : byName.map(([, cents]) => `${formatMoney(cents)} goes back, if it arrived.`)
    : []
  const reported = ctx.scope === 'camp'
    ? []
    : preview.reportedPayments.map((r) => `${r.name} reported ${formatMoney(r.amountCents)}.`)
  return {
    scope: ctx.scope,
    title: ctx.title,
    dayLabel: ctx.dayLabel,
    dayNumber: ctx.dayNumber ?? null,
    timeLabel: ctx.timeLabel,
    itemsText: ctx.itemsText,
    toldCount: preview.told.count,
    unit: preview.told.unit,
    names: preview.told.names,
    waitlistCount: preview.waitlistCount,
    inviteCloses: preview.invitesClose,
    inviteStays: preview.invitesStay > 0,
    cardCents: preview.cardCents,
    coachCents: preview.coachCents,
    reportedLine: reported.length ? reported.join(' ') : null,
    reportedLines,
    families: preview.families.map((f) => ({ name: f.name, refunds: f.lines.map(refundOf) })),
    empty: preview.empty,
  }
}
