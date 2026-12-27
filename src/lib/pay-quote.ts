import type { ActionRequest, CancelMoney, CardQuote, HowToPay, PackageQuote, PayFor } from '@/api/types.gen'
import { KIND_LABELS, PAY_COPY, PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import { atText } from '@/lib/move-format'
import { paidNow } from '@/lib/pay-for'
import { businessNow } from '@/web/config'

export function payWayLabel(method: PayWay): string {
  return method === CASH ? PAY_COPY.cashAtCourt : PAY_METHOD_LABELS[method]
}

export function zelleCopyLabel(contact: string): string {
  return /@/.test(contact) ? PAY_COPY.copyEmail : PAY_COPY.copyPhone
}

export type PayWay = 'card' | 'venmo' | 'zelle' | 'cash'

export interface PayWayOption {
  method: PayWay
  priceCents: number
  feeCents: number
  totalCents: number
  cardSaved?: boolean | null
}

const CASH = 'cash' as const

export function payWayOptions({ payByCard, how }: { payByCard: CardQuote | null; how: HowToPay }): PayWayOption[] {
  const methods: PayWay[] = []
  if (payByCard) methods.push('card')
  if (how.venmo) methods.push('venmo')
  if (how.zelle) methods.push('zelle')
  if (how.cash) methods.push(CASH)
  const suggested = how.method
  const ordered = suggested && methods.includes(suggested) ? [suggested, ...methods.filter((m) => m !== suggested)] : methods
  return ordered.map((method) => {
    if (method === 'card' && payByCard) return { method, priceCents: payByCard.amountCents, feeCents: payByCard.processingFeeCents, totalCents: payByCard.totalCents, cardSaved: (payByCard as unknown as { cardSaved?: boolean | null }).cardSaved ?? null }
    return { method, priceCents: how.amountCents, feeCents: 0, totalCents: how.amountCents }
  })
}

export function payConfirmLabel(method: PayWay, totalCents: number): string {
  if (method === CASH) return 'Pay at the court'
  if (method !== 'card') return 'I’ve sent it'
  return `Pay ${formatMoney(totalCents)}`
}

export function venmoExplainer({ amountText, coachFirst }: { amountText: string; coachFirst: string }): string {
  return `Opens Venmo with ${amountText} to ${coachFirst} filled in. Come back and tap I’ve sent it.`
}

export function zelleExplainer({ amountText, contact }: { amountText: string; contact: string }): string {
  return `Send ${amountText} by Zelle in your bank app to ${contact}. Then tap I’ve sent it.`
}

export function sentWaitingLine({ amountText, coachFirst }: { amountText: string; coachFirst: string }): string {
  return `You paid ${amountText} · waiting for ${coachFirst}`
}

export function hypotheticalLateFee(priceCents: number, feePercent: number): number {
  return Math.round(priceCents * feePercent / 100)
}

type CampNoun = 'camp' | 'tournament'

export interface PayCancelInput {
  rule: string | null
  coachFirst: string
  method: PayWay
  priceCents: number
  lateCents: number
  backCents: number
  paidCents: number
  cardFeeCents: number
  feePercent: number | null
  campStartText: string | null
  noun?: CampNoun
  prepaidUsed?: boolean
  freeEndedText?: string | null
  kidCancels?: CampKidCancel[] | null
}

export function payCancelSentence(input: PayCancelInput): string | null {
  const { rule, coachFirst, method, priceCents, lateCents, backCents, paidCents, cardFeeCents, feePercent, campStartText, prepaidUsed } = input
  if (!rule || prepaidUsed) return rule
  const fee = lateCents > 0 ? lateCents : feePercent === null || priceCents <= 0 ? null : hypotheticalLateFee(priceCents, feePercent)
  const back = paidCents > 0 ? backCents : fee === null || priceCents <= 0 ? null : priceCents - fee
  const full = fee !== null && priceCents > 0 && fee === priceCents ? ', the full price' : fee !== null && priceCents > 0 && fee * 2 === priceCents ? ', half the price' : ''
  const window = /until/i.test(rule)
  const lateIntro = window ? 'If you cancel later' : 'If you cancel'
  if (!campStartText) {
    if (fee === null) return rule
    if (fee === 0) {
      if (method === 'card') return `${rule} Your card is charged now.`
      if (method !== CASH && window) return `${rule} Cancel by then and ${coachFirst} pays you back.`
      return rule
    }
    if (!window) {
      if (method === 'card') {
        const kept = cardFeeCents > 0 ? ` The ${formatMoney(cardFeeCents)} card fee isn’t given back.` : ''
        const fate = back === null || back === 0 ? 'nothing back' : `${formatMoney(back)} back`
        return `${rule} Your card is charged now. If you cancel: ${formatMoney(fee)} late fee, ${fate}.${kept}`
      }
      if (method === CASH) return `${rule} If you cancel, you still owe ${formatMoney(fee)}.`
      const fate = back === null || back === 0 ? 'nothing back' : `${coachFirst} sends ${formatMoney(back)} back`
      return `${rule} If you cancel: ${formatMoney(fee)} late fee, ${fate}.`
    }
    if (fee === null) return rule
    if (method === 'card') {
      const kept = cardFeeCents > 0 ? ` The ${formatMoney(cardFeeCents)} card fee isn’t given back.` : ''
      return `${rule} Your card is charged now. ${lateIntro}, the late fee is ${formatMoney(fee)}${full}.${kept}`
    }
    if (method === CASH) return `${rule} ${lateIntro}, you still owe ${formatMoney(fee)}${full}.`
    const payBack = window ? ` Cancel by then and ${coachFirst} pays you back.` : ''
    return `${rule}${payBack} ${lateIntro}, the late fee is ${formatMoney(fee)}${full}.`
  }
  if (input.freeEndedText) return campEndedSentence(input, input.freeEndedText, campStartText)
  const charged = method === 'card' ? 'Your card is charged now. ' : ''
  if (back === null) return `${charged}${rule}`
  if (feePercent !== null && feePercent !== 50) {
    if (feePercent === 0) return `${charged}${rule}`
    if (feePercent === 100) return `${charged}${rule} If you cancel later, ${method === CASH && fee !== null ? `you still owe ${formatMoney(fee)}, the full price` : 'nothing comes back'}.`
    return fee === null ? `${charged}${rule}` : `${charged}${rule} If you cancel later, the late fee is ${formatMoney(fee)}.`
  }
  const tail = ` From ${campStartText}, when the ${input.noun ?? 'camp'} starts, ${method === CASH ? 'you owe all of it' : 'nothing comes back'}.`
  if (method === 'card') return `${charged}${rule} After that, half the price comes back: ${formatMoney(back)}, without the card fee.${tail}`
  if (method === CASH) return fee === null ? rule : `${rule} After that, you still owe ${formatMoney(fee)}.${tail}`
  return `${rule} After that, ${coachFirst} sends half the price back: ${formatMoney(back)}.${tail}`
}

export function campEndedSentence(input: Pick<PayCancelInput, 'coachFirst' | 'priceCents' | 'feePercent' | 'noun'> & { method: PayWay | null }, endedText: string, startText: string): string {
  const pct = input.feePercent ?? 50
  const fee = hypotheticalLateFee(input.priceCents, pct)
  const back = formatMoney(input.priceCents - fee)
  const starts = `when the ${input.noun ?? 'camp'} starts`
  const lead = `${input.method === 'card' ? 'Your card is charged now. ' : ''}Free cancelling ended ${endedText}. If you cancel before ${startText}, ${starts}, `
  const share = pct === 50 ? 'half the price' : `${100 - pct}% of the price`
  const end = `From ${startText}, ${starts}, nothing comes back.`
  if (input.method === null) {
    if (pct >= 100) return `${lead}nothing comes back.`
    return `${lead}the late fee is ${input.priceCents > 0 ? `${formatMoney(fee)}${pct === 50 ? ', half the price' : ''}` : pct === 50 ? 'half the price' : `${pct}% of the price`}.`
  }
  if (input.method === CASH) return `${lead}you still owe ${formatMoney(fee)}. From ${startText}, ${starts}, you owe all of it.`
  if (pct >= 100) return `${lead}nothing comes back.`
  return input.method === 'card' ? `${lead}${share} comes back: ${back}, without the card fee. ${end}` : `${lead}${input.coachFirst} sends ${share} back: ${back}. ${end}`
}

export interface CampKidCancel {
  kid: string
  freeText: string
  ended: boolean
  startText: string
  startMs: number
  campStartMs: number
  priceCents: number
  feePercent: number | null
  started?: boolean
}

export interface CampKidSource {
  name: string
  freeUntil: string | Date | null
  feePercent: number | null
  startsAt?: string | null
}

export function campKidCancels({ players, parts, refundFullDaysBefore, timeZone, paidCents, now }: {
  players: CampKidSource[]
  parts: { child: string; amountCents: number; lateFeeCents: number }[]
  refundFullDaysBefore: number | null
  timeZone: string
  paidCents: number
  now?: Date
}): CampKidCancel[] | null {
  if (paidCents > 0 || refundFullDaysBefore == null) return null
  const byChild = new Map<string, { amount: number; feeOnly: boolean }>()
  for (const p of parts) {
    const cur = byChild.get(p.child) ?? { amount: 0, feeOnly: true }
    if (p.lateFeeCents <= 0) {
      cur.amount += p.amountCents
      cur.feeOnly = false
    }
    byChild.set(p.child, cur)
  }
  const at = (now ?? new Date()).getTime()
  const kids: CampKidCancel[] = []
  for (const p of players) {
    if (p.freeUntil == null) continue
    const agg = byChild.get(p.name)
    if (!agg || agg.feeOnly) continue
    const freeMs = new Date(p.freeUntil).getTime()
    const startMs = p.startsAt ? new Date(p.startsAt).getTime() : freeMs + refundFullDaysBefore * 86400000
    kids.push({
      kid: p.name.trim().split(/\s+/)[0] ?? p.name,
      freeText: atText(new Date(freeMs).toISOString(), timeZone),
      ended: freeMs < at && startMs > at,
      startText: atText(new Date(startMs).toISOString(), timeZone),
      startMs, campStartMs: 0,
      priceCents: agg.amount,
      feePercent: p.feePercent,
    })
  }
  if (kids.length < 2) return null
  const campStartMs = Math.min(...kids.map((k) => k.startMs))
  if (kids.every((k) => k.startMs === campStartMs)) return null
  kids.sort((a, b) => a.startMs - b.startMs)
  return kids.map((k) => ({ ...k, campStartMs }))
}

function campKidLine(k: CampKidCancel, coachFirst: string, method: PayWay, noun: CampNoun = 'camp'): string {
  const pct = k.feePercent ?? 50
  const fee = hypotheticalLateFee(k.priceCents, pct)
  const back = k.priceCents - fee
  const share = pct === 50 ? 'half the price' : `${100 - pct}% of the price`
  const where = k.startMs === k.campStartMs ? `the ${noun} starts` : `${k.kid}’s first day starts`
  if (k.started) return `${k.kid}: ${campStartedSentence(method, k.priceCents).replace('The', 'the')}`
  if (k.ended) {
    const head = `${k.kid}: free cancelling ended ${k.freeText}. If you cancel before ${k.startText}, when ${where}, `
    if (pct >= 100 && method !== CASH) return `${head}nothing comes back.`
    if (method === CASH) return `${head}you still owe ${formatMoney(fee)}. From then on, you owe all of it.`
    return method === 'card'
      ? `${head}${share} comes back: ${formatMoney(back)}, without the card fee. From then on, nothing comes back.`
      : `${head}${coachFirst} sends ${share} back: ${formatMoney(back)}. From then on, nothing comes back.`
  }
  const head = `${k.kid}: free to cancel until ${k.freeText}.`
  const tail = ` From ${k.startText}, when ${where}, ${method === CASH ? 'you owe all of it' : 'nothing comes back'}.`
  if (k.feePercent !== null && k.feePercent !== 50) {
    if (k.feePercent === 0) return head
    if (k.feePercent === 100) return `${head} If you cancel later, ${method === CASH ? `you still owe ${formatMoney(fee)}, the full price` : 'nothing comes back'}.`
    return `${head} If you cancel later, the late fee is ${formatMoney(fee)}.`
  }
  if (method === 'card') return `${head} After that, ${share} comes back: ${formatMoney(back)}, without the card fee.${tail}`
  if (method === CASH) return `${head} After that, you still owe ${formatMoney(fee)}.${tail}`
  return `${head} After that, ${coachFirst} sends ${share} back: ${formatMoney(back)}.${tail}`
}

export function campKidSentence(kids: CampKidCancel[], coachFirst: string, method: PayWay, noun: CampNoun = 'camp'): string {
  const lines = kids.map((k) => campKidLine(k, coachFirst, method, noun))
  return method === 'card' ? `Your card is charged now.\n${lines.join('\n')}` : lines.join('\n')
}

type PaySheetMoney = Pick<CancelMoney, 'freeUntil' | 'feePercent' | 'paidCents'> & { back: { totalCents: number } }
type PaidNowMoney = PaySheetMoney & Pick<CancelMoney, 'lateFeeCents' | 'prepaidUsed'>

export function sheetMoney(quote: { together: PaidNowMoney | null; players: { registrationId?: string; bookingId?: string; money: PaidNowMoney }[] } | null | undefined, payFor: Pick<PayFor, 'ids'>): PaidNowMoney | null {
  const all = paidNow(quote?.players, payFor).map((player) => player.money)
  if (all.length < 2) return all[0] ?? null
  if (quote?.together && all.length === quote.players.length) return quote.together
  const sum = (cents: (money: PaidNowMoney) => number) => all.reduce((total, money) => total + cents(money), 0)
  const until = all.flatMap((money) => money.freeUntil ? [new Date(money.freeUntil)] : []).sort((a, b) => a.getTime() - b.getTime())
  return {
    freeUntil: until[0] ?? null,
    feePercent: Math.max(...all.map((money) => money.feePercent)),
    lateFeeCents: sum((money) => money.lateFeeCents),
    paidCents: sum((money) => money.paidCents),
    prepaidUsed: all.some((money) => money.prepaidUsed),
    back: { totalCents: sum((money) => money.back.totalCents) },
  }
}

export interface CampPaySheetInput {
  together: PaySheetMoney | null
  timeZone: string
  firstDayStartsAt: string | Date | null
  coachFirst: string
  priceCents: number
  cardFeeCents: number
  eventKind?: string | null
  kids?: { players: CampKidSource[]; parts: { child: string; amountCents: number; lateFeeCents: number }[]; refundFullDaysBefore: number | null } | null
  now?: Date
}

export function earliestScheduledStart(days: { startsAt: Date | string; status?: string }[] | null | undefined): string | null {
  const live = (days ?? []).filter((d) => d.status === undefined || d.status === 'scheduled')
  if (!live.length) return null
  return live.map((d) => (d.startsAt instanceof Date ? d.startsAt.toISOString() : d.startsAt)).sort()[0]
}

export interface CampBillPlayer {
  days?: { startsAt: Date | string; status?: string }[] | null
  money: Pick<CancelMoney, 'freeUntil' | 'freeBecause' | 'feePercent' | 'windowHours'>
}

export function campStartFor({ days, money }: CampBillPlayer): string | null {
  const counts = money.freeUntil !== null && money.feePercent > 0 && money.freeBecause !== 'coach_moved'
  const from = counts ? [{ startsAt: new Date(new Date(money.freeUntil!).getTime() + money.windowHours * 3600000) }] : []
  return earliestScheduledStart([...(days ?? []), ...from])
}

export function campBillStart(players: CampBillPlayer[]): string | null {
  return players.flatMap((player) => campStartFor(player) ?? []).sort()[0] ?? null
}

export function campPayCancel(input: CampPaySheetInput): Omit<PayCancelInput, 'method'> & { prepaidUsed: boolean } {
  const freeUntil = input.together?.freeUntil ?? null
  const freeText = freeUntil ? atText(freeUntil instanceof Date ? freeUntil.toISOString() : freeUntil, input.timeZone) : null
  const firstStart = input.firstDayStartsAt instanceof Date ? input.firstDayStartsAt.toISOString() : input.firstDayStartsAt
  const now = (input.now ?? new Date()).getTime()
  const ended = freeUntil !== null && firstStart !== null && new Date(freeUntil).getTime() < now && new Date(firstStart).getTime() > now
  const kidCancels = input.kids ? campKidCancels({ ...input.kids, timeZone: input.timeZone, paidCents: input.together?.paidCents ?? 0, now: input.now }) : null
  const open = (input.kids?.parts ?? []).filter((p) => p.lateFeeCents <= 0).reduce((sum, p) => sum + p.amountCents, 0)
  return {
    rule: freeText ? `Free to cancel until ${freeText}.` : null,
    coachFirst: input.coachFirst,
    priceCents: open || input.priceCents,
    lateCents: 0,
    backCents: input.together?.back?.totalCents ?? 0,
    paidCents: input.together?.paidCents ?? 0,
    cardFeeCents: input.cardFeeCents,
    feePercent: input.together?.feePercent ?? null,
    campStartText: firstStart ? atText(firstStart, input.timeZone) : null,
    ...(input.eventKind === 'match' ? { noun: 'tournament' as const } : {}),
    freeEndedText: ended ? freeText : null,
    ...(kidCancels ? { kidCancels } : {}),
    prepaidUsed: false,
  }
}

export function signupCancelCore(rule: string | null, feePercent: number | null, priceCents: number): string | null {
  if (!rule) return null
  if (feePercent === null || feePercent <= 0) return rule
  if (feePercent >= 100) return `${rule} If you cancel later, nothing comes back.`
  if (priceCents > 0) {
    const fee = Math.round(priceCents * feePercent / 100)
    const full = fee === priceCents ? ', the full price' : fee * 2 === priceCents ? ', half the price' : ''
    return `${rule} After that the late fee is ${formatMoney(fee)}${full}.`
  }
  const rel = feePercent === 50 ? 'half the price' : `${feePercent}% of the price`
  return `${rule} After that the late fee is ${rel}.`
}

export interface CampSignupChild { name: string; priceCents: number; firstStart: Date | string }

export interface CampSignupCancelInput {
  firstStart: Date | string | null
  fullRefundDaysBefore: number
  lateRefundPct: number
  timeZone: string
  priceCents: number
  coachFirst: string
  cardFeeCents: number
  method: PayWay | null
  waitlist: boolean
  children?: CampSignupChild[]
  underway?: boolean
  now?: Date
}

function campStartedSentence(method: PayWay | null, priceCents: number): string {
  const all = priceCents > 0 ? `${formatMoney(priceCents)}, the full price` : 'the full price'
  const outcome = method === null ? `the late fee is ${all}` : method === CASH ? `you still owe ${all}` : 'nothing comes back'
  return `The first day has started. If you cancel, ${outcome}.`
}

function campChildrenCancelSentence(input: CampSignupCancelInput, children: CampSignupChild[]): string {
  const at = (input.now ?? new Date()).getTime()
  const freeMs = (input.lateRefundPct >= 100 ? 0 : input.fullRefundDaysBefore) * 86400000
  const sorted = children.map((c) => ({ ...c, kid: c.name.trim().split(/\s+/)[0], startMs: new Date(c.firstStart).getTime() })).sort((a, b) => a.startMs - b.startMs)
  if (!input.method) return sorted.map((c) => `${c.kid}: ${(campSignupCancelSentence({ ...input, children: undefined, firstStart: c.firstStart, priceCents: c.priceCents }) ?? '').replace(/^[FT]/, (first) => first.toLowerCase())}`).join('\n')
  return campKidSentence(sorted.map((c) => ({
    kid: c.kid, startMs: c.startMs, campStartMs: sorted[0].startMs, priceCents: c.priceCents, feePercent: Math.max(0, 100 - input.lateRefundPct),
    freeText: atText(new Date(c.startMs - freeMs).toISOString(), input.timeZone), startText: atText(new Date(c.startMs).toISOString(), input.timeZone),
    ended: c.startMs - freeMs < at && c.startMs > at, started: input.underway && c.startMs <= at,
  })), input.coachFirst, input.method)
}

export function campSignupCancelSentence(input: CampSignupCancelInput): string | null {
  if (!input.firstStart) return null
  const children = input.children ?? []
  if (new Set(children.map((c) => new Date(c.firstStart).getTime())).size > 1) return campChildrenCancelSentence(input, children)
  const firstMs = new Date(input.firstStart).getTime()
  if (input.underway && firstMs <= (input.now ?? new Date()).getTime()) {
    const method = input.waitlist ? null : input.method
    return `${method === 'card' ? 'Your card is charged now. ' : ''}${campStartedSentence(method, input.priceCents)}`
  }
  const freeUntil = new Date(firstMs - (input.lateRefundPct >= 100 ? 0 : input.fullRefundDaysBefore) * 86400000)
  const feePercent = Math.max(0, 100 - input.lateRefundPct)
  const cancel = campPayCancel({
    together: { freeUntil, feePercent, back: { totalCents: 0 }, paidCents: 0 },
    timeZone: input.timeZone,
    firstDayStartsAt: input.firstStart,
    coachFirst: input.coachFirst,
    priceCents: input.priceCents,
    cardFeeCents: input.cardFeeCents,
    now: input.now,
  })
  if (input.method && !input.waitlist) return payCancelSentence({ ...cancel, method: input.method })
  if (cancel.freeEndedText && cancel.campStartText) return campEndedSentence({ ...cancel, method: null }, cancel.freeEndedText, cancel.campStartText)
  return signupCancelCore(cancel.rule, cancel.feePercent, input.priceCents)
}

export interface PackSheetProps {
  bill: { title: string; subtitle: string; amountText: string; playersText: string }
  payByCard: CardQuote | null
  how: HowToPay
  target: { packageId: string; packVersion: string }
  payRequest: ActionRequest
  cancel: Omit<PayCancelInput, 'method'>
  extraLines: string[]
  reportLines: string[]
}

export function packUseBy(validDays: number | null | undefined, now: Date | string, timeZone: string): string | null {
  if (validDays === null || validDays === undefined) return null
  const at = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now)).map((p) => [p.type, Number(p.value)]))
  const expiry = new Date(Date.UTC(at.year, at.month - 1, at.day + validDays, 12))
  const year = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(d)
  const withYear = year(expiry) !== String(at.year)
  return expiry.toLocaleDateString('en-US', withYear ? { month: 'short', day: 'numeric', year: 'numeric', timeZone } : { month: 'short', day: 'numeric', timeZone })
}

