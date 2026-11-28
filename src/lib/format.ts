import { PAY_METHODS, type CardTiming, type PayMethod } from './pay-methods'

export const OFFERING_KINDS = ['private', 'semi_private', 'group', 'hitting'] as const
export type OfferingKind = (typeof OFFERING_KINDS)[number]
export type LevelSystem = 'utr' | 'ntrp' | 'wtn'

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100)
}

export const KIND_LABELS: Record<OfferingKind, string> = {
  private: 'Private lesson', semi_private: 'Semi-private', group: 'Group clinic', hitting: 'Hitting session',
}

export const PAY_METHOD_LABELS: Record<PayMethod, string> = { card: 'Card', venmo: 'Venmo', zelle: 'Zelle', cash: 'Cash' }

export const CARD_TIMING_LABELS: Record<CardTiming, string> = { at_booking: 'Card when booking', after_session: 'Card after the session' }

export function priceLabel(priceCents: number, methods: readonly PayMethod[]): string {
  if (priceCents <= 0 || !methods.length) return 'Free'
  return `${formatMoney(priceCents)} · ${PAY_METHODS.filter((m) => methods.includes(m)).map((m) => PAY_METHOD_LABELS[m]).join(', ')}`
}

export function levelLabel(system: LevelSystem | null, min: number | null, max: number | null): string | null {
  if (!system || (min === null && max === null)) return null
  const name = system.toUpperCase()
  if (min !== null && max !== null) return `${name} ${min}–${max}`
  return min !== null ? `${name} ${min}+` : `${name} up to ${max}`
}

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function seatsLabel(seatsTaken: number, capacity: number, waitlist = 0): string {
  if (capacity === 1) return seatsTaken ? 'Booked' : 'Open'
  const left = Math.max(0, capacity - seatsTaken)
  if (left === 0) return waitlist ? `Full · ${waitlist} waiting` : 'Full · join the waitlist'
  return `${left} of ${capacity} spots left`
}

export function policyLabel(windowHours: number, lateFeePct: number, noShowPct: number): string {
  const free = windowHours === 0 ? 'Free cancellation any time before start' : `Free cancellation up to ${windowHours} hours before`
  const late = lateFeePct ? `${lateFeePct}% fee for later cancellations` : 'no late-cancel fee'
  const noShow = noShowPct ? `${noShowPct}% for no-shows` : 'no no-show fee'
  return `${free}; ${late}; ${noShow}.`
}

export const PAYMENT_PURPOSE_LABELS: Record<string, string> = {
  booking: 'Session', package: 'Package', late_cancel_fee: 'Late-cancel fee', no_show_fee: 'No-show fee', event: 'Camp or match',
}

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  confirmed: 'Booked', held: 'Finish payment', invited: 'Confirm', offered: 'Spot offered: claim it', requested: 'Awaiting coach', waitlisted: 'Waitlist',
}

export type StatusTone = 'success' | 'warning' | 'muted' | 'error'

export const ROSTER_STATUS_LABELS: Record<string, { label: string; variant: StatusTone }> = {
  confirmed: { label: 'Booked', variant: 'success' }, attended: { label: 'Attended', variant: 'success' },
  held: { label: 'Paying', variant: 'warning' }, invited: { label: 'Not confirmed yet', variant: 'warning' }, offered: { label: 'Spot offered', variant: 'warning' },
  requested: { label: 'Asking to join', variant: 'warning' }, waitlisted: { label: 'Waitlist', variant: 'muted' },
  no_show: { label: 'No-show', variant: 'error' }, cancelled: { label: 'Cancelled', variant: 'muted' },
  late_cancelled: { label: 'Late cancel', variant: 'error' }, declined: { label: 'Declined', variant: 'muted' },
}

export const ROSTER_PAYMENT_LABELS: Record<string, string> = {
  due: 'Owes', failed: 'Payment failed', disputed: 'Disputed', paid: 'Paid', paid_external: 'Paid (outside app)', credit: 'Credit', refunded: 'Refunded', waived: 'Waived', none: '',
}

export function paymentLabel(paymentStatus: string, payMethod: string | null): string {
  if (paymentStatus === 'paid_external' && (payMethod === 'venmo' || payMethod === 'zelle' || payMethod === 'cash')) return PAY_COPY.paidWith.replace('{method}', PAY_METHOD_LABELS[payMethod])
  return ROSTER_PAYMENT_LABELS[paymentStatus] ?? paymentStatus
}

export const CERTIFICATION_NAMES = ['USPTA', 'PTR', 'USTA High Performance', 'ITF', 'RSPA', 'Other'] as const

export const CERTIFICATION_COPY = {
  sectionTitle: 'Certifications',
  selfReported: 'Self-reported',
  expired: 'Expired',
  otherPlaceholder: 'Certification name',
  reminderTitle: 'A certification expires soon',
} as const

