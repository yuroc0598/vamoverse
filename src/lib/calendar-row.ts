import { CALENDAR_LIST_COPY, COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { capacityOfCount, coachSeatsLabel, seatsLabel } from '@/lib/format'

const COUNT_WHO: Set<string> = (() => {
  const out = new Set<string>()
  out.add(COACH_CALENDAR_COPY.noOneBooked)
  for (let c = 0; c <= 40; c++) {
    out.add(`${c} signed up`)
    for (let t = 0; t <= 40; t++) out.add(`${t} of ${c}`)
    for (let t = 0; t <= c; t++) {
      out.add(seatsLabel(t, c))
      for (let w = 0; w <= 3; w++) {
        out.add(seatsLabel(t, c, w))
        for (let i = 0; i <= t; i++) out.add(coachSeatsLabel(t, c, w, i))
      }
    }
  }
  return out
})()

export const isCountWho = (who: string): boolean => COUNT_WHO.has(who)

export function commaNamesOf(who: string | null): string[] {
  const segs = (who ?? '').split('·').map((s) => s.trim()).filter(Boolean)
  if (segs.length !== 1 || COUNT_WHO.has(who ?? '')) return []
  return segs[0].split(',').map((s) => s.trim()).filter(Boolean)
}

const startsWithName = (title: string, name: string): boolean =>
  title === name || title.startsWith(`${name} `) || title.startsWith(`${name} ·`)
  || title.startsWith(`${name}'s`) || title.startsWith(`${name}\u2019s`)

export function rowTitleOf(input: { title: string; kind: string; who: string | null; teach: boolean; capacity?: number | null }): string {
  const { title, kind, who, teach } = input
  const group = kind === 'group' || kind === 'group_lesson'
  const lesson = kind === 'lesson'
  const segs = (who ?? '').split('·').map((s) => s.trim()).filter(Boolean)
  const count = who != null && COUNT_WHO.has(who)
  const cap = count ? capacityOfCount(who!) : null
  const size = group ? (input.capacity ?? cap) : cap
  const kids = segs.length ? segs[0] : null
  const kidCount = kids ? kids.split(/,|\band\b/).map((s) => s.trim()).filter(Boolean).length : 0
  const names = commaNamesOf(who)
  const bits = [title]
  if (!teach) {
    if (kids && !startsWithName(title, kids)) bits.unshift(kids)
    if (kidCount > 1 && kind !== 'camp' && kind !== 'tournament') bits.push(CALENDAR_LIST_COPY.nPlayers.replace('{n}', String(kidCount)))
    else if (size != null && group) bits.push(CALENDAR_LIST_COPY.upToPlayers.replace('{n}', String(size)))
  } else if (group && size != null) {
    bits.push(CALENDAR_LIST_COPY.upToPlayers.replace('{n}', String(size)))
  } else if ((lesson || group) && names.length >= 2) {
    bits.push(CALENDAR_LIST_COPY.nPlayers.replace('{n}', String(names.length)))
  } else if (lesson && names.length === 1 && who && !count) {
    bits.push(CALENDAR_LIST_COPY.onePlayer, who)
  } else if (who && kind !== 'camp' && kind !== 'tournament' && (count || cap == null)) {
    bits.push(who)
  }
  return bits.join(' · ')
}

export function payLabelOf(pay: { key: string; label: string } | null | undefined): string | null {
  if (!pay) return null
  return pay.key === 'sent' ? CALENDAR_LIST_COPY.paySentShort : pay.label
}

export function coachStateOf(input: { kind: string; who: string | null; payTagText?: string | null; payTagKind?: string | null; notPaid?: string | null }): string | null {
  const text = input.notPaid
  const owed = (() => {
    if (!text) return null
    const segs = (input.who ?? '').split('·').map((s) => s.trim()).filter(Boolean)
    const single = (input.kind === 'lesson' || input.kind === 'booking') && segs.length === 1 && !COUNT_WHO.has(input.who ?? '')
      && segs[0].split(',').map((s) => s.trim()).filter(Boolean).length === 1
    if (single) return CALENDAR_LIST_COPY.notPaid
    const m = text.match(/^(\d+)\s+hasn[’']t paid$/)
    return m ? CALENDAR_LIST_COPY.nNotPaid.replace('{n}', m[1]) : text
  })()
  if (input.payTagText && owed && input.payTagKind === 'check') return `${input.payTagText} · ${owed}`
  return input.payTagText ?? owed
}
