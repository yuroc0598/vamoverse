import { formatDateTime } from './time'
import { PAY_METHODS, type CardTiming, type PayMethod } from './pay-methods'
import { processingFeeCents } from './fees'

export const OFFERING_KINDS = ['private', 'semi_private', 'group', 'hitting'] as const
export type OfferingKind = (typeof OFFERING_KINDS)[number]
export type LevelSystem = 'utr' | 'ntrp' | 'wtn'

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100)
}

export const KIND_LABELS: Record<OfferingKind, string> = {
  private: 'Private lesson', semi_private: 'Group lesson', group: 'Group lesson', hitting: 'Paid hitting',
}

export const SELECTABLE_KINDS = ['private', 'group', 'hitting'] as const

export const RATE_LABELS: Record<OfferingKind, string> = {
  private: 'Private lesson', semi_private: 'Group lesson, up to 4 players', group: 'Group lesson', hitting: 'Paid hitting',
}

export const presentedKind = (kind: OfferingKind): 'private' | 'group' | 'hitting' => (kind === 'semi_private' ? 'group' : kind)

export const kindNoun = (kind: OfferingKind): string => (kind === 'hitting' ? 'paid hitting session' : KIND_LABELS[kind].toLowerCase())

export const OFFERING_NOUNS: Record<OfferingKind, string> = { private: 'lesson', semi_private: 'lesson', group: 'lesson', hitting: 'paid hitting session' }

export const PAY_METHOD_LABELS: Record<PayMethod, string> = { card: 'Card', venmo: 'Venmo', zelle: 'Zelle', cash: 'Cash' }

export const CARD_TIMING_LABELS: Record<CardTiming, string> = { at_booking: 'Card when booking', after_session: 'Card after the lesson', day_before: 'Charged the day before each lesson' }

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

export function coachSeatsLabel(seatsTaken: number, capacity: number, waitlist = 0, invited = 0): string {
  capacity = Math.max(capacity, seatsTaken)
  const confirmed = seatsTaken - invited
  const base = invited && !confirmed ? `${seatsTaken} of ${capacity} · not confirmed` : `${confirmed} of ${capacity} booked${invited ? ` · ${invited} not confirmed` : ''}`
  return `${base}${waitlist ? ` · ${waitlist} waiting` : ''}`
}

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
  booking: 'Lesson', package: 'Package', late_cancel_fee: 'Late-cancel fee', no_show_fee: 'No-show fee', event: 'Sign-up',
}

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  confirmed: 'Booked', held: 'Pay to keep your spot', invited: 'Invited: confirm', offered: 'A spot opened: take it', requested: 'Waiting for the coach', waitlisted: 'On the waitlist',
}

export type StatusTone = 'success' | 'warning' | 'muted' | 'error'

export const ROSTER_STATUS_LABELS: Record<string, { label: string; variant: StatusTone }> = {
  confirmed: { label: 'Booked', variant: 'success' }, attended: { label: 'Attended', variant: 'success' },
  held: { label: 'Paying now', variant: 'warning' }, invited: { label: 'Invited · not confirmed yet', variant: 'warning' }, offered: { label: 'Spot offered', variant: 'warning' },
  requested: { label: 'Asking to join', variant: 'warning' }, waitlisted: { label: 'Waitlist', variant: 'muted' },
  no_show: { label: 'Didn’t show up', variant: 'error' }, cancelled: { label: 'Cancelled', variant: 'muted' },
  late_cancelled: { label: 'Cancelled late', variant: 'error' }, declined: { label: 'Declined', variant: 'muted' },
}

export const ROSTER_PAYMENT_LABELS: Record<string, string> = {
  due: 'Not paid', charging: 'Charging card', failed: 'Card didn’t go through', disputed: 'Disputed with their bank', paid: 'Paid', paid_external: 'Paid', credit: 'Prepaid', refunded: 'Refunded', waived: 'No charge', none: '',
}

export function paymentLabel(paymentStatus: string, payMethod: string | null): string {
  if ((paymentStatus === 'paid_external' && (payMethod === 'venmo' || payMethod === 'zelle' || payMethod === 'cash')) || (paymentStatus === 'paid' && payMethod === 'card')) return PAY_COPY.paidWith.replace('{method}', PAY_METHOD_LABELS[payMethod])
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
  cardProcessing: 'Players pay the card fee on top of your price.',
  notPaidHelp: 'When someone pays you cash, Venmo or Zelle, tap Mark paid. We remind them for you the day after, then after 3 and 7 days.',
  allPaid: 'Everyone has paid.',
  notPaidAmount: '{amount} not paid',
  notPaidTitle: 'Not paid yet · {amount}',
  comingUp: 'Coming up · {lessons} · {amount}',
  notPaidTodoOne: '{count} player hasn’t paid yet · {amount}',
  notPaidTodoMany: '{count} players haven’t paid yet · {amount}',
} as const

export const notPaidAmount = (cents: number) => MONEY_COPY.notPaidAmount.replace('{amount}', formatMoney(cents))
export const markPaidConfirm = (name: string, cents: number, what?: string | null) => (what ? PAY_COPY.markPaidConfirmFor.replace('{what}', what) : PAY_COPY.markPaidConfirm).replace('{name}', name).replace('{amount}', formatMoney(cents))

export const lessonWhat = (title: string, startsAt: Date | string, timeZone: string) => `${title} on ${formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })}`

export const studentComingUpTitle = (count: number, cents: number) =>
  (cents > 0 ? STUDENT_COPY.comingUpUnpaid.replace('{amount}', formatMoney(cents)) : STUDENT_COPY.comingUp).replace('{lessons}', `${count} ${count === 1 ? 'lesson' : 'lessons'}`)

export const comingUpTitle = (count: number, cents: number) => MONEY_COPY.comingUp.replace('{lessons}', `${count} ${count === 1 ? 'lesson' : 'lessons'}`).replace('{amount}', formatMoney(cents))

export const notPaidTitle = (cents: number) => MONEY_COPY.notPaidTitle.replace('{amount}', formatMoney(cents))

export const notPaidTodo = (players: number, cents: number) =>
  (players === 1 ? MONEY_COPY.notPaidTodoOne : MONEY_COPY.notPaidTodoMany).replace('{count}', String(players)).replace('{amount}', formatMoney(cents))

export const FEE_COPY = {
  processingFee: 'Card fee',
  feeLine: '+ {fee} card fee',
  noFee: 'No fee',
  price: 'Price',
  total: 'Total',
  paidByPlayers: 'Card fees paid by players',
  notRefunded: 'The card fee isn’t given back.',
  payWithFee: 'Pay {total} ({amount} + {fee} card fee)',
} as const

export const OVERLAP_COPY = {
  removeThem: 'Remove them and publish',
  removeIt: 'Remove it and publish',
  keepBoth: 'Keep both and publish',
  cancel: 'Cancel',
  pickAnother: 'Pick another time.',
  eventOne: 'You have {event} on {date}, {range}.',
  eventMany: 'You have {event} on {dates}.',
  skipOne: 'Skip {date}',
  skipMany: 'Skip these {n} dates',
  pickAnotherButton: 'Pick another time',
  holidays: 'This includes {list}. Skip {them}?',
  skipHolidays: 'Skip them',
  keepHolidays: 'Keep them',
  skipHolidayOne: 'Skip it',
  keepHolidayOne: 'Keep it',
} as const

export const STUDENT_COPY = {
  prepaidTitle: 'Prepaid', prepaidLeft: '{left} of {of} left', prepaidUseBy: 'Use by {date}',
  cancelledBy: 'Cancelled by {name}',
  cancelledByYou: 'Cancelled by you',
  paidWithFee: '{amount} (+ {fee} card fee)',
  notConfirmed: 'Not confirmed',
  campsTitle: 'Camps & tournaments',
  lessonsTitle: 'Lessons coming up',
  notPaidTitle: 'Not paid',
  paidTitle: 'Paid (last 90 days)',
  fateNoShow: 'No-show',
  fateRemoved: 'Removed',
  fateCancelled: 'Cancelled',
  fateToSend: '{amount} to send back',
  fateSent: 'Sent back',
  fateRefunded: 'Refunded {amount}',
  comingUp: 'Coming up · {lessons}',
  comingUpUnpaid: 'Coming up · {lessons} · {amount} not paid yet',
  notPaidYet: '{amount} not paid yet',
  nothingBooked: 'Nothing booked',
  lessons: '{n} lesson|{n} lessons',
  camps: '{n} camp|{n} camps',
  tournaments: '{n} tournament|{n} tournaments',
  comingUpTitle: 'Coming up',
  allPaid: 'All paid',
  came: 'Came',
  missed: 'Didn’t come',
  historyTitle: 'History',
  removeConfirm: '{name} won’t show in your chats and groups. You can still message about lessons already booked. {name} comes back if they book again.',
} as const

export const STUDENT_LABELS = {
  invite: 'Invite to',
  message: 'Message',
  addToGroup: 'Add to group',
  rename: 'Rename',
  delete: 'Delete',
  remove: 'Remove',
  bookFor: 'Book',
  newGroup: 'New group',
} as const

export const CONNECT_COPY = {
  connect: 'Connect',
  pending: 'Pending',
  message: 'Message',
  accept: 'Accept',
  decline: 'Decline',
  accepted: 'Accepted',
  declined: 'Declined',
  requests: 'Requests',
  notConnected: 'Connect with {name} first.',
  verifyPhone: 'Verify your phone number to send a request.',
  self: 'That’s you.',
  already: 'You’re already connected with {name}.',
  theyAsked: '{name} already asked you. Accept it under Requests.',
  requestTitle: '{name} wants to connect',
  requestBody: 'Accept or decline under Requests in Chat.',
  acceptedTitle: '{name} accepted your request',
  acceptedBody: 'You can message each other now.',
  sysConnected: '{a} and {b} are connected',
} as const

export const PHOTO_COPY = {
  add: 'Add photo',
  change: 'Change photo',
  remove: 'Remove photo',
  notImage: 'That file isn’t a photo. Use a JPEG, PNG or WebP.',
  tooBig: 'That photo is too big. Pick one under 10 MB.',
} as const

export const PHOTO_SHEET_COPY = {
  mine: 'Your photo',
  kid: '{name}’s photo',
  kidSeenBy: 'Only {name}’s coaches see it.',
  take: 'Take photo',
  choose: 'Choose photo',
  remove: 'Remove',
  removeMine: 'Remove your photo?',
  removeKid: 'Remove {name}’s photo?',
  saved: 'Photo saved.',
  removed: 'Photo removed.',
  saving: 'Saving…',
} as const

export const CHAT_LIST_COPY = {
  newMenu: 'New',
  newMessage: 'New message',
  back: 'Chat',
  requestsRow: 'Requests ({n})',
  noRequests: 'No requests.',
  search: 'Search',
  all: 'All',
  groups: 'Groups',
  requests: 'Requests',
  requestsCount: 'Requests ({n})',
  past: 'Past',
  people: 'People',
  sent: 'Sent',
  noMessages: 'No messages yet',
  mePrefix: 'Me: ',
  mutedLabel: 'Muted',
  empty: 'No chats yet. Chats start when you book or message a coach.',
  nothingHere: 'Nothing here.',
  more: 'More',
  declined: 'Declined.',
  blocked: 'Blocked.',
  reported: 'Report sent.',
  muted: 'Muted.',
  unmuted: 'Unmuted.',
  hidden: 'Deleted. It comes back if someone writes.',
  invitations: 'Invitations',
  pending: 'Pending',
  pendingDot: 'Unanswered invitations',
  noInvitations: 'No invitations',
  invitationsHint: 'Invitations to connect or join will show here.',
  noPending: 'No pending invitations.',
  deleted: 'Deleted.',
} as const

export const GROUP_NOTIFY_COPY = {
  title: 'Notifications',
  all: 'All',
  mentions: 'Only @mentions',
  updates: 'Updates only',
  mute: 'Mute',
  muted: 'Muted',
  mutedFor: 'Muted · {duration}',
  oneHour: '1 hour',
  eightHours: '8 hours',
  oneWeek: '1 week',
  always: 'Always',
} as const

export const GROUP_DETAILS_COPY = {
  time: 'Time',
  place: 'Place',
  plan: 'Plan',
  description: 'Description',
  noDescription: 'No description',
  announcements: 'Announcements',
  announce: 'Announce',
  noAnnouncements: 'No announcements yet.',
  pinned: 'Pinned',
  announcementLabel: 'Announcement',
  announceMessage: 'Message',
  announcePlaceholder: 'Announcement',
  announceHelper: 'Posts and pins the announcement in Chat.',
  announceBlank: 'Write an announcement first.',
  announced: 'Announced and pinned.',
  pinnedMessage: 'Pinned message',
  backToChat: 'Back to chat',
  nextPin: 'Next pin',
  prevPin: 'Previous pin',
  pinOf: '{i} of {n} ›',
  messageActions: 'Message',
  pin: 'Pin',
  unpin: 'Unpin',
  pinnedDone: 'Pinned.',
  unpinnedDone: 'Unpinned.',
} as const

export const CHAT_TRAY_COPY = {
  invite: 'Invite',
  location: 'Location',
  contact: 'Contact',
  invitePlayers: 'Invite players',
  parent: 'Parent',
  junior: 'Junior',
  continuing: 'Continue',
  send: 'Send',
  shareLocation: 'Shared location',
  shareContact: 'Shared contact',
  openInMaps: 'Open in Maps ›',
  viewPage: 'View page ›',
  noCourts: 'No courts with a map pin yet. Add one in Home courts.',
  noContacts: 'No coaches or adults to share yet.',
} as const

export const THREAD_COPY = {
  more: 'More',
  details: 'Details',
  eventDetails: 'Event details',
  lessonDetails: 'Lesson details',
  settings: 'Chat settings',
  message: 'Message',
  send: 'Send',
  noMessages: 'No messages yet.',
  replyPrivately: 'Reply',
  info: 'Info',
  me: 'Me',
  allDates: 'All dates',
  removeDate: 'Remove this date',
  removeDateConfirm: 'Remove {date} from your chats? Just you — the chat and everyone else stay.',
  dateRemoved: 'Removed.',
} as const

export const threadDetailsLabel = (eventId: string | null): string =>
  eventId ? THREAD_COPY.eventDetails : THREAD_COPY.lessonDetails