export function packSheetProps(quote: PackageQuote, { coachFirst, now = businessNow(), timeZone = 'UTC' }: { coachFirst: string; now?: Date | string; timeZone?: string }): PackSheetProps {
  const pack = quote.package
  const price = quote.payOptions.find((o) => o.method !== 'card') ?? quote.payOptions[0]
  const card = quote.payOptions.find((o) => o.method === 'card') ?? null
  const kindWord = pack.kinds.map((k) => (k === 'private' ? 'Private' : KIND_LABELS[k])).join('/')
  const lessons = `${pack.credits} ${pack.credits === 1 ? 'lesson' : 'lessons'}`
  const useBy = packUseBy(pack.validDays, now, timeZone)
  const packLine = [kindWord, pack.durationMinutes !== null && pack.durationMinutes !== undefined ? `${pack.durationMinutes} min each` : null, useBy ? `Use by ${useBy}.` : null].filter(Boolean).join(' · ')
  const amountText = (price.priceCents / 100).toFixed(2)
  const query = `amount=${amountText}&note=${encodeURIComponent(pack.name)}`
  const encodedHandle = quote.payHow.venmoHandle ? encodeURIComponent(quote.payHow.venmoHandle) : ''
  return {
    bill: { title: `${pack.name} with ${coachFirst}`, subtitle: `${lessons} · ${kindWord}`, amountText: formatMoney(price.priceCents), playersText: 'Me' },
    payByCard: card ? { amountCents: card.priceCents, processingFeeCents: card.processingFeeCents, totalCents: card.totalCents } : null,
    how: {
      amountCents: price.priceCents,
      amountText,
      canMarkSent: true,
      cash: quote.payHow.takesCash,
      method: null,
      notReceivedAt: null,
      note: pack.name,
      payNow: true,
      payeeName: coachFirst,
      sent: null,
      sentLabel: 'I’ve sent it',
      venmo: quote.payHow.venmoHandle ? { handle: quote.payHow.venmoHandle, appUrl: `venmo://paycharge?txn=pay&recipients=${encodedHandle}&${query}`, webUrl: `https://venmo.com/${encodedHandle}?txn=pay&${query}`, qr: quote.payHow.venmoQr } : null,
      zelle: quote.payHow.zelleContact ? { contact: quote.payHow.zelleContact, qr: quote.payHow.zelleQr } : null,
    },
    target: { packageId: pack.id, packVersion: quote.version },
    payRequest: { method: 'POST', path: `/v1/packages/${pack.id}/purchases`, body: { method: 'card', seenCents: price.priceCents, version: quote.version } },
    cancel: { rule: null, coachFirst, priceCents: price.priceCents, lateCents: 0, backCents: 0, paidCents: 0, cardFeeCents: card?.processingFeeCents ?? 0, feePercent: null, campStartText: null, prepaidUsed: false },
    extraLines: [packLine],
    reportLines: [`Available after ${coachFirst} confirms payment.`],
  }
}
