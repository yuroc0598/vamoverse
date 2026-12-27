import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'

export type TakeoffWay = 'card' | 'coach_sends' | 'if_arrived' | 'prepaid' | 'off_bill' | 'not_charged' | 'nothing'

export type TakeoffBackLine = {
  way: TakeoffWay
  method: 'venmo' | 'zelle' | 'cash' | null
  priceCents: number
  cardFeeCents: number
  lessons: number
}

export type TakeoffDay = {
  dayId: string
  dayLabel: string
  shareCents: number
  refundedCents: number
  back: { totalCents: number; lines: TakeoffBackLine[] }
}

export type TakeoffPreview = { days: TakeoffDay[]; version: string }

export type TakeoffResult = {
  registration: unknown
  results: TakeoffDay[]
  wholeRemoved: boolean
  message: string
}

type BackSum = { way: TakeoffWay; method: TakeoffBackLine['method']; totalCents: number; priceCents: number; cardFeeCents: number; lessons: number }

export function takeoffSums(days: TakeoffDay[]): BackSum[] {
  const byKey = new Map<string, BackSum>()
  for (const day of days) {
    for (const line of day.back.lines) {
      const key = `${line.way}:${line.method ?? ''}`
      const got = byKey.get(key) ?? { way: line.way, method: line.method, totalCents: 0, priceCents: 0, cardFeeCents: 0, lessons: 0 }
      got.totalCents += day.back.lines.length === 1 ? day.back.totalCents : line.way === 'card' ? line.priceCents + line.cardFeeCents : line.priceCents
      got.priceCents += line.priceCents
      got.cardFeeCents += line.cardFeeCents
      got.lessons += line.lessons
      byKey.set(key, got)
    }
  }
  return [...byKey.values()]
}

function clause(sum: BackSum): string {
  const total = formatMoney(sum.totalCents)
  switch (sum.way) {
    case 'card':
      return sum.cardFeeCents > 0
        ? `${total} goes back to the card (${formatMoney(sum.priceCents)} + ${formatMoney(sum.cardFeeCents)} card fee).`
        : `${total} goes back to the card.`
    case 'coach_sends':
      return sum.method === 'cash'
        ? `You send ${total} back in cash.`
        : sum.method ? `You send ${total} back by ${PAY_METHOD_LABELS[sum.method]}.` : `You send ${total} back.`
    case 'if_arrived':
      return `Reported ${formatMoney(sum.priceCents)}. If it arrived, you send ${total} back.`
    case 'prepaid':
      return sum.lessons === 1 ? '1 prepaid lesson goes back.' : `${sum.lessons} prepaid lessons go back.`
    case 'off_bill':
      return `${total} comes off the open bill.`
    case 'not_charged':
      return "The card isn't charged."
    case 'nothing':
      return "Hadn't paid. Nothing goes back."
  }
}

export function takeoffToldText(bookerFirst: string, days: TakeoffDay[]): string {
  const sums = takeoffSums(days)
  if (sums.length === 1 && (sums[0].way === 'off_bill' || sums[0].way === 'card' || sums[0].way === 'prepaid' || sums[0].way === 'not_charged')) {
    const only = clause(sums[0])
    return `${bookerFirst} is told, and ${only.charAt(0).toLowerCase()}${only.slice(1)}`
  }
  return `${bookerFirst} is told. ${sums.map(clause).join(' ')}`
}

export function takeoffJoin(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