export const INVITE_TO_SHEET_COPY = {
  title: 'Invite to',
  send: 'Send',
  sending: 'Sending…',
  sentOne: 'Invite sent.',
  sentMany: '{n} invites sent.',
  skipped: '{name} wasn’t invited: {reason}',
  nothing: 'No groups, camps or tournaments coming up.',
} as const

export const THREAD_INFO_COPY = {
  members: 'Members · {n}',
  you: 'You',
  coach: 'Coach',
  family: 'Family',
  mode: 'Who can send messages',
  modeEveryone: 'Everyone',
  modeOnlyMe: 'Only you',
  blockConfirm: 'Block {name}? They can’t message you, book with you or join your client list.',
  reportConfirm: 'Report {name}? We’ll look at it, and they won’t be able to reach you.',
  leaveConfirm: 'Leave this group?',
  left: 'You left the group.',
  saved: 'Saved.',
  unblocked: 'Unblocked.',
  pinnedDone: 'Pinned to the top.',
  unpinnedDone: 'Unpinned.',
} as const

export const BACK_COPY = {
  back: 'Back',
  lesson: 'Lesson',
  booking: 'Booking',
  camp: 'Camp',
  coach: 'Coach',
  person: 'Person',
} as const

export const PERSON_COPY = {
  notes: 'Private notes',
  notesHint: 'Only you see these.',
  notesSaved: 'Notes saved.',
  save: 'Save',
  paid: 'Paid',
  nothingComingUp: 'Nothing coming up.',
  noHistory: 'No lessons yet.',
  parent: 'parent {name}',
} as const

export const NEW_CHAT_COPY = {
  title: 'New chat',
  search: 'Name or @username',
  coaches: 'Coaches',
  students: 'Your families',
  others: 'Connections',
  nobody: 'No one to message yet. Chats start when you book, join through a link, or accept a request.',
  noMatch: 'No one by that name.',
} as const

export const REQUEST_COPY = {
  wantsToConnect: '{name} wants to connect',
  blockConfirm: 'Block {name}? Neither of you can find or message the other.',
  reportConfirm: 'Report {name}? We’ll look at it, and they won’t be able to reach you.',
  gone: 'This request isn’t waiting any more.',
} as const

export const PLAYERS_COPY = {
  roles: { coach: 'Coach', hitter: 'Paid hitting', both: 'Coach · Paid hitting', player: 'Player' },
  sessions: 'Sessions',
  players: 'Players',
  search: 'Name, @username or phone',
  findVisibility: 'Who can find you',
  visibility: { everyone: 'Everyone', connections: 'Connections only', none: 'No one' },
  city: 'City',
  username: 'Username',
  nearYou: 'Near you',
} as const

// Build 81: Me → Sessions hub (All / I offer / I play; income $ on offer
// rows only; amounts live one tap deeper on the detail screen).
export const SESSIONS_COPY = {
  title: 'Past Sessions',
  all: 'All',
  offer: 'I offer',
  play: 'I play',
  iOffer: 'I OFFER',
  iPlay: 'I PLAY',
  current: 'CURRENT',
  past: 'PAST',
  typeFilter: 'Show: {type}',
  allKids: 'All kids',
  next: 'Next: {when}',
  youEarn: 'You earn',
  youEarned: 'You earned',
  youPay: 'You pay',
  youPaid: 'You paid',
  details: 'Session details',
  date: 'Date',
  time: 'Time',
  location: 'Location',
  nothingYet: 'Nothing yet.',
} as const

export const ME_EDIT_COPY = {
  edit: 'Edit',
  name: 'Name',
  username: 'Username',
  save: 'Save',
  saving: 'Saving…',
  close: 'Close',
  saved: 'Saved.',
  nameNeeded: 'Type your name.',
  editLabel: 'Edit name and username',
  publicLabel: 'Open your public page',
  myPageLabel: 'Open My page',
  findMeDone: {
    everyone: 'Anyone on Vamoverse can find you.',
    connections: 'Only people you’re connected with can find you.',
    none: 'No one can find you. Your chats and bookings keep working.',
  },
} as const

export const ME_WHEN_WHERE_COPY = {
  title: 'When and where',
  calendar: 'Calendar',
  calendarHint: 'Set when you’re available',
  tools: 'Packages, prices and cancel rules',
} as const

export const ME_LISTS_COPY = {
  back: 'Back',
  current: 'Current',
  past: 'Past',
  addLesson: 'Add a lesson',
  addHitting: 'Add paid hitting',
  nothingYet: 'Nothing yet.',
  search: 'Search',
  searchStudents: 'Search students',
  searchPlayers: 'Search players',
  noMatch: 'No matches.',
  noStudentsYet: 'No students yet.',
  noPlayersYet: 'No players yet.',
  nextLesson: 'Next: {when}',
  lastLesson: 'Last lesson: {date}',
  parent: 'parent {name}',
  students: 'Students',
  players: 'Players',
  allTypes: 'All',
  kindPrivate: 'Private',
  kindGroup: 'Groups',
  kindCamp: 'Camps',
  kindHitting: 'Hitting',
} as const

export const INVITE_PAGE_COPY = {
  title: 'Invite',
  share: 'Share',
  qr: 'QR code for your invite link',
  byPhone: 'Invite by phone',
  phone: 'Phone number',
  addAnother: 'Add another',
  send: 'Send',
  sending: 'Sending…',
  notJoined: 'Not joined yet · {n}',
  invitedToday: 'Invited today',
  invitedOn: 'Invited {date}',
  resend: 'Resend',
  remove: 'Remove',
  textInvite: 'Text invite',
  textInviteFootnote: 'They get a text with your page link and show under Not joined yet.',
} as const

export const REMOVE_KID_COPY = {
  confirm: 'Remove {name}? Past lessons stay with {name}’s coaches.',
  remove: 'Remove',
  removed: '{name} removed.',
  ok: 'OK',
} as const

export const MY_PAGE_COPY = {
  title: 'My page',
  edit: 'Edit',
  about: 'About you',
  startCoaching: 'Start coaching',
  rolePlayer: 'Player',
  roleParent: 'Parent',
} as const

export const PUBLIC_EDIT_COPY = {
  title: 'Edit page',
  edit: 'Edit',
  bio: 'Bio',
  where: 'Where you teach',
  courts: 'Courts',
  certifications: 'Certifications',
  saved: 'Saved. Your page is updated.',
  save: 'Save',
  saving: 'Saving…',
  visibility: 'Show on your page',
  showCredentials: 'Credentials',
  showUpcoming: 'Upcoming · open spots',
  sectionOff: 'Off: not shown on your page.',
  hiddenSessions: 'Hidden sessions',
  hiddenNote: 'Hidden from your page. It stays on the calendar.',
  unhide: 'Show again',
  noHidden: 'Nothing hidden.',
  whereTeachSelf: 'Where I teach',
  whereTeachOther: 'Where {coach} teaches',
} as const

export const PRICE_SHEET_COPY = {
  price: 'Price',
  length: 'Length',
  minutes: '{n} min',
  freeCancel: 'Free to cancel until',
  lateCancel: 'Late cancel',
  noShow: 'No-show',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Saved. New bookings use this.',
  allDetails: 'All details',
  private: 'Private lesson',
  semiPrivate: RATE_LABELS.semi_private,
  group: 'Group lesson',
  hitting: 'Paid hitting',
} as const

export const SESSION_MINE_COPY = {
  booked: 'You’re booked',
  invited: 'You’re invited',
  waitlisted: 'You’re on the waitlist',
  requested: 'Waiting for the coach’s OK',
} as const

export const SESSION_CHILD_COPY = {
  booked: '{name} booked',
} as const

export const EVENT_MINE_COPY = {
  signedUp: 'You’re signed up',
  waitlisted: 'You’re on the waitlist',
  invited: 'You’re invited',
} as const

export const KID_COPY = {
  cantRemoveTitle: 'Can’t remove {name} yet',
  hasUpcomingOne: '{name} has 1 booking coming up. Cancel it first.',
  hasUpcomingMany: '{name} has {n} bookings coming up. Cancel them first.',
  settling: 'Payments for lessons that just ended go through within a few hours.',
} as const

export const USERNAME_COPY = {
  invalid: 'Use 3 to 20 letters, numbers, dots or underscores.',
  taken: '@{username} is taken. Try another.',
  reserved: 'That username isn’t available. Try another.',
} as const

export const FIND_CARD_COPY = {
  from: 'from {price}',
  nextOpen: 'Next open: {when}',
  spotsLeft: '{n} spot left|{n} spots left',
  fullWaitlist: 'Full · waitlist',
  kidsOnly: 'Kids only',
  needsOk: '{coach} will need to OK it',
  coach: 'Coach',
  hitter: 'Paid hitting',
  both: 'Coach · Paid hitting',
  book: 'Book',
  paidHitting: 'Paid hitting',
  groupSmall: 'Group, up to 4 players',
  what: { private: 'Private', semi_private: 'Group', group: 'Group', hitting: 'Paid hitting', camp: 'Camp', tournament: 'Tournament' },
  free: 'Free',
  types: {
    tournament: 'Tournament', camp: 'Camp · {days}', campPlain: 'Camp', hitting: 'Paid hitting · 1 player', private: 'Private lesson · 1 player',
    group: 'Group lesson{weekly} · {size}', weekly: ' · weekly', two: '2 players', upTo: 'up to {n} players', days: '{n} day|{n} days',
  },
} as const

export const INVITE_TO_COPY = {
  title: '{coach} invited {who} to {what}',
  body: 'Tap to see it and sign up.',
  already: 'Already signed up',
  today: 'Already invited today',
  and: ' and ',
} as const

function countText(forms: string, n: number): string {
  const [one, many] = forms.split('|')
  return (n === 1 ? one : many ?? one).replace('{n}', String(n))
}