export function certificationLabel(c: { name: string; level: string | null; yearEarned: number; expiresOn: string | null }): string {
  const parts = [c.name, c.level, String(c.yearEarned)].filter(Boolean)
  if (c.expiresOn) {
    const [y, m] = c.expiresOn.split('-').map(Number)
    parts.push(`expires ${new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`)
  }
  return parts.join(' · ')
}

export const MONEY_COPY = {
  cardProcessing: 'Players pay the card processing fee on top of your price.',
} as const

export const FEE_COPY = {
  processingFee: 'Processing fee',
  feeLine: '+ {fee} processing fee',
  noFee: 'No fee',
  price: 'Price',
  total: 'Total',
  paidByPlayers: 'Processing fees paid by players',
  notRefunded: 'The processing fee isn’t refunded.',
} as const

export const PAYMENT_REMINDER_COPY = {
  title: 'Payment reminder: {title}',
  body: '{player} · {date} · {amount}.',
  payByCard: 'Pay by card from the link, or pay {coach} directly.',
  payDirectly: 'Please pay {coach} directly.',
  sendReminder: 'Send reminder',
  remindedToday: 'Reminded today',
} as const

export const ERROR_REASONS: Record<string, string> = {
  phone_not_verified: 'Verify your mobile number to continue.',
  invalid_phone: 'Enter a valid mobile number.',
  phone_taken: 'That number is already verified on another account. Sign in with it instead.',
  resend_too_soon: 'Wait a few seconds before asking for another code.',
  sms_unavailable: 'We can’t send text messages right now. Please try again later.',
  rate_limited: 'Too many codes. Try again in an hour.',
  code_wrong: 'That code isn’t right.',
  code_expired: 'That code has expired. Send a new one.',
  too_many_attempts: 'Too many wrong codes. Send a new one.',
  no_code: 'Send a code to this number first.',
  identity_conflict: 'This email or phone is already used by another account. Sign in with your mobile number instead.',
  sign_in_required: 'Sign in to book. It takes a minute with your mobile number.',
  booking_other_account: 'This booking belongs to another account. Sign in with the mobile number or email it was booked with.',
  rating_or_tier_missing: 'Add a rating or level to this player’s profile first.',
  rating_or_tier_required: 'A player needs a rating or a level. Add another before removing this one.',
  rating_required: 'This needs a rating in the right range.',
  tier_required: 'This is for players at the listed levels.',
  tier_juniors_only: 'Red, orange and green ball are for juniors.',
  tier_with_rating: 'A level is only for players without a rating.',
  level_required: 'Add your rating or level to continue.',
  cannot_skip_level: 'You’ve booked as a player before, so add your rating or level.',
  not_provider: 'Set up your coaching profile first.',
  not_coach: 'Only coaches can create camps and matches.',
  safety_required: 'Events for juniors need your safety check first.',
  creator_only: 'Only the event’s organizer can do that.',
  not_allowed: 'That isn’t possible for this event right now.',
  schedule_invalid: 'Check the dates and times.',
  schedule_empty: 'That schedule has no days.',
  price_invalid: 'Check the prices.',
  option_invalid: 'Check the price options.',
  option_in_use: 'People already signed up for that option.',
  level_invalid: 'Check the level range.',
  age_invalid: 'Check the age range.',
  capacity_below_taken: 'More people are signed up than that.',
  free_locked: 'An event can’t switch between free and paid once people have signed up.',
  day_cancelled: 'That day was cancelled.',
  contact_required: 'Enter an email or a mobile number.',
  already_host: 'They’re already invited.',
  not_available: 'Not available yet.',
  division_invalid: 'Check the division settings.',
  division_locked: 'Singles or doubles can’t change once people have signed up.',
  partner_invalid: 'That partner link isn’t valid any more.',
  partner_taken: 'That player already has a partner.',
  pair_invalid: 'Those two can’t be paired.',
  not_paired: 'This player has no partner.',
  draw_made: 'The draw is made, so entries and pairs are set.',
  draw_published: 'The draw is published.',
  unpaired_entries: 'Pair everyone before making the draw.',
  too_few_entries: 'A draw needs at least two entries.',
  no_draw: 'Make the draw first.',
  seeds_invalid: 'List every entry exactly once.',
  score_invalid: 'Check the score.',
  match_not_ready: 'Both sides have to be known first.',
  next_match_played: 'The next match already has a result; clear that first.',
  nothing_owed: 'Nothing is owed on this booking.',
  reminded_today: 'You already reminded them today.',
  coach_cannot_take_cards: 'This coach doesn’t take card payments in the app. Please pay them directly.',
  price_too_high: 'That price looks too high.',
  session_started: 'This session has started, so it can’t be changed.',
  session_ended: 'This session has ended, so it can’t be cancelled.',
  venmo_handle_invalid: 'Enter your Venmo username, like @alex-rivera.',
  zelle_contact_invalid: 'Enter the email or mobile number your Zelle uses.',
  image_too_large: 'This image is too large. Use a screenshot under 3 MB.',
  image_invalid: 'We couldn’t read this image. Use a PNG or JPEG.',
  qr_not_found: 'We couldn’t find a QR code in this image.',
  qr_wrong_kind: 'This QR code is for the other app.',
  method_in_use: 'Something you offer still takes this. Remove it there first.',
  method_required: 'Choose how you’ll pay.',
  method_not_accepted: 'That way of paying isn’t offered here.',
  no_payment_method: 'Choose at least one way to get paid.',
  method_not_set_up: 'Set this up in Getting paid first.',
  not_marked_sent: 'They haven’t said they paid yet.',
  entries_paying: 'Some entries are still paying or deciding on an offered spot.',
  phone_not_supported: 'Only US and Canada mobile numbers are supported for now.',
  already_registered: 'Already signed up for that option.',
  not_confirmed: 'Only a confirmed sign-up can switch. Cancel it and sign up again instead.',
  refund_required: 'Choose the refund for the current spot.',
  organizer_only: 'Only the organizer can do this.',
}

