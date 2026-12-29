export type CalendarKind = 'lesson' | 'group_lesson' | 'hitting' | 'camp' | 'tournament' | 'booking'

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
  today: 'Today · {date}',
  tomorrow: 'Tomorrow · {date}',
  free: 'Free',
  noOneBooked: 'No one booked yet',
  offeredWho: 'Spot offered',
  cancelled: 'Cancelled',
  byWeek: 'By week',
} as const

export const MONEY_NOTICE = 'Set up card payments to take cards and sell packages'

export const CALENDAR_LIST_COPY = {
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
  nothingThisWeek: 'Nothing this week.',
  notPaid: 'Not paid',
  paySentShort: 'Payment sent',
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
  showLater: 'Show later',
} as const

export function compactHour(label: string): string {
  return label.replace(/^(\d{1,2}) ([AP])M$/, (_, hour: string, half: string) => `${hour}${half.toLowerCase()}`)
}