export function upcomingText(c: { lessons: number; camps: number; tournaments: number }): string {
  const parts = [
    c.lessons ? countText(STUDENT_COPY.lessons, c.lessons) : null,
    c.camps ? countText(STUDENT_COPY.camps, c.camps) : null,
    c.tournaments ? countText(STUDENT_COPY.tournaments, c.tournaments) : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : STUDENT_COPY.nothingBooked
}

export const CHAT_UPDATE_KINDS = [
  'booking_confirmed', 'booking_moved', 'booking_cancelled', 'invite', 'payment_remind', 'payment_sent', 'payment_received', 'dispute', 'refund', 'waitlist',
  'lesson_moved', 'court_changed', 'lesson_cancelled', 'camp_day_cancelled', 'camp_day_plan',
] as const
export type ChatUpdateKind = (typeof CHAT_UPDATE_KINDS)[number]
export type ChatUpdateActor = 'coach' | 'family' | 'system'

export interface ChatUpdateLine { text: string; self?: string }

export interface ChatUpdateCopy {
  scope: 'direct' | 'group'
  title: string
  actors: readonly ChatUpdateActor[]
  required: readonly string[]
  optional?: Readonly<Record<string, string>>
  coach: ChatUpdateLine | null
  others: ChatUpdateLine | null
}

export const CHAT_UPDATE_COPY: Record<ChatUpdateKind, ChatUpdateCopy> = {
  booking_confirmed: { scope: 'direct', title: 'Booking confirmed', actors: ['coach', 'family', 'system'], required: ['family', 'item', 'coach', 'when'],
    coach: { text: '{family} booked {item} for {when}.' }, others: { text: '{item} with {coach} is booked for {when}.', self: 'You booked {item} with {coach} for {when}.' } },
  booking_moved: { scope: 'direct', title: 'Lesson moved', actors: ['coach'], required: ['item', 'coach', 'from', 'to', 'day', 'mine'], optional: { headline: '', date: '' },
    coach: { text: '{coach} moved {item} from {from} to {to} on {day}.', self: 'You moved {item} from {from} to {to} on {day}.' }, others: { text: '{coach} moved {mine} from {from} to {to}{date}.' } },
  booking_cancelled: { scope: 'direct', title: 'Lesson cancelled', actors: ['coach'], required: ['item', 'coach', 'when', 'mine'],
    coach: { text: '{coach} cancelled {item} on {when}.', self: 'You cancelled {item} on {when}.' }, others: { text: '{coach} cancelled {mine} on {when}.' } },
  invite: { scope: 'direct', title: 'Invite', actors: ['coach'], required: ['family', 'item', 'coach', 'who'], optional: { headline: '', state: '' },
    coach: { text: '{coach} invited {family} to {item}.', self: 'You invited {family} to {item}.' }, others: { text: '{coach} invited {who} to {item}.' } },
  payment_remind: { scope: 'direct', title: 'Payment', actors: ['coach'], required: ['family', 'item', 'coach', 'amount'],
    coach: { text: '{coach} reminded {family} to pay {amount} for {item}.', self: 'You reminded {family} to pay {amount} for {item}.' }, others: { text: '{coach} reminded you to pay {amount} for {item}.' } },
  payment_sent: { scope: 'direct', title: 'Payment', actors: ['family'], required: ['family', 'item', 'amount', 'method', 'coach'],
    coach: { text: '{family} says they sent {amount} by {method} for {item}.' },
    others: { text: 'You sent {amount} · waiting for {coach}.', self: 'You sent {amount} · waiting for {coach}.' } },
  payment_received: { scope: 'direct', title: 'Payment', actors: ['coach'], required: ['family', 'item', 'amount', 'coach'],
    coach: { text: '{family} says they paid {amount} outside the app.', self: 'You marked it received.' },
    others: null },
  dispute: { scope: 'direct', title: 'Payment', actors: ['coach'], required: ['family', 'item', 'coach', 'amount'],
    coach: { text: '{coach} hasn’t received {amount} for {item}.', self: 'You haven’t received {amount} for {item}.' }, others: null },
  refund: { scope: 'direct', title: 'Refund sent', actors: ['coach'], required: ['family', 'item', 'amount', 'coach'],
    coach: { text: '{coach} sent {family} a {amount} refund for {item}.', self: 'You sent {family} a {amount} refund for {item}.' },
    others: { text: '{coach} sent you a {amount} refund for {item}.' } },
  waitlist: { scope: 'direct', title: 'Waitlist', actors: ['system'], required: ['family', 'position', 'item'],
    coach: { text: '{family} is #{position} on the waitlist for {item}.' },
    others: { text: 'You’re #{position} on the waitlist for {item}.', self: 'You’re #{position} on the waitlist for {item}.' } },
  lesson_moved: { scope: 'group', title: 'Lesson moved', actors: ['coach'], required: ['coach', 'title', 'day', 'from', 'to'],
    coach: { text: '{coach} moved {day}’s {title} from {from} to {to}.', self: 'You moved {day}’s {title} from {from} to {to}.' }, others: { text: '{coach} moved {day}’s {title} from {from} to {to}.' } },
  court_changed: { scope: 'group', title: 'Court changed', actors: ['coach'], required: ['coach', 'title', 'day', 'court', 'place'],
    coach: { text: '{coach} moved {day}’s {title} to {court} at {place}.', self: 'You moved {day}’s {title} to {court} at {place}.' }, others: { text: '{coach} moved {day}’s {title} to {court} at {place}.' } },
  lesson_cancelled: { scope: 'group', title: 'Lesson cancelled', actors: ['coach'], required: ['coach', 'title', 'day'],
    coach: { text: '{coach} cancelled {day}’s {title}.', self: 'You cancelled {day}’s {title}.' }, others: { text: '{coach} cancelled {day}’s {title}.' } },
  camp_day_cancelled: { scope: 'group', title: 'Camp cancelled', actors: ['coach'], required: ['coach', 'title', 'day'],
    coach: { text: '{coach} cancelled {day}’s {title}. Refunds go out as shown.', self: 'You cancelled {day}’s {title}. Refunds go out as shown.' }, others: { text: '{coach} cancelled {day}’s {title}. Refunds go out as shown.' } },
  camp_day_plan: { scope: 'group', title: 'Day plan', actors: ['coach'], required: ['coach', 'title', 'day', 'text'],
    coach: { text: '{coach} posted {day}’s plan: {text}.', self: 'You posted {day}’s plan: {text}.' }, others: { text: '{coach} posted {day}’s plan: {text}.' } },
}

export const CHAT_UPDATE_ACTIONS: Partial<Record<ChatUpdateKind, { label: string; path: string }>> = {
  payment_remind: { label: 'View payment', path: '/money' },
  payment_sent: { label: 'View payment', path: '/money' },
  payment_received: { label: 'View payment', path: '/money' },
  refund: { label: 'View refund', path: '/money' },
  invite: { label: 'View invite', path: '/crew' },
  booking_confirmed: { label: 'View booking', path: '/sessions' },
  booking_moved: { label: 'View booking', path: '/sessions' },
  booking_cancelled: { label: 'View booking', path: '/sessions' },
  waitlist: { label: 'View lesson', path: '/sessions' },
  lesson_moved: { label: 'View lesson', path: '/sessions' },
  lesson_cancelled: { label: 'View lesson', path: '/sessions' },
  court_changed: { label: 'View lesson', path: '/sessions' },
  camp_day_cancelled: { label: 'View day', path: '/events' },
  camp_day_plan: { label: 'Day plan', path: '/events' },
}

export const CHAT_UPDATE_SECOND_ACTIONS: Partial<Record<ChatUpdateKind, { label: string; path: string }>> = {
  payment_sent: { label: 'Check payment', path: '/money' },
}

export const CHAT_UPDATE_GROUP_FORBIDDEN = ['kid', 'family', 'amount', 'method', 'item'] as const

export const MESSAGE_COPY = {
  removedStudent: 'You can message {coach} again once you book with them.',
  removedByCoach: '{name} isn’t on your client list anymore.',
  youBlocked: 'You blocked {name}. You can’t message, book or invite each other.',
  cantMessage: 'You can’t message {name}.',
  cantBook: 'You can’t book {name}.',
  pairBlocked: 'This isn’t available right now.',
  announcement: 'Only {coach} can post here. Your reply goes to them privately.',
  leaveBooked: 'You can leave once you’re not booked in it.',
  memberNoName: 'Member',
  kids: '{n} kid|{n} kids',
  players: '{n} player|{n} players',
  listAnd: ' and ',
  needsInvite: 'Ask the coach for their invite link.',
  rejoin: 'Book with {coach} to start again.',
  ownPage: 'That’s you.',
  fromIn: '{name} in {title}',
  from: 'Message from {name}',
  cantLeave: 'You can’t leave this chat.',
  cantHide: 'You can mute this group instead.',
  deletedAccount: 'Deleted account',
  requestNotPending: 'That request has already been answered.',
  requestNotHitting: 'Only a paid hitting request can be messaged from here.',
  noReachableAdult: 'There is no adult to message for this request.',
  archivedChat: 'This chat is from a past date, so it’s read-only.',
  requestBlocked: 'You can’t message this person.',
  mentionInvalid: 'That person can’t be mentioned.',
  onlyGroups: 'Only group chats can be switched.',
  oneToOneOnly: 'You can do this from a 1:1 chat.',
  reportGroupNotGroup: 'You can report a group from a group chat.',
  reportGroupAdmin: 'Group admins can’t report their own group.',
  sysBooked: '{who} booked {what} with {coach} for {when}',
  sysJoined: '{who} joined through {coach}’s link',
  sysWhat: { private: 'a private lesson', hitting: 'a paid hitting session' },
} as const

export const CHAT_LABELS = {
  members: 'Members',
  mute: 'Mute',
  unmute: 'Unmute',
  leave: 'Leave',
  bookThemIn: 'Book',
  block: 'Block',
  unblock: 'Unblock',
  report: 'Report',
  reply: 'Reply',
  accept: 'Accept',
  decline: 'Can’t go',
  view: 'View',
  announcement: 'Announcement',
  chat: 'Group chat',
  showName: 'Show your name and photo in this group',
  read: 'Read',
  unread: 'Unread',
  delete: 'Delete',
  pinTop: 'Pin to top',
  moveUp: 'Move up',
  moveDown: 'Move down',
  unpin: 'Unpin',
} as const

export const OFFERING_COPY = {
  onlyForStudent: 'Only {name} can see this lesson',
} as const

export const PHONE_INVITE_COPY = {
  text: '{hi}, it’s {coach}. I set up a lesson for you on Vamoverse. Join with this number to accept it: {link}',
  hi: 'Hi {first}',
  hiNoName: 'Hi',
  yourCoach: 'your coach',
  onlyFor: 'Only {name} ({phone}) can see this lesson.',
  published: 'Published. {name} gets it at {phone}. You can also share your invite link with them.',
  noticeTitle: '{coach} set up a lesson for you',
  noticeBody: 'Connect to see it and accept.',
  joinText: '{hi}, it’s {coach}. Join me on Vamoverse with this number: {link}',
  joinNoticeTitle: '{coach} invited you to connect',
  joinNoticeBody: 'Connect to book and message.',
  eventText: '{hi}, it’s {coach}. I’m holding a camp spot for you on Vamoverse. Join with this number to sign up: {link}',
  eventNoticeTitle: '{coach} invited you to a camp',
  eventNoticeBody: 'Connect to see it and sign up.',
  sent: 'Invite sent by text.',
  sentMany: 'Invites sent by text.',
  sentSome: '{n} sent by text. The rest are under Not joined yet; you can text them tomorrow.',
  sentNone: 'You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow.',
  badPhone: 'Check the number for {name}.',
  badPhoneNoName: 'Check that number.',
} as const

export const SERIES_GAP_COPY = {
  cancelled: '{date} · cancelled',
  skipped: '{date} · skipped',
  skippedEvent: '{date} · skipped · {event} that day',
  skippedHoliday: '{date} · skipped · holiday',
  removed: '{date} · removed · no one was booked',
  addBack: 'Add it back',
  added: 'Added {date} back.',
  already: 'There’s already a lesson that day.',
  stopped: 'This series is stopped.',
  stoppedSeats: 'Series stopped · no new bookings',
  stoppedBooked: '{names} booked · series stopped, no new bookings',
} as const

export const CANCEL_SIGNUP_COPY = {
  familyTitle: 'You cancelled {whose} {title} sign-up.',
  familyCard: '{amount} is going back to your card.',
  coachTitle: '{payer} cancelled {kid}’s {title} sign-up',
  coachTitleSelf: '{payer} cancelled their {title} sign-up',
  coachCard: '{amount} refunded to {payer}’s card.',
} as const

export const EVENT_COUNTS_COPY = {
  signedUp: '{n} signed up',
  paying: '{n} paying now',
  waiting: '{n} waiting',
  notPaid: '{amount} not paid yet',
} as const

export const TODO_COPY = {
  title: 'To do · {n}',
  answer: 'Answer',
  check: 'Check',
  admit: 'Admit',
  claimFor: '{said} for {whose}{title}',
  claimAsk: '{payer} says they paid {amount} by {method} for {whose}{title}.',
  waiting: '{name} is waiting for {title}',
  notPaid: '{name} hasn’t paid for {date} · {amount}',
  sendBack: 'Send {name} {amount} back {method}',
} as const

export const ME_COPY = {
  you: 'You',
  family: 'Family',
  moneyGroup: 'Money',
  coaching: 'Coaching',
  settings: 'Settings',
  addRating: 'Add your rating',
  addKidRating: 'Add {name}’s rating',
  publicPage: 'Public page',
  share: 'Share',
  shareText: 'Book a lesson on Vamoverse: {url}',
  addChild: 'Add your child',
  money: 'Money',
  toPay: 'To pay {amount}',
  earned: '{amount} in the last 30 days',
  setUpPay: 'Set up how you get paid',
  nothingToPay: 'Nothing to pay',
  lessons: 'Lessons',
  hitting: 'Paid hitting',
  sessions: 'Sessions',
  students: 'Students · {n}',
  players: 'Players · {n}',
  packages: 'Packages',
  prices: 'Prices',
  cancelRules: 'Cancellation rules',
  homeCourts: 'Home courts',
  coachGap: 'Time between lessons',
  startCoaching: 'Start coaching',
  notifications: 'Notifications',
  calendarSync: 'Calendar sync',
  account: 'Account',
  signOut: 'Sign out',
  deleteAccount: 'Delete account',
} as const

export const MOBILE_CHANGE_COPY = {
  title: 'Change mobile number',
  current: 'Current mobile',
  intro: 'Your new number is verified before it replaces your current one.',
  newNumber: 'New mobile number',
  currentPassword: 'Current password',
  send: 'Send code',
  sendNew: 'Send new code',
  requesting: 'Requesting code…',
  verifyTitle: 'Verify mobile number',
  verifySubtitle: 'Enter the code for {number}.',
  codeLabel: 'Verification code',
  codePlaceholder: '6-digit code',
  verify: 'Verify number',
  resend: 'Resend code',
  edit: 'Edit number',
  success: 'Your mobile number was updated.',
  invalidNumber: 'Enter a valid mobile number with area code.',
  wrongPassword: 'That current password didn’t match.',
  wrongCode: 'That code didn\'t match.',
  expired: 'Code expired.',
  wait: 'Try again later',
  requested: 'Code requested.',
  unknownStart: 'We couldn\'t confirm that. Try again.',
  tryAgain: 'Try again',
  signInAgain: 'Sign in again to continue.',
  signInAction: 'Sign in again',
  unknown: 'Couldn\'t confirm the change.',
  changed: 'Your mobile number changed.',
  checkProfile: 'Check Profile',
  backProfile: 'Profile',
} as const

export const PROFILE_COPY = {
  title: 'Profile',
  name: 'Name',
  username: '@username',
  usernameLabel: 'Username',
  phone: 'Mobile',
  city: 'City',
  rating: 'Rating',
  email: 'Email',
  emailHint: 'Optional. Only for receipts and updates. You still sign in with your phone.',
  photo: 'Photo',
  addRating: 'Add rating',
  addChild: 'Add your child',
  none: 'Not set',
} as const

export const SETTINGS_PAGE_COPY = {
  title: 'Settings',
  account: 'Account',
  profile: 'Profile',
  password: 'Password',
  general: 'General',
  terms: 'Terms',
  privacy: 'Privacy',
  newGroupName: 'Show your name and photo in new groups',
  termsPrivacy: 'Terms & privacy',
  helpHeading: 'Help',
  help: 'Help & support',
} as const

export const CONNECTOR_COPY = {
  connectAgent: 'Connect an AI agent',
  title: 'Connected agents',
  addTitle: 'Add an agent',
  readOnly: 'Read only',
  readAndChange: 'Read and change',
  readDesc: 'Sees your schedule and bookings.',
  writeDesc: 'Books, moves, and cancels for you.',
  lastUsedNever: 'Not used yet',
  waitingToConnect: 'Waiting to connect — finish sign-in in the agent app',
  disconnect: 'Disconnect',
  disconnectedTitle: '{name} disconnected',
  disconnectedBody: 'Access revoked — {name} can no longer reach your account.',
  levelLabel: 'Level',
  allowTitle: 'Allow access?',
  allowApprove: 'Allow',
  allowDeny: 'Don’t allow',
  allowUnknownLevel: 'Unknown access level. Start again from your agent app.',
  allowSubtitle: '{name} wants access to your Vamoverse account.',
  allowSentTo: 'After you allow, you’ll be sent to {host}.',
  unverifiedApp: 'Unverified app: not made by Vamoverse, Anthropic or OpenAI.',
  roleSee: {
    coach: 'See your calendar, students and messages',
    parent: 'See your children’s lessons, payments and messages',
    player: 'See your lessons and what you owe',
    hitter: 'See your hitting sessions and messages',
  } as Record<string, string>,
  roleAct: {
    coach: 'Create and move lessons, add or block times',
    parent: 'Book and cancel your children’s lessons',
    player: 'Book and cancel your lessons',
    hitter: 'Set your hitting hours and block time',
  } as Record<string, string>,
  sendMessages: 'Send messages for you',
} as const

export const HELP_COPY = {
  title: 'Help & support',
  topics: [
    { title: 'Bookings', text: 'Find lessons on Calendar. Open a lesson for changes and cancellations.' },
    { title: 'Payments', text: 'Find money paid and received in Me → Money.' },
  ],
  contactTitle: 'Contact us',
  contactLine: 'Support email is not configured in this draft.',
} as const

export const ME_TABS_COPY = {
  calendar: 'Calendar',
  chat: 'Chat',
  find: 'Find',
  me: 'Me',
  lesson: 'Lesson',
  camp: 'Camp',
  emailHint: 'Add an email to get emails.',
  emailRequired: 'Add an email first.',
  badTimeZone: 'That time zone isn’t one we know.',
} as const

export const ATTENDANCE_COPY = {
  notStarted: 'It hasn’t started yet.',
  done: 'Marked {n} as there.',
  nobody: 'No one was booked.',
  already: 'Everyone was already marked.',
} as const

export const TODO_THREAD_COPY = {
  invited: '{coach} invited {who} to {title}',
  offer: 'A spot opened in {title}',
  confirmBy: 'confirm by {time}',
  moved: '{whose} lesson moved',
  movedGroup: '{whose} group moved',
  your: 'Your',
  pay: 'Pay for {what}',
  check: 'Check {payer}’s payment',
  claim: 'Check {payer}’s {amount} {method}',
  request: '{name} asked to join {title}',
  waiting: '{name} is waiting for a spot in {title}',
  attendance: 'Record {title} attendance',
  empty: 'No tasks yet',
  donePrefix: 'Done',
  pendingReminder: 'Reminder sent to {name} · still waiting',
  declinedInvite: 'Declined the invite from {coach}',
  acceptedInvite: 'Accepted the lesson with {coach}',
  confirmedMove: 'Confirmed the new time',
  confirmedPayment: 'Confirmed {amount} from {payer}',
  confirmedPaymentNoAmount: 'Confirmed the payment from {payer}',
  letIn: 'Let {name} in',
  declinedRequest: 'Declined {name}’s request',
  attendanceAll: 'Saved attendance · everyone came',
  attendanceSaved: 'Saved attendance',
} as const

export const TODO_WEB_COPY = {
  title: 'To do',
  open: 'Open',
  done: 'Done',
  caughtUp: 'You’re all caught up.',
  noneDone: 'No completed items yet.',
  pinned: 'Pinned',
  back: 'Back',
  unavailable: 'This item is unavailable.',
  openCount: '{n} open to-dos',
  completesWithAction: 'Completes when its action is finished',
  doneLabel: 'Done',
  resultPrefix: 'Done · ',
  detailsTitle: 'To do details',
} as const

export const TODO_LIST_COPY = {
  invited: '{coach} invited {who} to {title} on {when}.',
  invitedSeries: '{coach} invited {who} to {lessons} · {days} from {date}',
  weekly: 'weekly {lessons}',
  everyWeeks: '{lessons} every {n} weeks',
  declineSeries: 'Decline all {n} lessons?',
  offered: 'A spot opened in {title} on {when}. Confirm by {time}.',
  pay: 'You need to pay {amount} for {what}.',
  payTo: 'You need to pay {coach} {amount} for {what}.',
  payFee: 'You need to pay {amount} {fee} for {what}.',
  payFeeTo: 'You need to pay {coach} {amount} {fee} for {what}.',
  payOn: '{what} on {date}',
  payAmount: 'Pay {amount}',
  moved: '{coach} moved {item} to {when}.',
  movedCourt: '{coach} moved {item} to {court}.',
  my: 'your',
  theirs: 'the',
  noShowFee: 'no-show fee',
  lateFee: 'late cancel fee',
  cardFailed: 'Card didn’t go through',
  request: '{name} asked to join {title} on {when}.',
  waiting: '{name} is waiting for a spot in {title} on {when}.',
  admit: 'Admit',
  attendance: 'Attendance for {title} isn\'t marked yet.',
  everyoneCame: 'Everyone came',
  your: 'your',
  kids: '{kid}’s',
  you: 'you',
  ok: 'OK',
  cantGo: 'Can’t make it',
  accept: 'Accept',
  decline: 'Decline',
  confirm: 'Confirm',
  pay_: 'Pay',
  gotIt: 'Got it',
  remind: 'Remind',
  message: 'Message',
  letIn: 'Let in',
  allCame: 'All came',
  attendanceButton: 'Attendance',
  open: 'Open',
  declineInvite: 'Decline this invite?',
  declineRequest: 'Turn down {name}?',
} as const

export const SERIES_MOVE_COPY = {
  weeklyTitle: 'are now on {days} at {time}.',
  onceTitle: 'moved to {when}.',
  newDates: 'New dates: {dates}.',
  cancelledOne: '{date} is cancelled.',
  cancelledMany: '{dates} are cancelled.',
  cantMake: 'Can’t make it? Cancel free from your booking.',
  placeTitle: '{whose} {lessons} with {coach} are now at {place}.',
  placeFrom: 'From {date}.',
  noPlace: 'a place your coach will confirm',
  duration: 'Each lesson is now {n} minutes.',
  methodGoneTitle: '{title}: new ways to pay',
  methodGoneBody: '{coach} no longer takes {methods}, so pay {how}.',
  methodGoneNone: '{coach} no longer takes {methods}. Ask {coach} how to pay.',
} as const

export const OFFERING_FACT_COPY = {
  private: 'Private',
  groupLesson: 'Group lesson',
  juniors: 'Juniors',
  weekly: 'weekly',
  everyOtherWeek: 'every other week',
  everyNWeeks: 'every {n} weeks',
  twoPlayers: '2 players',
  upTo: 'up to {n} players',
  minutes: '{n} min',
  perPlayer: '{price} per player',
} as const

export const CANCEL_RULE_COPY = {
  free: 'Free to cancel.',
  freeUntil: 'Free to cancel until {when}.',
  charges: 'It’s less than {hours} away. {coach} charges {amount} for that.',
  package: 'It’s less than {hours} away, so it uses one lesson from your package.',
  noCharge: 'It’s less than {hours} away, but {coach} doesn’t charge for that.',
  nothingDue: 'No charge.',
  cardBack: 'You get {back} back of {paid}.',
  allBack: 'You get {back} back.',
  withdrawFree: 'Withdrawing is free.',
  coachFull: 'They get everything back.',
  cardBackFeeKept: 'You get {back} back of {paid}; the {fee} card fee is kept.',
  sendsBack: '{coach} sends you {back} back of {paid}.',
  nothingBack: 'Nothing comes back of the {paid} you paid.',
  nothingCharged: 'Cancelled. Nothing was charged.',
} as const

export const PICK_TIME_COPY = {
  askCoach: 'Message {coach}',
  draft: 'Hi {coach}, {who} can’t make {when}. Could we find another time?',
  until: 'You can switch until {when}.',
  tooLate: 'It’s too close to the lesson to switch now. Message {coach} to find another time.',
  notBooked: 'Only a booked lesson can move to another time.',
  gone: 'That time isn’t open any more. Pick another one.',
  spots: '{n} {spots} left',
  alreadyThere: 'You’re already booked at that time.',
  done: 'Moved to {when}. {coach} has been told.',
  coachTitle: '{name} moved to {when}',
  coachBody: 'From {title}, {when}.',
  groupCoachOnly: 'Only the coach can move a group lesson. Message {coach} to find another time.',
  wrongClass: 'That time is a different class. Pick another {title} time.',
} as const

export const MOVE_COPY = {
  reminderTitle: 'Reminder: {title} is now {when}',
  reminderBody: 'Tap OK, or cancel free any time before it starts.',
  okDone: 'Thanks. See you then.',
  ask: '{coach} moved this to {when}.',
  askFrom: '{coach} moved {whose} {title} from {from} to {to}.',
  courtAsk: '{coach} moved {whose} {title} to {court}.',
  courtAlso: 'New court: {court}.',
  courtTitle: '{title}: new court',
  tapToAnswer: 'Tap to answer.',
  movedTitle: '{title} moved',
  okLabel: 'OK',
  cantLabel: 'Can’t go',
  nothingToAnswer: 'There’s no change to answer here.',
  needPreview: 'People are booked, so check who will be told first.',
  willBeTold: '{names} will be told. They can cancel free until it starts.',
  paidByCard: '{names} paid by card. They get a full refund only if they cancel.',
  cantMove: '{dates} can’t move, so {they} cancelled and everyone booked is told.',
  noOneBooked: 'No one is booked, so no one needs to be told.',
} as const

export const STOP_SERIES_COPY = {
  title: 'Stop {series}?',
  titlePlain: 'Stop this series?',
  bodyBookedOne: '1 {lessons} is booked ({list}).',
  bodyBookedMany: '{count} {lessons} are booked ({list}).',
  invitesOne: '1 invitation {who} hasn’t confirmed yet will be withdrawn.',
  invitesMany: '{count} invitations {who} hasn’t confirmed yet will be withdrawn.',
  askOne: 'Cancel it too, or keep it?',
  askMany: 'Cancel them too, or keep them?',
  askInvites: 'Withdraw them and stop?',
  withdrawStop: 'Withdraw them and stop',
  noticeInviteOne: 'The invitation for {when} is withdrawn.',
  noticeInvitesMany: 'The {count} invitations for {when} are withdrawn.',
  noticeStaysOne: '{whose} {when} lesson stays booked.',
  noticeStaysMany: '{whose} lessons on {when} stay booked.',
  noticeTitle: '{series} with {coach} has stopped.',
  noticeOne: '{whose} lesson on {when} is cancelled.',
  noticeMany: '{whose} lessons on {when} are cancelled.',
  noticeNothing: 'Nothing was paid, so there’s nothing to refund.',
  noticePackage: 'The lessons go back on your package.',
  bodyEmpty: 'Future {lessons} come off your schedule.',
  cancelAll: 'Cancel all {count} and stop',
  cancelOne: 'Cancel it and stop',
  keep: 'Stop, keep the booked ones',
  keepOne: 'Stop, keep the booked one',
  stop: 'Stop',
  back: 'Back',
  doneCancelled: 'Stopped. {count} {lessons} cancelled; {who} {was} told.',
  doneKept: 'Stopped. {count} booked {lessons} stay on your schedule.',
  doneKeptOne: 'Stopped. 1 booked {lessons} stays on your schedule.',
  done: 'Stopped.',
  families: '{count} families',
} as const

export const SERIES_STATUS_COPY = {
  removeEmpty: 'Remove the {n} empty {dates}',
  removeEmptyOne: 'Remove the empty date',
  removeEmptyOneConfirm: 'Remove the date no one is booked for? It comes off your schedule.',
  removeEmptyConfirm: 'Remove the {n} {dates} no one is booked for? They come off your schedule.',
  removedEmpty: 'Removed {n} empty {dates}.',
  notConfirmed: '{name} · not confirmed',
  someConfirmed: '{name} · {confirmed} of {total} confirmed',
  allConfirmed: '{name} · {total} booked',
  booked: '{name} · booked',
  invited: 'Invitation sent to {who} · not confirmed yet',
  upcoming: '{total} {lessons}',
  capacityFloor: '{n} players are booked on {date}; the limit can’t go below {n}.',
} as const

export const TOLD_COPY = {
  addedSeriesNotice: '{coach} added {who} to {n} {lessons} ({days}, {range})',
  published: 'Published.',
  publishedInvitedAll: 'Published. {who} was invited to all {n} {lessons}.',
  publishedInvitedOne: 'Published. {who} was invited.',
  added: 'Added {name}.',
  addedTo: 'Added {name} to {n} {lessons}.',
  needsConfirm: '{who} needs to confirm.',
  saved: 'Saved.',
  savedToldTime: 'Saved. {who} {was} told about the new time.',
  savedTold: 'Saved. {who} {was} told.',
  families: '{n} families',
} as const

export function toldWho(names: string[]): { who: string; was: string } {
  return { who: names.length > 2 ? TOLD_COPY.families.replace('{n}', String(names.length)) : nameList(names), was: names.length === 1 ? 'was' : 'were' }
}

export const OFFERING_REPEAT_LABELS ={ once: 'One time', weekly: 'Every week', biweekly: 'Every 2 weeks' } as const
export const OFFERING_SLOTS_LABEL = 'Players pick a time'

export const INVITE_COPY = {
  declinedAll: '{name} declined all {n} lessons',
  howPay: 'How will you pay?',
  waitingOne: '1 more lesson is waiting for you to confirm',
  waitingMany: '{n} more lessons are waiting for you to confirm',
  openNext: 'Confirm the next lesson',
  booked: '{n} lessons booked · {days}, {range} · {price} each.',
  bookedCancelled: '({dates} cancelled)',
  payBefore: 'Pay {coach} {how} before each lesson.',
  cardAfter: 'Your card is charged after each lesson.',
  confirmedMany: '{name} confirmed {n} {lessons} ({days}, {range}){paying}.',
  payAnotherWay: 'Pay another way',
  confirmedOne: '{name} confirmed',
  paidCard: 'paid by card',
  payingCardAfter: 'card charged after the lesson',
  payingDayBefore: 'paying by card, charged {window} each lesson',
  cardDayBefore: 'Your card{card} is charged {amount} {window} each lesson.',
  cardNowRest: '{date} is charged now ({amount}); the rest {window} each lesson.',
  chargedOn: 'Card · charged {date}',
  charging: 'Charging card',
  pickerDayBefore: 'Charged {window} each lesson',
  pickerDayBeforeOne: 'Charged {window} the lesson',
  pickerNow: 'Charged now',
  bookedHeader: '{n} lessons booked',
  homeGroup: '{whose} {lessons} · {days}, {range} · {n} lessons',
  homeGroupAction: 'Confirm',
  cardSaved: 'Card saved · nothing charged yet',
  saveConfirmAll: 'Save a card and confirm {n} lessons',
  saveConfirmOne: 'Save a card and confirm {date}',
  saveCardText: 'Save your card. Nothing is charged now. {amount} is charged {window} each lesson ({dates}).',
  saveCardOne: 'Save your card. Nothing is charged now. {amount} is charged on {date}.',
  saveCardAfter: 'Save your card. Nothing is charged now. {amount} is charged after the lesson.',
  chargedNotice: 'Your card was charged {amount} for {whose} lesson on {date}.',
  chargedTitle: 'Card charged: {title}',
  formDayBefore: 'Card · charged {window} each lesson (when free cancelling ends)',
  declinedFamily: 'Your card was declined for {whose} lesson on {when}. Update your card or pay {coach} another way.',
  declinedCoach: '{payer}’s card was declined for {kid}’s lesson on {date}.',
  declinedTitle: 'Card didn’t go through: {title}',
  noCardTitle: 'Add a card: {title}',
  seriesStopped: 'This series has stopped, so this invite is closed.',
  noCardFamily: 'Add a card for {whose} lesson on {when}, or pay {coach} another way.',
  noCardCoach: '{payer} has no card saved for {kid}’s lesson on {date}.',
  payingCash: 'paying in cash',
  payingBy: 'paying by {method}',
  payingPackage: 'paid with a package',
  moreWaiting: '{n} more {are} waiting for {payer} to confirm.',
  seriesLine: '{days}, {range} · {n} lessons · {price} each',
  cancelOne: 'Cancel {date}',
  cancelAll: 'Cancel all {n} lessons',
  cancelAllConfirm: 'Cancel all {n} lessons?',
  cancelCardBack: 'You get {amount} back on your card.',
  cancelOutsideBack: '{coach} will send your {amount} back{how}.',
  cancelPackageBack: '{n} go back on your package.',
  cancelLateCard: 'A {amount} late cancellation fee is charged to your card.',
  cancelLateAsk: '{coach} may ask for {amount} in late cancellation fees.',
  cancelNothing: 'Nothing was paid, so there’s nothing to refund.',
  cancelNothingPlain: 'nothing was paid, so there’s nothing to refund.',
  cancelTold: '{coach} will be told.',
  cancelledAll: 'Cancelled {n} lessons.',
  cancelledMany: '{name} cancelled {n} {lessons} ({days}, {range}).',
  youCancelled: 'You cancelled {whose} {n} {day} lessons ({range}).',
  allCancelled: 'All {n} lessons cancelled ({days}, {range})',
  refundingCard: '{amount} is being refunded to your card.',
  noCharge: 'No charge.',
} as const

export const ADMIT_COPY = {
  button: 'Admit {name}',
  confirm: '{group} is full ({taken} of {limit}). Admit {name} anyway? That makes {count} {people}{pay}.',
  confirmDaily: '{group} is full: the daily limit is {capacity}. Admit {name} anyway? That makes {count} on the busiest day{pay}.',
  confirmOver: '{group} is full: {taken} signed up, limit {limit}. Admit {name} anyway? That makes {count} {people}{pay}.',
  confirmDailyOver: '{group} is full: {taken} on the busiest day, daily limit {limit}. Admit {name} anyway? That makes {count} that day{pay}.',
  pay: ', and {payer} will be asked to pay {what}',
  payOrCard: '{amount} ({how}) or {card} by card',
  moveFull: '{group} is full ({capacity}).{waiting} Move {name} anyway? That makes {count} {people}.',
  moveFullDaily: '{group} is full: the daily limit is {capacity}.{waiting} Move {name} anyway? That makes {count} on the busiest day.',
  moveFullOver: '{group} is full: {taken} signed up, limit {limit}.{waiting} Move {name} anyway? That makes {count} {people}.',
  moveFullDailyOver: '{group} is full: {taken} on the busiest day, daily limit {limit}.{waiting} Move {name} anyway? That makes {count} that day.',
  waitingOne: ' {names} is waiting for it.',
  waitingMany: ' {names} are waiting for it.',
  waitingCount: ' {n} people are waiting for it.',
  moved: '{name} moved to {group}.',
  movedTold: '{payer} was told.',
  movedToldPay: '{payer} was told and asked to pay {amount}.',
  movedPay: '{amount} to pay for {group}{how}.',
  movedNotice: '{coach} moved {kid} from {from} to {to}.',
  movedFreed: '{name} got the {group} spot.',
  openedYou: 'A spot opened: you’re in {title}',
  openedKid: 'A spot opened: {kid} is in {title}',
  freedPay: '{name}, who is waiting for {group}, gets the spot, and {payer} will be asked to pay {amount}.',
  freedPaySelf: '{name}, who is waiting for {group}, gets the spot and will be asked to pay {amount}.',
  freedOffered: '{name}, who is waiting for {group}, is offered the spot.',
  freedFree: '{name}, who is waiting for {group}, gets the spot.',
  freedLessonPay: '{name}, who is waiting, gets the spot, and {payer} will be asked to pay {amount}.',
  freedLessonPaySelf: '{name}, who is waiting, gets the spot and will be asked to pay {amount}.',
  freedLessonOffered: '{name}, who is waiting, is offered the spot.',
  freedLessonFree: '{name}, who is waiting, gets the spot.',
  noMoneyBack: 'No money goes back.',
  nothingPaidFor: 'Nothing was paid for {group}, so there’s nothing to refund.',
  notWaiting: '{name} isn’t on the waitlist any more.',
  noticeIn: '{coach} made room for you: you’re in {title}',
  noticeInKid: '{coach} made room for {kid}: {kid} is in {title}',
  inTold: '{name} is in. {payer} was told.',
  inLine: '{name} is in · {when}',
  letIn: '{coach} let you in.',
  firstInLine: '{name} is first on the waitlist. {payer} was told.',
  payBy: 'Pay {amount} by {when}.',
  declinedTold: '{name} was told it’s a no.',
  waitingNotice: '{name} is waiting for {what}.',
  clash: 'You already have {other} at {time} on {date}. Admit {name} anyway? You’d have two lessons at the same time.',
  noticeOffered: '{coach} made room for you in {title}',
  waiting: '{n} waiting',
  asking: '{n} asking to join',
  inNow: '{name} is in.',
  untilToPay: '{name} has until {when} to pay.',
} as const

const methodWord = (m: string) => (m === 'card' || m === 'cash' ? m : PAY_METHOD_LABELS[m as PayMethod] ?? m)

const orList = (words: string[]) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`)

export function admitConfirmText(o: { group: string; capacity: number; taken: number; name: string; count: number; kids: boolean; daily: boolean; payer: string | null; amountCents: number; method: string | null; methods?: readonly string[] }): string {
  const single = o.method === 'card' ? 'by card' : o.method === 'cash' ? 'in cash' : o.method ? `by ${PAY_METHOD_LABELS[o.method as PayMethod] ?? o.method}` : ''
  const direct = (o.methods ?? []).filter((m) => m !== 'card')
  const card = formatMoney(o.amountCents + processingFeeCents(o.amountCents))
  const what = o.methods && o.methods.length > 1
    ? (o.methods.includes('card') ? ADMIT_COPY.payOrCard.replace('{amount}', formatMoney(o.amountCents)).replace('{how}', orList(direct.map(methodWord))).replace('{card}', card) : `${formatMoney(o.amountCents)} (${orList(direct.map(methodWord))})`)
    : o.method === 'card' ? `${card} ${single}` : single ? `${formatMoney(o.amountCents)} ${single}` : ''
  const pay = o.payer && o.amountCents > 0 && what ? ADMIT_COPY.pay.replace('{payer}', o.payer).replace('{what}', what) : ''
  const over = o.taken > o.capacity
  const text = over ? (o.daily ? ADMIT_COPY.confirmDailyOver : ADMIT_COPY.confirmOver) : o.daily ? ADMIT_COPY.confirmDaily : ADMIT_COPY.confirm
  return text.replace('{group}', o.group).replace('{capacity}', spots(o.capacity)).replace('{taken}', String(o.taken)).replace('{limit}', String(o.capacity))
    .replace('{name}', o.name).replace('{count}', String(o.count)).replace('{people}', o.kids ? 'kids' : 'players').replace('{pay}', pay)
}

export function queueText(waiting: number, asking: number): string | null {
  return [waiting ? ADMIT_COPY.waiting.replace('{n}', String(waiting)) : null, asking ? ADMIT_COPY.asking.replace('{n}', String(asking)) : null].filter(Boolean).join(' · ') || null
}

const spots = (n: number) => `${n} ${n === 1 ? 'spot' : 'spots'}`

function waitingText(names: string[]): string {
  if (!names.length) return ''
  if (names.length > 2) return ADMIT_COPY.waitingCount.replace('{n}', String(names.length))
  return (names.length === 1 ? ADMIT_COPY.waitingOne : ADMIT_COPY.waitingMany).replace('{names}', nameList(names))
}

export function moveFullText(o: { group: string; capacity: number; taken: number; name: string; count: number; kids: boolean; daily: boolean; waiting: string[] }): string {
  const over = o.taken > o.capacity
  const text = over ? (o.daily ? ADMIT_COPY.moveFullDailyOver : ADMIT_COPY.moveFullOver) : o.daily ? ADMIT_COPY.moveFullDaily : ADMIT_COPY.moveFull
  return text.replace('{group}', o.group).replace('{capacity}', spots(o.capacity)).replace('{taken}', String(o.taken)).replace('{limit}', String(o.capacity))
    .replace('{waiting}', waitingText(o.waiting)).replace('{name}', o.name).replace('{count}', String(o.count)).replace('{people}', o.kids ? 'kids' : 'players')
}

export function movedPayText(cents: number, group: string, method: string | null): string {
  const how = method === 'cash' ? ' in cash' : method && method !== 'card' ? ` by ${PAY_METHOD_LABELS[method as PayMethod] ?? method}` : ''
  return ADMIT_COPY.movedPay.replace('{amount}', formatMoney(cents)).replace('{group}', group).replace('{how}', how)
}

export const WAITLIST_COPY = {
  movingInOne: '{names} is on the waitlist and will get this spot.',
  movingInMany: '{names} are on the waitlist and will get these spots.',
} as const

export function nameList(names: string[], word = 'and'): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`
}

