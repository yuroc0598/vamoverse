import { formatMoney } from './format'

export interface BillPart { child: string; day: string; dayId: string; amountCents: number; lateFeeCents: number }

export interface BillDay { id: string; startsAt: Date | string }

export function billParts(parts: BillPart[] | null | undefined, days?: BillDay[] | null, timeZone?: string | null): { parts: { label: string; amountText: string }[]; feeOnly: boolean } {
  const list = parts ?? []
  const idsByDay = new Map<string, Set<string>>()
  for (const p of list) {
    if (!idsByDay.has(p.day)) idsByDay.set(p.day, new Set())
    idsByDay.get(p.day)!.add(p.dayId)
  }
  const doubled = new Set([...idsByDay].filter(([, ids]) => ids.size > 1).map(([day]) => day))
  const startById = new Map((days ?? []).map((d) => [d.id, d.startsAt]))
  const dayLabel = (p: BillPart): string => {
    if (!doubled.has(p.day) || !timeZone) return p.day
    const startsAt = startById.get(p.dayId)
    if (!startsAt) return p.day
    const time = new Date(startsAt).toLocaleTimeString('en-US', { hour: 'numeric', timeZone })
    return `${p.day} · ${time}`
  }
  return {
    parts: list.map((p) => p.lateFeeCents > 0
      ? { label: `${p.child} · ${dayLabel(p)} · late fee`, amountText: formatMoney(p.lateFeeCents) }
      : { label: `${p.child} · ${dayLabel(p)}`, amountText: formatMoney(p.amountCents) }),
    feeOnly: list.length > 0 && list.every((p) => p.lateFeeCents > 0),
  }
}

function shortDay(day: string): string {
  return day.replace(/^[A-Za-z]+, /, '')
}

function joinDays(days: string[]): string {
  if (days.length <= 2) return days.join(' and ')
  return `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function sortDays(days: string[]): string[] {
  const parsed = days.map((d) => {
    const m = d.match(/^([A-Za-z]+) (\d+)$/)
    return { text: d, month: m ? MONTHS.indexOf(m[1]) : -1, day: m ? Number(m[2]) : 0 }
  })
  const wraps = parsed.some((p) => p.month === 11) && parsed.some((p) => p.month === 0)
  return parsed.sort((a, b) => {
    const am = a.month < 0 ? 99 : wraps && a.month < 11 ? a.month + 12 : a.month
    const bm = b.month < 0 ? 99 : wraps && b.month < 11 ? b.month + 12 : b.month
    return am - bm || a.day - b.day
  }).map((p) => p.text)
}

export function payDayLine(parts: BillPart[] | null | undefined, perDayCents: number | null | undefined, payeeFirst: string): string | null {
  const list = parts ?? []
  if (!perDayCents || list.length === 0) return null
  const kids = [...new Set(list.map((p) => p.child))]
  const days = sortDays([...new Set(list.map((p) => shortDay(p.day)))])
  const head = kids.length === 1 ? '1 child' : `${kids.length} children`
  return `${payeeFirst} · ${joinDays(days)} · ${head} × ${formatMoney(perDayCents)} a day`
}
