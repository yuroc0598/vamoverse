import { formatMoney } from './format'

export type EventKind = 'camp' | 'match'
export const EVENT_KIND_LABELS: Record<EventKind, string> = { camp: 'Camp', match: 'Match' }
export const EVENT_STATUS_LABELS = { draft: 'Draft', published: 'Open', cancelled: 'Cancelled', completed: 'Finished' } as const
export const HOST_ROLE_LABELS = { creator: 'Organizer', cohost: 'Co-host', invited: 'Invited to co-host' } as const

export const DIVISION_GENDER_LABELS = { boys: 'Boys', girls: 'Girls', men: 'Men', women: 'Women', mixed: 'Mixed', open: 'Open' } as const
export const DIVISION_FORMAT_LABELS = { singles: 'Singles', doubles: 'Doubles' } as const
export const DRAW_FORMAT_LABELS = { single_elimination: 'Knockout', round_robin: 'Round robin' } as const
export const DRAW_STATUS_LABELS = { none: 'No draw yet', draft: 'Draft draw', published: 'Draw published' } as const
export const MATCH_OUTCOME_LABELS = { completed: 'Completed', retired: 'Retired', walkover: 'Walkover', default: 'Default', bye: 'Bye' } as const
export const MATCH_STATUS_LABELS = { pending: 'Time to be set', scheduled: 'Scheduled', completed: 'Played' } as const
export const DRAW_COPY = {
  seedingRating: 'By rating',
  seedingRandom: 'Random',
  generate: 'Make draw',
  regenerate: 'Remake draw',
  publish: 'Publish draw',
  unpaired: 'Pair everyone before making the draw.',
  lookingForPartner: 'Looking for a partner',
  partnerLinkHint: 'Send this link to your partner so they can sign up with you.',
  nextMatch: 'Next match',
  tbd: 'To be decided',
  standings: 'Standings',
} as const

export function eventDateRange(start: string, end: string): string {
  const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)) }
  const fmt = (date: Date, opts: Intl.DateTimeFormatOptions) => date.toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
  const a = d(start)
  const b = d(end)
  if (start === end) return fmt(a, { month: 'short', day: 'numeric' })
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${fmt(a, { month: 'short', day: 'numeric', year: 'numeric' })} – ${fmt(b, { month: 'short', day: 'numeric', year: 'numeric' })}`
  if (a.getUTCMonth() === b.getUTCMonth()) return `${fmt(a, { month: 'short', day: 'numeric' })}–${b.getUTCDate()}`
  return `${fmt(a, { month: 'short', day: 'numeric' })} – ${fmt(b, { month: 'short', day: 'numeric' })}`
}

export const FIND_COPY = {
  title: 'Find a coach or event',
  coaching: 'Coaches',
  hitting: 'Paid hitting partners',
  events: 'Camps and matches',
} as const

export function refundRuleLabel(fullRefundDaysBefore: number, lateRefundPct: number): string {
  const full = fullRefundDaysBefore === 0 ? 'Full refund until the first day' : `Full refund until ${fullRefundDaysBefore} day${fullRefundDaysBefore === 1 ? '' : 's'} before the first day`
  const late = fullRefundDaysBefore === 0 ? '' : lateRefundPct ? `, then ${lateRefundPct}% back` : ', then no refund'
  return `${full}${late}; no refunds once it starts.`
}

export function ageRangeLabel(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return `Ages ${min}–${max}`
  if (min !== null) return `Ages ${min}+`
  if (max !== null) return `Up to age ${max}`
  return null
}

export const priceFromLabel = (cents: number, methods: readonly string[]) => (cents <= 0 || !methods.length ? 'Free' : `From ${formatMoney(cents)}`)

export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