export const MONEY_ROW_COPY = {
  refunded: 'Refunded {amount}',
  refundedWithFee: 'Refunded {amount} (includes the {fee} card fee)',
  disputed: 'Disputed',
  markedPaid: 'Marked paid',
  markedPaidBy: 'Marked paid · {method}',
  sentBack: 'Sent back',
  sentBackBy: 'Sent back by {method}',
} as const

export const REFUND_RESULT_COPY = {
  removed: 'Removed {name}.',
  card: 'Refunded {amount} to their card{fee}. {base} comes out of your money. It reaches their card in 5–10 days.',
  fee: ' (includes the {fee} card fee)',
  sendBack: 'Send {payer} {amount} back{how}.',
  noRefund: 'No refund.',
} as const

export function refundResultText(o: { name: string; cardBackCents: number; baseCents: number; directBackCents: number; payer: string; method: string | null }): string {
  const fee = o.cardBackCents - o.baseCents
  const parts: string[] = [REFUND_RESULT_COPY.removed.replace('{name}', o.name)]
  if (o.cardBackCents > 0) parts.push(REFUND_RESULT_COPY.card.replace('{amount}', formatMoney(o.cardBackCents)).replace('{fee}', fee > 0 ? REFUND_RESULT_COPY.fee.replace('{fee}', formatMoney(fee)) : '').replace('{base}', formatMoney(o.baseCents)))
  if (o.directBackCents > 0) parts.push(REFUND_RESULT_COPY.sendBack.replace('{payer}', o.payer).replace('{amount}', formatMoney(o.directBackCents)).replace('{how}', o.method === 'cash' ? ' in cash' : o.method === 'venmo' || o.method === 'zelle' ? ` by ${PAY_METHOD_LABELS[o.method]}` : ''))
  if (parts.length === 1) parts.push(REFUND_RESULT_COPY.noRefund)
  return parts.join(' ')
}