export const EVENT_COPY = {
  movedTo: 'Moved to {option}',
} as const

export const PAY_HOW_COPY = {
  title: 'Getting paid',
  intro: 'How players can pay you outside the app. Only people paying you see these, on their booking.',
  venmoTitle: 'Venmo',
  venmoHandleLabel: 'Venmo username',
  venmoHandlePlaceholder: '@alex-rivera',
  venmoQrLabel: 'Venmo QR code (optional)',
  venmoQrHelp: 'In Venmo, tap your QR code, take a screenshot, and upload it here.',
  zelleTitle: 'Zelle',
  zelleQrLabel: 'Zelle QR code',
  zelleQrHelp: 'In your bank app, open Zelle, show your QR code, take a screenshot, and upload it here.',
  zelleContactLabel: 'Zelle email or mobile (optional)',
  uploadQr: 'Upload QR code',
  replaceQr: 'Replace QR code',
  removeQr: 'Remove',
  qrSaved: 'QR code saved',
  save: 'Save',
  saved: 'Saved',
  cardTitle: 'Card in the app',
  cardConnected: 'Card payments are on. Players pay the processing fee.',
  cardNotConnected: 'Connect payouts to take cards in the app.',
  cashNote: 'Cash is always available; you mark it paid.',
} as const

export const PAY_COPY = {
  howToPay: 'How to pay',
  payWithVenmo: 'Pay with Venmo',
  payWithZelle: 'Pay with Zelle',
  payByCard: 'Pay by card',
  showQr: 'Show QR code',
  hideQr: 'Hide QR code',
  saveQr: 'Save QR code',
  zelleHelp: 'Open your bank app → Zelle → scan the code or paste the details.',
  zelleContact: 'Zelle email or mobile',
  venmoHandle: 'Venmo username',
  amount: 'Amount',
  note: 'Note',
  payTo: 'Pay {coach}',
  cashLine: 'Pay {coach} in cash',
  sentButton: 'I’ve sent it',
  sentWith: 'I’ve sent it by {method}',
  sentNote: 'You told {coach} you paid {amount} by {method}.',
  notReceived: '{coach} hasn’t received it yet',
  feeLine: '+ {fee} processing fee',
  noFee: 'No fee',
  processingFee: 'Processing fee',
  copy: 'Copy',
  copied: 'Copied',
  sentClaim: 'Says they paid {amount} by {method} · {when}',
  notReceivedButton: 'Not received',
  notReceivedConfirm: 'Tell {player} you haven’t received it?',
  notReceivedDone: 'We told {player} you haven’t received it.',
  markPaidButton: 'Mark paid',
  qrLabel: '{coach}’s {method} QR code',
  paidWith: 'Paid · {method}',
  claimRefundDirect: 'refund {amount} directly',
  claimAskBack: 'Ask {coach} for {amount} back.',
  sentWaiting: 'Waiting for {coach} to confirm.',
  refundSentButton: 'Refund sent',
  refundSentYes: 'Yes, sent',
  paidLine: 'Paid {amount}',
  refundedLine: '{amount} refunded',
  refundSentNote: '{coach} says they sent your {amount} back.',
  toRefundTitle: 'To refund',
  toRefundHelp: 'Money to give back directly by Venmo, Zelle or cash. Tap Refund sent once you’ve sent it; the family is told.',
} as const

export const SESSION_COPY = {
  rainOut: 'Rain out the whole day',
  cancelRestOfToday: 'Cancel the rest of today',
  moneyOutcome: 'Everyone booked gets a full refund or their package credit back.',
}

