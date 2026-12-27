import { formatMoney } from '@/lib/format'
import { dayText } from '@/lib/move-format'

export type CampPricingMode = 'per_day' | 'full'

export function convertCampFigure(from: CampPricingMode, figureCents: number, dayCount: number): number {
  if (dayCount < 1) return figureCents
  return from === 'per_day' ? figureCents * dayCount : Math.round(figureCents / dayCount)
}

export function formTimePart(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const suffix = h < 12 ? 'AM' : 'PM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`
}

export function campPreviewSentence(parts: {
  days: string[]; startTime: string; endTime: string
  free: boolean; mode: CampPricingMode | 'groups'; figureCents: number | null
  fullRefundDaysBefore: number; lateRefundPct: number
}): string {
  const { days } = parts
  const dayName = (date: string) => dayText(new Date(`${date}T12:00:00Z`).toISOString(), 'UTC')
  const head: string[] = []
  if (days.length > 0) {
    head.push(`${days.length} ${days.length === 1 ? 'day' : 'days'}`)
    head.push(days.length === 1 ? dayName(days[0]) : `${dayName(days[0])} – ${dayName(days[days.length - 1])}`)
    if (parts.startTime !== '' && parts.endTime !== '') head.push(`${formTimePart(parts.startTime)}–${formTimePart(parts.endTime)}`)
  }
  if (parts.free) return `${head.join(' · ')} · Free.`
  let sentence = head.join(' · ')
  if (!parts.free && parts.figureCents === null && sentence) return `${sentence}.`
  if (parts.mode === 'groups' && parts.figureCents !== null) {
    sentence += `${sentence ? ' · ' : ''}from ${formatMoney(parts.figureCents)}.`
  } else if (parts.mode !== 'groups' && parts.figureCents !== null && days.length > 0) {
    const total = parts.mode === 'full' ? parts.figureCents : parts.figureCents * days.length
    const perDay = parts.mode === 'per_day' ? parts.figureCents : Math.round(parts.figureCents / days.length)
    sentence += `${sentence ? ' · ' : ''}${formatMoney(total)} for all ${days.length} ${days.length === 1 ? 'day' : 'days'} (${formatMoney(perDay)} a day).`
  } else if (sentence) {
    sentence += '.'
  }
  const refund = parts.lateRefundPct >= 100
    ? 'Free to cancel until it starts.'
    : `${parts.fullRefundDaysBefore === 0 ? 'Free to cancel until the first day starts' : `Free to cancel until ${parts.fullRefundDaysBefore} ${parts.fullRefundDaysBefore === 1 ? 'day' : 'days'} before the first day`}. ${lateFeeTail(parts.lateRefundPct, totalCents(parts))}`
  return `${sentence}${sentence ? ' ' : ''}${refund}`
}

export function totalCents(parts: { mode: CampPricingMode | 'groups'; figureCents: number | null; days: string[] }): number | null {
  if (parts.mode === 'groups' || parts.figureCents === null || parts.days.length === 0) return null
  return parts.mode === 'full' ? parts.figureCents : parts.figureCents * parts.days.length
}

export function lateFeeTail(lateRefundPct: number, total: number | null): string {
  if (lateRefundPct >= 100) return 'Free to cancel until it starts.'
  if (lateRefundPct === 50) return total === null
    ? 'After that, the late fee is half the price. The rest comes back.'
    : `After that, the late fee is half the price: ${formatMoney(Math.round(total / 2))}. The rest comes back.`
  if (lateRefundPct <= 0) return 'After that, the late fee is the full price. Nothing comes back.'
  const fee = 100 - lateRefundPct
  return total === null
    ? `After that, the late fee is ${fee}% of the price. The rest comes back.`
    : `After that, the late fee is ${fee}% of the price: ${formatMoney(Math.round(total * fee / 100))}. The rest comes back.`
}

export function cancelLiveSentence(parts: { totalCents: number | null; lateRefundPct: number; isMatch: boolean }): { text: string; amounts: string[] } {
  const noun = parts.isMatch ? 'for each entry' : 'for each child'
  if (parts.lateRefundPct >= 100) return { text: 'Families can cancel for free until it starts.', amounts: [] }
  if (parts.totalCents === null) {
    if (parts.lateRefundPct === 50) return { text: 'A family that cancels late owes half the price.', amounts: [] }
    if (parts.lateRefundPct <= 0) return { text: 'A family that cancels late owes the full price.', amounts: [] }
    return { text: `A family that cancels late owes ${100 - parts.lateRefundPct}% of the price.`, amounts: [] }
  }
  if (parts.lateRefundPct <= 0) return { text: `A family that cancels late owes the full ${formatMoney(parts.totalCents)} ${noun}.`, amounts: [formatMoney(parts.totalCents)] }
  const fee = parts.lateRefundPct === 50 ? Math.round(parts.totalCents / 2) : Math.round(parts.totalCents * (100 - parts.lateRefundPct) / 100)
  return { text: `A family that cancels late owes ${formatMoney(fee)} of ${formatMoney(parts.totalCents)} ${noun}.`, amounts: [formatMoney(fee), formatMoney(parts.totalCents)] }
}