export const NO_SHOW_COPY = {
  confirm: 'Mark {name} as a no-show? {money}, and {payer} will be told.',
  cardFee: '{payer}’s card is charged {total}: your {fee} no-show fee plus the card fee',
  paysFee: '{payer} still pays your {fee} no-show fee{how}',
  noticeTitle: '{first} missed {title}',
  noticeDirect: 'No-show fee: {fee}. Pay {coach}{how}.',
  noticeCard: 'No-show fee: {fee}, charged to your card ({total} with the card fee).',
  noticeNone: 'No fee this time.',
  noticeCovered: 'No-show fee: {fee}, covered by what you paid.',
  noticeNothingMore: 'Nothing more to pay.',
  noticeCardBack: '{amount} goes back to your card.',
  noticePackageUsed: 'The package lesson is used.',
  noticePackageBack: 'The lesson goes back on your package.',
  noFee: 'Your policy has no no-show fee, so there’s nothing to pay',
  cardKept: 'Per your policy you keep {fee} and {back} goes back to their card',
  cardAllBack: 'Your policy has no no-show fee, so all {amount} goes back to their card',
  cardAllKept: 'Per your policy you keep the full {amount}',
  outsideKept: 'Per your policy you keep {fee} and send {back} back {how}',
  outsideAllBack: 'Your policy has no no-show fee, so you send all {amount} back {how}',
  packageUsed: 'Per your policy the package lesson is used',
  packageBack: 'Your policy has no no-show fee, so the lesson goes back on their package',
  nothingToPay: 'There’s nothing to pay',
} as const

export const CANCEL_COPY = {
  confirm: 'Cancel {title} on {date}?',
  notPaid: '{name} hasn’t paid, so there’s nothing to refund.',
  inviteWithdrawn: '{name}’s invite is withdrawn.',
  noOnePaid: 'No one has paid yet, so there’s nothing to refund.',
  notPaidPlain: 'not paid, so there’s nothing to refund.',
  packageBackMany: '{name} gets the lessons back on their package.',
  remove: 'Remove {name}? {money} {who} will be told.',
  removeNothing: 'Nothing was paid, so there’s nothing to refund.',
  removeCard: '{payer} gets {amount} back on their card.',
  removeOutside: 'You’ll need to send {payer} {amount} back {how}.',
  removePackage: 'The lesson goes back on their package.',
  notPaidSome: '{names} haven’t paid, so there’s nothing to refund for them.',
  cardBack: '{name} gets {amount} back on their card.',
  packageBack: '{name} gets the lesson back on their package.',
  outsideBack: '{name} gets {amount} back. You send it {how}.',
  toldOne: '{who} will be told.',
  toldMany: '{n} players will be told.',
  summaryCard: '{n} get their money back on their card.',
  summaryOutside: 'You send {amount} back by cash, Venmo or Zelle.',
  nobody: 'No one is booked.',
  rainOut: 'Cancel all your lessons on {date}?',
  rainOutAll: 'Cancel all {n} lessons on {date}?',
  rainOutTwo: 'Cancel both lessons on {date}?',
  rainOutOne: 'Cancel your lesson on {date}?',
  rainOutLater: 'Cancel your lessons later on {date}?',
  done: 'Cancelled {count}.',
  told: '{count} {was} told.',
  noneTold: 'No one was booked.',
} as const

