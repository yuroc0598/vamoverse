import { formatMoney } from './format'

export type EventKind = 'camp' | 'match'
export const EVENT_KIND_LABELS: Record<EventKind, string> = { camp: 'Camp', match: 'Tournament' }
export const EVENT_NOUNS: Record<EventKind, string> = { camp: 'camp', match: 'tournament' }
export const EVENT_OPTION_NOUNS: Record<EventKind, string> = { camp: 'group', match: 'division' }
export const EVENT_STATUS_LABELS = { draft: 'Draft', published: 'Open', cancelled: 'Cancelled', completed: 'Finished' } as const
export const HOST_ROLE_LABELS = { creator: 'Organizer', cohost: 'Co-host', invited: 'Invited to co-host', pending: 'Pending approval' } as const

// 77-3: unknown host statuses render as invited — a pending row must never
// look like a working co-host, and the manage shell shows zero perms for
// anything that is not an accepted co-host.
export type HostStatus = 'creator' | 'accepted' | 'invited' | 'pending_host_approval' | 'declined' | 'removed'
export function hostStatusOf(status: string | null | undefined): HostStatus {
  switch (status) {
    case 'creator':
    case 'accepted':
    case 'pending_host_approval':
    case 'declined':
    case 'removed':
      return status
    default:
      return 'invited'
  }
}
export const HOST_STATUS_LABELS: Record<HostStatus, string> = {
  creator: 'Organizer', accepted: 'Co-host', invited: 'Invited to co-host',
  pending_host_approval: 'Invited to co-host', declined: 'Declined', removed: 'Removed',
}

export const HOSTS_COPY = {
  title: 'Co-hosts',
  searchLabel: 'Invite a co-host',
  searchPlaceholder: 'Name, @username, or phone',
  search: 'Search',
  invite: 'Invite',
  inviteSent: 'Invite sent',
  inviteByPhone: 'Invite {phone} by phone',
  emailRejected: 'Invite by name, @username, or phone — email invites are no longer supported.',
  allow: 'Allow',
  deny: 'Deny',
  remove: 'Remove',
  noHosts: 'No co-hosts yet.',
  noResults: 'Nobody matches that search.',
} as const

export const DIVISION_GENDER_LABELS = { boys: 'Boys', girls: 'Girls', men: 'Men', women: 'Women', mixed: 'Mixed', open: 'Open' } as const
export const DIVISION_FORMAT_LABELS = { singles: 'Singles', doubles: 'Doubles' } as const
export const DRAW_FORMAT_LABELS = { single_elimination: 'Knockout', round_robin: 'Round robin' } as const
export const DRAW_STATUS_LABELS = { none: 'No draw yet', draft: 'Draft draw', published: 'Draw published' } as const
export const MATCH_OUTCOME_LABELS = { completed: 'Completed', retired: 'Retired', walkover: 'Walkover', default: 'Default', bye: 'Bye' } as const
export const MATCH_STATUS_LABELS = { pending: 'Time and court to be set', scheduled: 'Scheduled', completed: 'Played' } as const
export const DRAW_COPY = {
  seedingRating: 'By rating',
  seedingRandom: 'Random',
  generate: 'Make draw',
  regenerate: 'Remake draw',
  publish: 'Publish draw',
  unpaired: 'Pair everyone before making the draw.',
  partnerLinkHint: 'Send this link to your partner so they can sign up with you.',
  tbd: 'To be decided',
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
  events: 'Camps and tournaments',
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

export function eventYear(startDate: string | null): number | null {
  const match = startDate ? /^(\d{4})/.exec(startDate) : null
  return match ? Number(match[1]) : null
}

export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function eventOptionPrice(methods: unknown[], priceText: string, format: string | undefined, status: string): string | null {
  if (status === 'cancelled') return null
  if (!methods.length) return 'Free'
  return `${priceText}${format === 'doubles' ? ' per player' : ''}`
}
