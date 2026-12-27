export type CalendarKind = 'lesson' | 'group_lesson' | 'hitting' | 'camp' | 'tournament' | 'booking'

export const CALENDAR_KIND_LABELS: Record<CalendarKind, string> = {
  lesson: 'Lesson', group_lesson: 'Group lesson', hitting: 'Paid hitting', camp: 'Camp', tournament: 'Tournament', booking: 'Your booking',
}

export const COACH_CALENDAR_COPY = {
  courts: 'Courts',
  gap: 'Time between lessons',
  gapOption: '{n} min',
  gapSaved: 'Saved.',
  gapUnconfirmed: 'Couldn’t confirm that change. Your current setting is shown.',
  gapUnavailable: 'Couldn’t load this setting. Try again in a moment.',
  gapCheck: 'Check again',
  gapSessionChanged: 'Your session changed. Go back to Calendar and open this again.',
  gapBack: 'Calendar',
  cancelledBy: '{name} cancelled',
  cancelledLateBy: '{name} cancelled late',
  cancelledLate: 'Cancelled late',
  noEndDate: 'no end date',
  today: 'Today · {date}',
  tomorrow: 'Tomorrow · {date}',
  nothingToday: 'Nothing on today.',
  nothingTomorrow: 'Nothing on tomorrow.',
  free: 'Free',
  thisWeek: 'This week · {range}',
  nextWeek: 'Next week · {range}',
  lastWeek: 'Last week · {range}',
  nothingBooked: 'Nothing booked',
  notBookedYet: 'Not booked yet: {counts}',
  noSignUps: '{title} (no sign-ups yet)',
  noOneBooked: 'No one booked yet',
  notConfirmed: 'not confirmed',
  invitedWho: 'invited · not confirmed yet',
  offeredWho: 'Spot offered',
  cancelled: 'Cancelled',
  paidTag: 'Paid',
  prepaidTag: 'Prepaid',
  bookCourt: 'Book a court',
  seeThisWeek: 'See this week',
  earlierWeeks: 'Earlier weeks',
  todayAndTomorrow: 'Today & tomorrow',
  byWeek: 'By week',
  nothingComingUp: 'Nothing coming up.',
} as const

export const COACH_TAB_LABELS = { calendar: 'Calendar', lessons: 'Lessons', hitting: 'Paid hitting', events: 'Camps & tournaments', money: 'Money' } as const

export const COACH_ADD_LABELS = { lesson: 'Private lessons', group: 'Group lessons', hitting: 'Paid hitting', camp: 'Camps', tournament: 'Tournaments' } as const

export const COACH_MENU_LABELS = { settings: 'Settings', gettingPaid: 'How you get paid', calendarSync: 'Calendar sync' } as const

export const MONEY_NOTICE = 'Set up card payments to take cards and sell packages'

export const CALENDAR_LIST_COPY = {
  all: 'All',
  teach: 'I teach',
  paidHitting: 'Paid hitting',
  nothingToday: 'Nothing today.',
  nothingOnDay: 'Nothing on this day.',
  noEventsOnDay: 'No events on this day.',
  earlierShow: 'Show earlier sessions, including yesterday',
  earlierHide: 'Hide earlier sessions',
  clashTap: 'Clash · tap for details',
  currentTime: 'Current time',
  newTime: 'New time',
  currentShort: 'current',
  newShort: 'new time',
  answerNeeded: 'Answer needed',
  waitingFor: 'Waiting for {name}',
  acceptedOf: '{accepted} of {total} accepted',
  backToMonth: 'Back to month',
  nothingThisWeek: 'Nothing this week.',
  play: 'I play',
  me: 'Me',
  paid: 'Paid',
  notPaid: 'Not paid',
  paySentShort: 'Payment sent',
  payAtCourt: 'Pay at court',
  invited: 'Invited',
  requested: 'Waiting for {coach}’s OK',
  waitlisted: 'Waitlist',
  offered: 'Spot offered until {time}',
  held: 'Held until {time}',
  cancelled: 'Cancelled',
  attended: 'Attended',
  noShow: 'No-show',
  campDay: '{title} day {n}',
  kidWho: '{kid} · {coach}',
  clash: 'Clashes with {what} at {time}',
  yourThing: 'your {noun}',
  kidThing: '{kid}’s {noun}',
  nothingYet: 'Nothing booked yet.',
  findCoach: 'Find a coach',
  newCoach: 'Add your first lesson time.',
  addFirst: 'Add your first lesson time',
  emptyTitle: 'Your bookings will appear here.',
  findCoaches: 'Find coaches',
  findCoachesSub: 'Compare rates and message a coach.',
  groupLessons: 'Group lessons',
  groupLessonsSub: 'See times, levels and open spots.',
  upToPlayers: 'up to {n} players',
  nPlayers: '{n} players',
  nNotPaid: '{n} not paid',
  onePlayer: '1 player',
  coachX: 'Coach {name}',
  rangeTooBig: 'Ask for at most 366 days at a time.',
  showLater: 'Show later',
  accept: 'Accept',
  decline: 'Decline',
  zone: '{zone}',
} as const

export const CALENDAR_NOUNS = { lesson: 'lesson', group: 'group lesson', hitting: 'paid hitting session', camp: 'camp', tournament: 'tournament' } as const

export function compactHour(label: string): string {
  return label.replace(/^(\d{1,2}) ([AP])M$/, (_, hour: string, half: string) => `${hour}${half.toLowerCase()}`)
}