export function cancelDoneText(cancelled: number, notified: number): string {
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [CANCEL_COPY.done.replace('{count}', count(cancelled, 'lesson', 'lessons')),
    notified ? CANCEL_COPY.told.replace('{count}', count(notified, 'player', 'players')).replace('{was}', notified === 1 ? 'was' : 'were') : CANCEL_COPY.noneTold].join(' ')
}

export const DAY_CANCEL_COPY = {
  told: '{count} will be told.',
  noOneTold: 'No one is booked, so no one needs to be told.',
  cardFull: '{count} who paid by card {get} a full refund.',
  cardDay: '{count} who paid by card {get} their money for the day back.',
  cardMixed: '{count} who paid by card {get} their money back.',
  direct: 'You’ll refund {count} who paid by {methods} yourself.',
  noOne: 'No one booked',
  nothing: 'There’s nothing left to cancel that day.',
  defaultReason: 'Rained out',
  done: 'Cancelled {what}. {told}',
  toldDone: '{count} {was} told.',
} as const

export const MARK_PAID_COPY = {
  button: 'Mark paid',
  gotIt: 'Got it',
  notYet: 'Not yet',
  notArrived: 'Not arrived yet',
  cardFailed: 'Card didn’t go through',
  done: 'Marked paid',
  undo: 'Undo',
  undone: 'Back to not paid',
  nothing: 'There’s nothing to undo.',
  expired: 'It’s been more than 10 minutes, so this can’t be undone here.',
  blocked: 'Something else happened to this money since, so it can’t be undone.',
} as const

export const REMOVE_COPY = {
  told: '{name} removed. {payer} was told.',
  sendBack: '{name} removed. Send {payer} {amount} {how}; it’s on Money.',
  cardBack: '{name} removed. {amount} is going back to their card.',
} as const

export const MY_COACHES_COPY = {
  join: 'Join {coach}’s client list',
  joined: 'You’ve joined {coach}’s client list.',
  remove: 'Remove {coach} from your coaches',
  confirm: 'Remove {coach} from your coaches? You won’t get their messages or invites.',
  confirmButton: 'Remove',
  keepButton: 'Keep',
  removed: '{coach} was removed from your coaches.',
} as const

export const MINE_COPY = {
  signedUp: 'Signed up',
  notPaid: '{amount} not paid',
} as const

export const SESSION_STATUS_COPY = { cancelled: 'Cancelled' } as const

export const REFUND_REASON_COPY = {
  'You removed them': 'Removed by you',
  toSend: '{amount} to send back {how}',
} as const

export const RECEIPT_COPY = {
  refunded: '{amount} refunded',
} as const

export const HOLD_COPY = {
  held: 'You didn’t finish paying. Your spot is held until {time}.',
  payNow: 'Pay',
  payToKeep: 'Pay {amount} by card to keep {whose} (until {time}).',
  saveToKeep: 'Save a card to keep {whose} (until {time}). Nothing is charged now.',
  saveCard: 'Save card',
  your: 'your spot',
  kids: '{kid}’s spot',
  several: '{names}’s spots',
  letGo: 'Let go',
  letGoDone: 'Done. The spot is free for someone else.',
  notHeld: 'This spot isn’t held any more.',
} as const

export const ORDER_COPY = {
  players: '{players} · {amount}',
  playersEach: '{players} · {amount} ({each} each)',
  bookedTitle: 'You’re booked: {title}',
  bookedBody: '{players} · {when}.',
  coachBookedTitle: '{players} booked',
  coachBookedBody: '{title}, {when}. Booked by {payer}.',
  signedUpTitle: 'You’re signed up: {title}',
  signedUpBody: '{players} · {option}.',
  coachSignedUpTitle: '{players} signed up for {title}',
  coachSignedUpBody: 'Signed up by {payer}.',
  sentTitle: '{payer} says they sent {amount} by {method} for {players}',
  sentBody: '{title}. Check your {method} and mark it paid.',
  refundedTitle: 'Refunded: {title}',
  refundedBody: 'The spots were taken before your payment finished, so we refunded you in full.',
  spotsGoneBody: 'The spots were taken before you finished, so nothing was booked.',
  droppedTitle: 'Refunded: {name}’s spot',
  droppedBody: '{name} was cancelled before your payment went through, so we refunded their part ({amount}).',
  needsApproval: '{coach} has to OK {name} for this. Book {name} on their own.',
  notEligible: '{name}: {reason}',
  alreadyBooked: '{name} is already booked for this.',
  notEnoughSpots: 'Only {n} spots left, so there isn’t room for everyone you picked.',
  notEnoughSpotsOne: 'Only 1 spot left, so there isn’t room for everyone you picked.',
  noneLeft: 'It’s full, so there isn’t room for everyone you picked.',
  and: ' and ',
  notWeekly: 'This one isn’t weekly, so it can’t repeat.',
  noDates: 'There are no lessons left before that date.',
  needsOkFirst: '{name} needs {coach}’s OK first. Ask for {name}, or book the others without {name}.',
  alreadyOn: '{name} is already booked on {dates}.',
  isBooked: '{names} is booked.',
  areBooked: '{names} are booked.',
  isBookedFor: '{names} is booked for {n} lessons.',
  areBookedFor: '{names} are booked for {n} lessons.',
  payNow: 'Complete payment to confirm your spots.',
  saveCard: 'Save a card to confirm. You’ll be charged the day before each lesson.',
  isWaiting: '{names} is on the waitlist{dates}.',
  areWaiting: '{names} are on the waitlist{dates}.',
  onDates: ' for {n} of the dates',
  askedOne: '{names} needs {coach}’s OK, so we’ve asked {coach}.',
  askedMany: '{names} need {coach}’s OK, so we’ve asked {coach}.',
  askIneligible: '{names} can’t join: {reason}. Book {others} only?',
  askFull: 'No spot for {names}. Book {others} and put {names} on the waitlist?',
  askFullSomeDates: 'Some dates are full for {names}. Book the rest and put {names} on the waitlist for those?',
  askAllFull: 'It’s full. Put {names} on the waitlist?',
  askNeedsOk: '{names} needs {coach}’s OK. Book {others} and ask {coach} about {names}?',
  book: 'Book',
  bookName: 'Book {name}',
  joinWaitlist: 'Join waitlist',
  repeatLine: 'Every {weekday} until {until} · {n} lessons',
  spotOpenedFor: 'A spot opened in {title} for {names}',
  spotsOpenedFor: 'Spots opened in {title} for {names}',
  takeBy: '{when}. Take it by {keepBy}.',
  takeThemBy: '{when}. Take them by {keepBy}.',
  youreIn: '{when}. You’re in.',
  stillWaitingOne: '{names} is still on the waitlist.',
  stillWaitingMany: '{names} are still on the waitlist.',
} as const

export const CLAIMS_COPY = {
  waitingConfirm: 'You told {coach} you paid. Waiting for {coach} to confirm.',
  title: 'To confirm · {n}',
  says: 'Says they sent {amount} by {method}',
  claimBack: '{name} says {amount} was sent by {method}. You’ll be asked if it arrived.',
  gotIt: '{coach} got your {amount} by {method} for {what}.',
  question: '{payer}’s {amount} by {method} for {what}.',
  forLesson: '{kid}’s lesson on {date}',
  forOwnLesson: 'the lesson on {date}',
  forEvent: '{kid}’s {title}',
  yes: 'Yes, I got it',
  no: 'No, it never came',
  gotSendBack: 'Recorded. Send {payer} {amount} back by {method}; it’s on Money.',
  gotKept: 'Recorded. Nothing goes back under your policy.',
  noMessage: 'Noted. {payer} was told there’s nothing to send back.',
  alreadyAnswered: 'Already answered.',
  neverCameTitle: 'About your payment: {title}',
  neverCameFamily: '{coach} didn’t get your {amount}, so there’s nothing to send back. If you did send it, message {coach}.',
  gotTitle: 'About your payment: {title}',
  messageCoach: 'Message {coach}',
  gotFamilyAll: '{coach} got your {amount} and will send it back {how}.',
  gotFamilyBack: '{coach} got your {amount} and will send {back} back {how}.',
  gotFamilyKept: '{coach} got your {amount}.',
  checking: '{coach} is checking that your {amount} arrived. If it did, {coach} sends it back {how}.',
  checkingPart: '{coach} is checking that your {amount} arrived. If it did, {coach} sends {back} back {how}.',
  checkingKept: '{coach} is checking that your {amount} arrived.',
  pendingFamily: '{coach} will check that your {amount} arrived, then send {back} back.',
  pendingFamilyKept: '{coach} will check that your {amount} arrived.',
  pendingCoach: ' {name} says they sent {amount} by {method}. Answer on Money.',
  checksTitle: 'Did these payments arrive?',
} as const

export const TO_PAY_COPY = {
  title: 'To pay · {items} · {amount}',
  cash: 'Pay {coach} in cash',
  by: 'Pay {coach} by {method}',
  byCard: 'Pay by card',
  plain: 'Pay {coach}',
  payBy: 'Pay by {when}',
  wasDue: 'Was due {when}',
  bringCash: 'Bring {amount} cash to the lesson ({when})',
  bringCashCamp: 'Bring {amount} cash on {when}',
  heldUntil: 'Held until {time}',
  orCard: '{amount} by {ways}, or {card} by card',
  notArrived: '{coach} says it hasn’t arrived',
  nothingNow: 'Nothing to pay now',
  waitingConfirm: 'Waiting for {coach} to confirm your {amount}',
  bringCashOn: 'Bring {amount} cash on {when}',
} as const

export const PAID_FIX_COPY = {
  change: 'Change how they paid',
  notPaid: 'Mark not paid',
  notPaidConfirm: 'Mark {what} as not paid? {name} isn’t told now.',
  notPaidConfirmReminders: 'Mark {what} as not paid? {name} isn’t told now; the usual payment reminders will go out.',
  changed: 'Changed to {method}.',
  markedNotPaid: 'Back to not paid.',
  notOutside: 'Only a payment you marked paid can be changed here.',
  sentBack: 'You already sent money back for this, so it can’t be changed.',
  goingBack: 'Money is set to go back for this, so it can’t be changed.',
} as const

export const MONEY_FATE_COPY = {
  notPaidYet: 'Not paid yet',
  movedTo: 'Moved to {label}',
  refunded: 'Refunded {amount}',
  sentBack: '{amount} sent back',
  toSendBack: '{amount} to send back{how}',
  refundedWithFee: 'Refunded {amount} ({base} + {fee} card fee)',
} as const