export const MONEY_LINE_LABELS = {
  collected: 'Collected',
  refunded: 'Refunded',
  refundedDirect: 'Also refunded directly',
  platformFees: 'Platform fees',
  net: 'Net',
  disputed: 'Disputed',
  paidOutside: 'Paid outside the app',
  sessions: 'Sessions',
  eventDays: 'Camp and match days',
  last30Days: 'Last 30 days',
  downloadCsv: 'Download CSV',
} as const

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export const PHONE_VERIFY_COPY = {
  title: 'Verify your mobile number',
  why: 'Every Vamoverse account has a verified mobile, so coaches and families know who they’re dealing with. We’ll text you a 6-digit code.',
  phoneLabel: 'Mobile number',
  sendCode: 'Text me a code',
  codeSentTo: 'We texted a code to {phone}.',
  codeLabel: '6-digit code',
  confirm: 'Verify',
  resend: 'Send a new code',
  resendIn: 'Send a new code in {seconds}s',
  changeNumber: 'Use a different number',
  textsTitle: 'Texts about your bookings',
  textsWhy: 'Only for things that change your plans: cancellations, moved sessions, spots opening up, payment problems.',
  textsQuestion: 'Can we text you about your bookings?',
  textsYes: 'Yes, text me',
  textsNo: 'No thanks',
  textsLater: 'You can change this any time in Settings. You’ll still get notifications in the app and by email.',
  devHint: 'Development: no text is sent and the code is always 000000.',
} as const

export const BOOKING_COPY = {
  signInToBook: 'Sign in to book. New here? It takes a minute with your mobile number.',
  signInButton: 'Sign in to book',
  confirmBy: 'Confirm by {when}',
} as const

export const RETURN_COPY = {
  paid: 'Payment received',
  cancelled: 'Payment cancelled',
  done: 'All set',
  backToApp: 'You can close this and go back to the Vamoverse app.',
  openApp: 'Open the app',
} as const

export const TIERS = ['red_ball', 'orange_ball', 'green_ball', 'new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced'] as const
export type Tier = (typeof TIERS)[number]
export const JUNIOR_TIERS: readonly Tier[] = ['red_ball', 'orange_ball', 'green_ball']
export const TIER_LABELS: Record<Tier, string> = {
  red_ball: 'Red ball', orange_ball: 'Orange ball', green_ball: 'Green ball', new: 'New to tennis', beginner: 'Beginner',
  advanced_beginner: 'Advanced beginner', intermediate: 'Intermediate', advanced: 'Advanced',
}

export type RatingSystem = 'utr_singles' | 'utr_doubles' | 'ntrp' | 'wtn'
export type RatingSource = 'utr_profile_linked' | 'self_reported'
export const RATING_SYSTEM_LABELS: Record<RatingSystem, string> = { utr_singles: 'UTR', utr_doubles: 'UTR doubles', ntrp: 'NTRP', wtn: 'WTN' }
export const RATING_SOURCE_LABELS: Record<RatingSource, string> = { utr_profile_linked: 'UTR profile linked', self_reported: 'self-reported' }

export function ratingLabel(r: { system: RatingSystem; value: number; source: RatingSource }): string {
  return `${RATING_SYSTEM_LABELS[r.system]} ${r.value} (${RATING_SOURCE_LABELS[r.source]})`
}

export function levelLimitLabel(system: LevelSystem | null, min: number | null, max: number | null, tiers: readonly Tier[] | null): string | null {
  const rating = levelLabel(system, min, max)
  const tierText = tiers?.length ? tiers.map((t) => TIER_LABELS[t]).join(', ') : null
  if (rating && tierText) return `${rating} or ${tierText}`
  return rating ?? tierText
}

export const LEVEL_GATE_COPY = {
  title: 'Your level',
  why: 'Coaches use your rating to put you in the right sessions. Add any rating you have, or pick a level if you don’t have one.',
  playsTennis: 'I play tennis myself',
  noRating: 'I don’t have a rating',
  dontPlay: 'I don’t play (I coach or book for my kids)',
  save: 'Save',
  addForPlayer: 'Add a rating or level to {name}’s profile to book.',
} as const

export const CALENDAR_COPY = {
  title: 'Calendar sync',
  why: 'One private link that keeps your schedule in your calendar: sessions you teach (with who’s booked), camps and matches you host, and your own and your juniors’ bookings and sign-ups.',
  apple: 'Add to Apple Calendar',
  google: 'Add to Google Calendar',
  copy: 'Copy link',
  copied: 'Link copied',
  reset: 'Reset link',
  resetConfirm: 'Make a new link? The old one stops working in every calendar that uses it.',
  googleDelay: 'Google Calendar can take up to a day to show changes. Apple Calendar refreshes more often.',
  private: 'Anyone with this link can see your schedule. Reset it if you shared it by mistake.',
} as const