export function moneyFateText(o: { movedTo?: string | null; cardBackCents: number; cardFeeBackCents?: number; sentBackCents: number; openBackCents: number; openBackMethod?: string | null }): string | null {
  const how = o.openBackMethod === 'cash' ? ' in cash' : o.openBackMethod && o.openBackMethod in PAY_METHOD_LABELS ? ` by ${PAY_METHOD_LABELS[o.openBackMethod as PayMethod]}` : ''
  const fee = o.cardFeeBackCents ?? 0
  const parts = [
    o.movedTo ? MONEY_FATE_COPY.movedTo.replace('{label}', o.movedTo) : null,
    o.cardBackCents > 0 ? (fee > 0 ? MONEY_FATE_COPY.refundedWithFee.replace('{amount}', formatMoney(o.cardBackCents)).replace('{base}', formatMoney(o.cardBackCents - fee)).replace('{fee}', formatMoney(fee)) : MONEY_FATE_COPY.refunded.replace('{amount}', formatMoney(o.cardBackCents))) : null,
    o.sentBackCents > 0 ? MONEY_FATE_COPY.sentBack.replace('{amount}', formatMoney(o.sentBackCents)) : null,
    o.openBackCents > 0 ? MONEY_FATE_COPY.toSendBack.replace('{amount}', formatMoney(o.openBackCents)).replace('{how}', how) : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

export const PAYMENT_REMINDER_COPY = {
  notYet: 'You can send a reminder once free cancelling has ended.',
  title: 'Payment reminder: {title} on {date}',
  body: '{player} · {date} · {amount}.',
  payByCard: 'Pay by card here, or pay {coach} another way.',
  payDirectly: 'Please pay {coach}.',
  checkPayment: 'Please check your payment to {coach}.',
  sendReminder: 'Send reminder',
  remindedToday: 'Reminded today',
  reminded: 'Reminded {when}',
  againAt: 'You can remind them again at {time}.',
  againOn: 'You can remind them again on {date} at {time}.',
} as const

export const ERROR_REASONS: Record<string, string> = {
  invalid_input: 'Check this field.',
  price_required: 'Add a price, or make it free.',
  undo_expired: 'It’s been more than 10 minutes, so this can’t be undone here.',
  undo_blocked: 'Something else happened to this money since, so it can’t be undone.',
  phone_not_verified: 'Verify your mobile number to continue.',
  invalid_phone: 'Enter a valid mobile number.',
  no_account: 'There’s no account with this number. Go back and enter it to make one.',
  wrong_password: 'That number and password don’t match.',
  weak_password: 'Use at least 8 characters.',
  common_password: 'That password is too easy to guess. Pick another one.',
  not_adult: 'You must be 18 or older. A parent or guardian can add players under 18.',
  nothing_picked: 'Pick at least one.',
  kids_required: 'Add each child you book for.',
  guardian_consent_required: 'Confirm you’re their parent or legal guardian.',
  own_session: 'This is your own lesson time, so you can’t book it.',
  not_enough_spots: 'There aren’t enough spots for everyone you picked.',
  resend_too_soon: 'Wait a few seconds before asking for another code.',
  sms_unavailable: 'We can’t send text messages right now. Please try again later.',
  rate_limited: 'Too many tries. Please wait a bit and try again.',
  code_wrong: 'That code isn’t right.',
  code_expired: 'That code has expired. Send a new one.',
  too_many_attempts: 'Too many wrong codes. Send a new one.',
  code_locked: 'Too many wrong codes for this number. Try again tomorrow.',
  no_code: 'Send a code to this number first.',
  about_me_too_long: 'Keep your intro to 500 characters or fewer.',
  about_me_invalid: 'Your intro has a character we can’t save. Remove it and try again.',
  proof_invalid: 'For your security, verify it’s you again to change your password.',
  proof_expired: 'That verification expired. Verify it’s you again.',
  no_password: 'This account has no password yet. Use a text code to verify it’s you.',
  lesson_not_completed: 'You can edit this once the lesson is over.',
  hitting_no_progress: 'Paid hitting doesn’t have a focus, notes or levels.',
  note_too_long: 'Keep the note to 2,000 characters or fewer.',
  note_invalid: 'The note has a character we can’t save. Remove it and try again.',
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
  setup_required: 'Finish setting up your account to continue.',
  session_expired: 'You were signed out. Please sign in again.',
  auth_unavailable: 'We can’t send text messages right now. Try again in a moment.',
  reauth_required: 'For your security, sign in again, then change your mobile number.',
  phone_changed: 'Your mobile number changed. Start again.',
  cannot_skip_level: 'You’ve booked as a player before, so add your rating or level.',
  not_provider: 'Set up your coaching profile first.',
  not_coach: 'Only coaches can create camps and tournaments.',
  safety_required: 'Camps and tournaments for juniors need your safety check first.',
  creator_only: 'Only the organizer can change this.',
  creatorNamed: 'Only {name} can change this.',
  not_allowed: 'That isn’t possible right now.',
  schedule_invalid: 'Check the dates and times.',
  schedule_empty: 'That schedule has no days.',
  price_invalid: 'Check the prices.',
  option_invalid: 'Check the groups and prices.',
  option_in_use: 'People already signed up for that one.',
  level_invalid: 'Check the level range.',
  age_invalid: 'Check the age range.',
  capacity_below_taken: 'More people are signed up than that.',
  free_locked: 'This can’t switch between free and paid once people have signed up.',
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
  nothing_owed: 'This is already paid.',
  reminded_today: 'You can send one reminder a day.',
  start_passed: 'Pick a time that hasn’t passed yet.',
  lesson_started: 'This lesson has already started.',
  not_waiting: 'They aren’t on the waitlist any more.',
  coach_cannot_take_cards: 'This coach doesn’t take cards. Pay them another way.',
  price_too_high: 'That price looks too high.',
  session_started: 'This has started, so it can’t be changed.',
  session_ended: 'This has ended, so it can’t be cancelled.',
  venmo_handle_invalid: 'Enter your Venmo username, like @alex-rivera.',
  zelle_contact_invalid: 'Enter the email or mobile number your Zelle uses.',
  image_too_large: 'This image is too large. Use a screenshot under 3 MB.',
  image_invalid: 'We couldn’t read this image. Use a PNG or JPEG.',
  qr_not_found: 'We couldn’t find a QR code in this image.',
  qr_wrong_kind: 'This QR code is for the other app.',
  method_in_use: 'Something you offer still takes this. Remove it there first.',
  method_required: 'Choose how you’ll pay.',
  ledger_month_too_large: 'That month has too many payments to show at once. Try again later.',
  method_not_accepted: 'That way of paying isn’t offered here.',
  no_payment_method: 'Choose at least one way to get paid.',
  method_not_set_up: 'Set this up in How you get paid first.',
  not_marked_sent: 'They haven’t said they paid yet.',
  entries_paying: 'Some entries are still paying or deciding on an offered spot.',
  phone_not_supported: 'Only US and Canada mobile numbers are supported for now.',
  already_registered: 'Already signed up for that one.',
  not_confirmed: 'Only a confirmed sign-up can switch. Cancel it and sign up again instead.',
  refund_required: 'Choose how much money they get back.',
  organizer_only: 'Only the organizer can change this.',
}

export const EVENT_COPY = {
  messageGroup: 'Message group',
  managePlayers: 'Manage players',
  cohostNotCoach: 'Co-hosts need to be coaches on Vamoverse.',
  ageOnDec31: '{age} on Dec 31',
  movedTo: 'Moved to {option}',
  waiverSigned: 'Waiver signed',
  noPhotosJunior: 'No photos, please (parent’s choice)',
  noPhotos: 'No photos, please',
  notPaidYet: '{amount} not paid yet',
  notPaidTile: 'Not paid yet',
  holding: 'Paying now',
  signedUp: 'Signed up',
  waitlist: 'Waitlist',
  full: 'Full',
  spotsLeft: '{n} left',
  waiting: '{n} waiting',
  register: 'Register',
  registerAndPay: 'Register and pay',
  registering: 'Registering…',
  registerBelowPaired: '{partner} invited you to play {option} with them. Register below and you’ll be paired.',
  partnerLinkGone: 'That partner link isn’t valid any more. You can still register and ask to be paired.',
} as const

export const PAY_HOW_COPY = {
  title: 'How you get paid',
  intro: 'Your Venmo, Zelle and cash details. Only people paying you see these, on their booking.',
  venmoTitle: 'Venmo',
  venmoHandleLabel: 'Venmo username',
  venmoHandlePlaceholder: '@your-venmo-name',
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
  cardTitle: 'Card',
  cardConnected: 'Card payments are on. Players pay the card fee.',
  cardNotConnected: 'Set up card payments to take cards.',
  cashNote: 'Tap Mark paid when you get cash.',
  takesCash: 'I take cash',
  lastMethod: 'Keep at least one way to get paid.',
} as const

export const PAY_COPY = {
  total: 'Total',
  pickWho: 'Pick who’s playing',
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
  notReceived: '{coach} says it hasn’t arrived yet',
  feeLine: '+ {fee} card fee',
  noFee: 'No fee',
  processingFee: 'Card fee',
  copy: 'Copy',
  copied: 'Copied',
  sentClaim: 'Says they sent {amount} by {method} · {when}',
  notReceivedButton: 'Not yet',
  notReceivedConfirm: 'Tell {player} the money hasn’t arrived?',
  notReceivedDone: 'We told {player} it hasn’t arrived.',
  markPaidButton: 'Mark paid',
  markPaidConfirm: 'Mark {name}’s {amount} paid? How did they pay?',
  markPaidConfirmFor: 'Mark {name}’s {amount} for {what} paid? How did they pay?',
  qrLabel: '{coach}’s {method} QR code',
  paidWith: 'Paid · {method}',
  claimRefundDirect: 'send {amount} back',
  claimAskBack: 'Ask {coach} for {amount} back.',
  sentWaiting: 'Waiting for {coach} to confirm.',
  cardStillProcessing: 'Your card payment is still processing.',
  refundSentButton: 'Sent back',
  refundSentYes: 'Yes, sent',
  paidLine: 'Paid {amount}',
  cardOnFileTitle: 'Card on file',
  cardOnFileHelp: 'Used for lessons and camps you pay by card. It’s only charged for something you booked.',
  signedUpPaid: 'You’re signed up · Paid {amount}',
  refundedLine: '{amount} refunded',
  refundSentNote: '{coach} says they sent your {amount} back.',
  toRefundTitle: 'Money to send back',
  toRefundHelp: 'Send this back by Venmo, Zelle or cash, then tap Sent back. We’ll tell the family.',
  paymentHeld: 'Payment is held for review.',
  paymentHeldDetail: 'Charges are paused while this payment is under review. Nothing is refunded automatically.',
  paymentReviewTransferred: 'Payment under review.',
  paymentReviewTransferredDetail: 'This payment was already collected. It stays under review; nothing is refunded automatically.',
} as const

export const SESSION_COPY = {
  cancelledHeading: 'Cancelled',
  rainOut: 'Cancel day',
  cancelRestOfToday: 'Cancel the rest of today',
}

export const MONEY_LINE_LABELS = {
  collected: 'Money in',
  refunded: 'Given back',
  refundedDirect: 'Also given back by Venmo, Zelle or cash',
  platformFees: 'Vamoverse fee',
  platformFeesPct: 'Vamoverse fee ({pct}% of card payments)',
  platformFeesPro: 'Vamoverse fee (Pro: none)',
  net: 'You keep',
  disputed: 'Disputed with their bank',
  paidOutside: 'Paid by cash, Venmo or Zelle',
  paidOutsideCount: '{n} paid by cash, Venmo or Zelle: {amount}',
  sessionsTaught: '{n} lessons taught',
  sessions: 'Lessons',
  eventDays: 'Camp and tournament days',
  last30Days: 'Last 30 days',
  downloadCsv: 'Download CSV',
} as const

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export const AUTH_COPY = {
  currentPasswordWrong: 'That password isn’t right.',
  title: 'Sign in or sign up',
  subtitle: 'Enter your mobile number. New here? We’ll text you a code to make your account.',
  phoneLabel: 'Mobile number',
  phonePlaceholder: '(555) 010-0123',
  continue: 'Continue',
  working: 'Please wait…',
  passwordTitle: 'Welcome back',
  stepPassword: 'Enter your password',
  stepCode: 'Enter the code we texted to {phone}',
  passwordLabel: 'Password',
  signIn: 'Sign in',
  textCode: 'Text me a code instead',
  forgot: 'Forgot password?',
  changeNumber: 'Change number',
  codeTitle: 'Enter the code',
  codeSentTo: 'We texted a 6-digit code to {phone}.',
  codeLabel: '6-digit code',
  verify: 'Continue',
  checking: 'Checking…',
  resend: 'Send again',
  resendIn: 'Send again in {seconds}s',
  setPasswordTitle: 'Set a password',
  resetPasswordTitle: 'Set a new password',
  setPasswordWhy: 'You’ll use your number and this password to sign in.',
  newPasswordLabel: 'Password',
  passwordRule: 'At least 8 characters.',
  tryAgainIn: 'Too many tries. Try again in {wait}.',
  triesLeft: '{n} {tries} left before a 1-hour pause.',
  currentPasswordNeeded: 'Enter your current password.',
  savePassword: 'Save password',
  passwordChanged: 'Password changed',
  signInAgain: 'Sign in again',
  signOut: 'Sign out',
  signInShort: 'Sign in',
  signInToSee: 'Sign in to see this.',
  devHint: 'Development: no text is sent and the code is always 000000.',
} as const

export const AUTH_FLOW_COPY = {
  brand: 'Vamoverse',
  titles: { login: 'Sign in', signup: 'Sign up', recover: 'Reset password', alternate: 'Sign in with a code', code: 'Enter the code', newPassword: 'New password' },
  phoneLabel: 'Phone number',
  phonePlaceholder: '(555) 010-0123',
  passwordLabel: 'Password',
  nameLabel: 'Name',
  newPasswordLabel: 'New password',
  codeLabel: 'Verification code',
  codeSubtitle: 'We texted a code to {phoneText}',
  signIn: 'Sign in',
  sendCode: 'Send code',
  verify: 'Verify and continue',
  createAccount: 'Create account',
  setNewPassword: 'Set new password',
  forgot: 'Forgot password?',
  useCode: 'Text me a sign-in code',
  or: 'or',
  newHere: 'New to Vamoverse?',
  signUp: 'Sign up',
  haveAccount: 'Have an account?',
  backToSignIn: 'Back to sign in',
  changeNumber: 'Change number',
  resendCode: 'Resend code',
  resendIn: 'Resend in {time}',
  codeSent: 'Code sent.',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  wrongPair: 'That number and password don’t match.',
  nameNeeded: 'Enter a name.',
  passwordShort: 'Use at least 8 characters.',
  fallback: 'Couldn’t continue. Try again.',
  maybeDone: 'That may have gone through. Try signing in.',
  devHint: 'Dev only · use the code from the local test delivery sink.',
  reasons: {
    invalid_phone: 'Enter a valid mobile number.',
    phone_not_supported: 'Only US and Canada mobile numbers are supported for now.',
    resend_too_soon: 'Wait a few seconds before asking for another code.',
    rate_limited: 'Too many tries. Please wait a bit and try again.',
    code_wrong: 'That code isn’t right.',
    code_expired: 'That code has expired. Send a new one.',
    too_many_attempts: 'Too many wrong codes. Send a new one.',
    no_code: 'Send a code to this number first.',
    code_locked: 'Too many wrong codes for this number. Try again tomorrow.',
    auth_unavailable: 'We can’t send text messages right now. Try again in a moment.',
  },
} as const

export const ONBOARDING_COPY = {
  title: 'Set up your account',
  subtitle: 'Tell us who you are, so coaches can put you in the right lessons.',
  nameLabel: 'Your name',
  useTitle: 'How you’ll use Vamoverse (pick at least one)',
  adult: 'I’m 18 or older',
  adultHint: 'Players under 18 are added by a parent or guardian.',
  plays: 'I play',
  playsHint: 'Add your rating, or pick a level if you don’t have one.',
  kids: 'I book for my kids',
  kidsHint: 'Add each child below.',
  coach: 'I coach',
  coachHint: 'Run lessons, get paid, keep in touch with the people you coach.',
  hitting: 'I offer paid hitting',
  hittingHint: 'Offer paid hitting by the hour.',
  childNumber: 'Child {number}',
  kidName: 'Name',
  kidBirth: 'Birth date',
  addBirth: 'Add birth date',
  kidConsent: 'I’m {name}’s parent or legal guardian',
  thisChild: 'this child',
  addKid: 'Add another child',
  removeKid: 'Remove',
  continue: 'Continue',
  saving: 'Saving…',
  signOut: 'Sign out',
} as const

export const COACH_SETUP_COPY = {
  title: 'Get ready for your first booking',
  getPaidTitle: 'How you get paid',
  getPaidText: 'Card, Venmo, Zelle or cash. Pick the ones you take.',
  getPaidDone: 'You take {methods}.',
  getPaidAction: 'Set up',
  firstLessonTitle: 'Add your first lesson time',
  firstLessonText: 'A private lesson, a group, or paid hitting. Families book from your page.',
  firstLessonDone: 'Done.',
  firstLessonAction: 'Add a lesson time',
  shareTitle: 'Share your link',
  shareText: 'Send it to the people you coach, or post it anywhere.',
  shareAction: 'Share',
  shareMessage: 'Book tennis on Vamoverse: {url}',
  shareLabel: 'Share my link',
  flowTitle: 'Get ready for bookings',
  offerTitle: 'What you offer',
  offerText: 'Your private lesson length and price. A price for groups of up to four players is optional.',
  offerHittingText: 'Your hitting session length and price.',
  hoursTitle: 'Bookable hours',
  hoursText: 'The weekly times players can book, and where you play.',
  payTitle: 'How you get paid',
  payText: 'Card, Venmo, Zelle or cash. Pick at least one.',
  cancelTitle: 'Cancel rule',
  cancelText: 'Free to cancel until {hours} hours before.',
  pageTitle: 'Your page',
  pageText: 'A photo, a short bio and your certifications.',
  notReady: '{coach} isn’t taking bookings yet.',
} as const

export const HOURS_COPY = {
  endAfterStart: 'The end time has to be after the start.',
  overlap: 'These hours overlap. Change one of them.',
  untilAfterStart: 'Repeat until has to be after the first day.',
  busy: 'Busy',
  exceptionsAttached: 'These hours have saved one-time changes. Change those first.',
  weekly: 'Every week',
} as const

export const BOOKING_COPY = {
  coachBusy: '{coach} isn’t free then. Pick another time.',
  inviteDone: 'Confirmed.',
  howWillYouPay: 'How will you pay?',
  methodChanged: 'You’ll pay by {method}.',
  payByTitle: 'You’re booked · pay {coach} by {when}',
  bookedWithCoach: '{child} is booked with {coach} · {when}',
  claimPendingTitle: 'Waiting for {coach} to confirm',
  amountChangedRefund: 'The amount changed before your payment went through, so we refunded it in full. {amount} is still to pay.',
  sharedOne: 'Shared with 1 other family',
  sharedMany: 'Shared with {n} other families',
  claimPending: 'You told {coach} you paid {amount} by {method}.',
  waitCard: '#{n} on the waitlist. If a spot opens, we’ll text you and you’ll have {window} to pay {amount}.',
  waitDirect: '#{n} on the waitlist. If a spot opens, we’ll book you and text you; then pay {coach} {amount} {how}.',
  waitFree: '#{n} on the waitlist. If a spot opens, we’ll book you and text you.',
  waitEnds: 'The waitlist closes when it starts ({when}).',
  requestSoon: '{coach} will answer soon.',
  requestPay: 'If {coach} says yes, pay {amount} by {when}.',
  requestCard: 'If {coach} says yes, you’ll pay {amount} by card.',
  payByBody: 'Please pay by {when}.',
  declinedTitle: 'Card didn’t go through · {amount} to pay',
  declinedBody: 'Pay {amount} with another card, or pay {coach} another way.',
  payByDay: 'Pay by {when}.',
  wasDueDay: 'Was due {when}.',
  movedFree: '{coach} moved this lesson, so cancelling is free.',
  movedFreeCoach: 'Free because you moved it.',
  movedFreeCard: 'Free because you moved it; {amount} refunded to {payer}’s card.',
  inviteDoneSpan: 'Confirmed · {span}',
  inviteWithdrawn: '{coach} withdrew this invitation.',
  cancelOne: 'Cancel {whose} {noun} on {date}? {money}',
  packagePaid: 'Prepaid',
  signInToBook: 'Sign in to book. New here? It takes a minute with your mobile number.',
  signInButton: 'Sign in to book',
  signedOutNote: 'You’ll make an account next.',
  confirmBy: 'Confirm by {when}',
  confirmAll: 'Confirm all {n} lessons',
  confirmOne: 'Confirm {date} only',
} as const

export const RETURN_COPY = {
  paid: 'Payment received',
  card_saved: 'Card saved · nothing charged yet',
  cancelled: 'Payment not finished',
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

export const SKILLS = ['forehand', 'backhand', 'serve', 'return', 'volley', 'footwork', 'strategy', 'mental'] as const
export type Skill = (typeof SKILLS)[number]

export const PROGRESS_COPY = {
  title: 'Progress',
  skills: { forehand: 'Forehand', backhand: 'Backhand', serve: 'Serve', return: 'Return', volley: 'Volley', footwork: 'Footwork', strategy: 'Strategy', mental: 'Mental' } as Record<Skill, string>,
  tiers: ['New', 'Learning', 'Solid', 'Strong', 'Excellent'],
  noLevel: 'No level yet',
  setBy: '{name} · {date}',
  countNone: 'No lessons yet',
  countOne: '1 lesson',
  countMany: '{n} lessons',
  focusTitle: 'Focus',
  usualFocusTitle: 'Usual focus',
  tagsTitle: 'What you worked on',
  noFocus: 'No focus set',
  usualFocusSaved: 'Saved. {n} upcoming lessons use it.',
  usualFocusSavedOne: 'Saved. 1 upcoming lesson uses it.',
  usualFocusSavedNone: 'Saved. New lessons will use it.',
}

export type RatingSystem = 'utr_singles' | 'utr_doubles' | 'ntrp' | 'wtn'
export type RatingSource = 'utr_profile_linked' | 'self_reported'
export const RATING_SYSTEM_LABELS: Record<RatingSystem, string> = { utr_singles: 'UTR', utr_doubles: 'UTR doubles', ntrp: 'NTRP', wtn: 'WTN' }
export const RATING_SOURCE_LABELS: Record<RatingSource, string> = { utr_profile_linked: 'UTR profile linked', self_reported: 'self-reported' }

export function ratingValueText(system: RatingSystem, value: number): string {
  return system === 'ntrp' ? Number(value).toFixed(1) : String(Number(value))
}

export function ratingLabel(r: { system: RatingSystem; value: number; source: RatingSource }): string {
  return `${RATING_SYSTEM_LABELS[r.system]} ${ratingValueText(r.system, r.value)} (${RATING_SOURCE_LABELS[r.source]})`
}

export function levelLimitLabel(system: LevelSystem | null, min: number | null, max: number | null, tiers: readonly Tier[] | null): string | null {
  const rating = levelLabel(system, min, max)
  const tierText = tiers?.length ? tiers.map((t) => TIER_LABELS[t]).join(', ') : null
  if (rating && tierText) return `${rating} or ${tierText}`
  return rating ?? tierText
}

export const LEVEL_GATE_COPY = {
  title: 'Your level',
  why: 'Coaches use your rating to put you in the right lessons. Add any rating you have, or pick a level if you don’t have one.',
  playsTennis: 'I play tennis myself',
  noRating: 'I don’t have a rating',
  dontPlay: 'I don’t play (I coach or book for my kids)',
  save: 'Save',
  addForPlayer: 'Add a rating or level to {name}’s profile to book.',
} as const

export const CALENDAR_COPY = {
  title: 'Calendar sync',
  why: 'One private link that keeps your schedule in your calendar: lessons you teach (with who’s booked), camps and tournaments you host, and your own and your juniors’ bookings and sign-ups.',
  apple: 'Add to Apple Calendar',
  google: 'Add to Google Calendar',
  copy: 'Copy link',
  copied: 'Link copied',
  reset: 'Reset link',
  resetConfirm: 'Make a new link? The old one stops working in every calendar that uses it.',
  googleDelay: 'Google Calendar can take up to a day to show changes. Apple Calendar refreshes more often.',
  private: 'Anyone with this link can see your schedule. Reset it if you shared it by mistake.',
} as const

export function windowText(hours: number): string {
  if (hours === 24) return 'the day before'
  if (hours % 24 === 0) return `${hours / 24} days before`
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} before`
}

export const cardWithFee = (cents: number, fee: number) => (fee ? `${formatMoney(cents + fee)} (${formatMoney(cents)} + ${formatMoney(fee)} card fee)` : formatMoney(cents))

export const LEDGER_COPY = {
  toPay: 'To pay',
  inclFee: ' (includes {fee} card fee)',
  waitingForPayment: 'Waiting for payment',
  iSent: 'You paid {amount} · waiting for {person}',
  packWaiting: 'Waiting for {coach} to confirm payment · {lessons} locked',
  sentWaiting: 'Sent by {method} · waiting for you',
  received: 'Received',
  paidByCard: 'Paid by card',
  paidAtCourt: 'Paid at court',
  paidBy: 'Paid by {method}',
  refundReceived: 'Refund received',
  refundSent: 'Refund sent',
  reportedPaid: '{person} says they paid {amount}',
  refundTo: 'Refund to {person}',
  refundedBy: '{person} refunded {amount}',
  refunded: 'Refunded',
} as const

export const GET_PAID_COPY = {
  notSet: 'Not set',
  qrOnly: 'QR code only',
  payoutsConnected: 'Payouts connected',
  payoutsNotConnected: 'Payouts not connected',
  on: 'On',
  off: 'Off',
} as const

export const HOW_I_GET_PAID_COPY = {
  title: 'How you get paid',
  none: 'No methods',
  back: 'Money',
} as const

export const MONEY_PAGE_COPY = {
  title: 'Money',
  waitingFor: 'Waiting for {coach}',
  waitingSeveral: 'Waiting to confirm',
  youPay: 'You pay',
  youGetPaid: 'You get paid',
  howYouGetPaid: 'How you get paid',
  cardTitle: 'Card',
  cardHelp: 'Card payments go straight to your bank through Stripe. Players pay the card fee on top of your price.',
  cardOn: 'Card payments on: money goes to your bank',
  cardBankMissing: 'Taking payments · finish bank details',
  cardUnfinished: 'Setup not finished',
  cardOff: 'Not connected',
  cashTitle: 'Cash',
  takesCash: 'I take cash',
} as const

export const ACCOUNT_COPY = {
  accountTitle: 'Account',
  notificationsTitle: 'Notifications',
  emailLabel: 'Email (optional)',
  emailHint: 'Only for receipts and updates. You still sign in with your phone.',
  addEmailForEmails: 'Add an email in Profile to get updates by email too.',
  passwordTitle: 'Change password',
  currentPassword: 'Current password',
  newPassword: 'New password',
  newPasswordHint: 'At least 8 characters.',
  confirmPassword: 'Confirm new password',
  passwordTooShort: 'Use at least 8 characters.',
  passwordMismatch: 'The passwords don’t match.',
  savePassword: 'Change password',
  savingPassword: 'Changing…',
  passwordChanged: 'Password changed. You’ve been signed out on your other devices.',
  deleteConfirm: 'This permanently deletes your account and your juniors’ data.',
  deleteConfirmBare: 'This permanently deletes your account.',
} as const

export const CANT_MAKE_IT_COPY = {
  open: 'Can’t make it',
  reschedule: 'Reschedule',
  cancel: 'Cancel',
  save: 'Save',
  back: 'Back',
  pickTime: 'Pick a new time',
  noTimes: 'There are no other open times right now.',
  moveTo: 'Move to {when}?',
  leaveFree: 'Leave anytime, free.',
  cancelled: 'Cancelled',
  leaveWaitlist: 'Leave waitlist',
  withdraw: 'Withdraw',
} as const

export const COACH_LESSON_COPY = {
  moveTitle: 'Move',
  move: 'Move',
  editTitle: 'Edit',
  save: 'Save',
  back: 'Back',
  saved: 'Saved',
  cancelTitle: 'Cancel',
  cancelDay: 'Cancel day',
  reason: 'Reason (shared with everyone)',
  reasonPlaceholder: 'e.g. Rain',
} as const

export const FAMILY_LINK_COPY = {
  addingChild: 'Adding a child?',
  addInFamily: 'Add them in Family',
} as const

export const LESSON_FOR_COPY = {
  label: 'For',
  hint: 'Pick a student to send them an invite. Leave it empty for an open time anyone can book.',
  open: 'Open time',
  repeatWeekly: 'Repeat weekly',
  repeats: 'Repeats',
  everyWeek: 'Every week',
  everyTwoWeeks: 'Every 2 weeks',
  whoFor: 'Ages',
} as const

export const LEVEL_FIELDS_COPY = {
  kidLevel: 'Level',
  adultLevel: 'No rating yet? Pick a level',
  choose: 'Choose a level',
  addRating: 'Add a rating',
} as const

export const NEW_OFFERING_COPY = {
  lesson: 'Add a lesson',
  lessonHint: 'Weekly group lessons, open times for private lessons, or a one-off.',
  hitting: 'Add paid hitting',
} as const

export const TODO_TITLE = 'To do'

export const GROUP_REPORT_COPY = {
  row: 'Report',
  title: 'Report',
  reasons: { spam: 'Spam', harassment: 'Harassment', other: 'Something else' },
  confirmTitle: 'Send report?',
  confirmBody: 'This sends a report about this group for review. It won’t block anyone.',
  confirm: 'Report',
  back: 'Back',
  saved: 'Report saved.',
  retryable: 'Couldn’t send the report. Try again.',
  failed: 'Couldn’t send the report.',
  unknown: 'We couldn’t confirm whether the report was sent.',
  toSettings: 'Back to Settings',
} as const

export const CONFIRM_COPY = {
  confirm: 'Confirm',
  back: 'Back',
  delete: 'Delete',
  done: 'Done',
} as const

export const COPY_LINK_COPY = { copy: 'Copy link', copied: 'Link copied', failed: 'Couldn’t copy. Here’s the link:', label: 'Link' } as const

export const SESSION_PLAYERS_TITLE = 'Players'

export const NO_SHOW_FALLBACK = 'Mark {name} as a no-show?'

export const ADULT_GROUP_COPY = {
  newGroup: 'New group',
  myConnections: 'Your connections',
  continue: 'Continue',
  nameTitle: 'Name the group',
  groupName: 'Group name',
  create: 'Create group',
  creating: 'Creating…',
  cancel: 'Cancel',
  back: 'Back',
  selected: '{n} selected',
  noConnections: 'No eligible connections yet.',
  loading: 'Loading my connections…',
  loadFailed: 'Couldn’t load your connections.',
  unavailable: 'New groups aren’t available right now.',
  addUnavailable: 'Adding people isn’t available right now.',
  tryAgain: 'Try again',
  refused: 'Couldn’t create the group. Your draft is still here.',
  selectionGone: 'One of your selections is no longer available. You can go back to choose again.',
  uncertain: 'Couldn’t confirm whether the group was created. Your draft is still here.',
  retry: 'Retry',
  discard: 'Discard draft',
  admin: 'Admin',
  leaveGroup: 'Leave group',
  leaveConfirm: 'Leave this group? I won’t be able to read it or post in it afterwards.',
  leaveCancel: 'Stay in group',
  posting: 'Who can post',
  everyone: 'Everyone',
  onlyMe: 'Only me',
  addPeople: 'Add people',
  removeMember: 'Remove',
  rename: 'Rename',
  cantSend: 'Only the group admin can post in this group right now.',
} as const
