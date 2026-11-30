import { z } from 'zod'
import { command } from '../../commands/define'
import { calendarFeed, resetCalendarFeed } from './feed'
import { calendarDays, calendarWeeks, coachNav, offeringsTab } from './coach'
import { isoDate } from '../../schemas'

export const calendarCommands = {
  'calendar.feed': command({
    summary: 'Your private calendar link (Google Calendar or Apple Calendar) that keeps your whole schedule in sync. Created on first use.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: ({ actor, db }) => calendarFeed(db, actor.userId),
  }),

  'calendar.resetFeed': command({
    summary: 'Replace your calendar link; the old link stops working.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: ({ actor, db }) => resetCalendarFeed(db, actor.userId),
  }),

  'coach.nav': command({
    summary: 'The coach app layout: which tabs to show (Calendar, Lessons, Hitting, Camps & tournaments, Money) with badges, the add menu, the profile menu, unread notifications, and a note for Money when card payments are not set up.',
    access: 'provider',
    mutates: false,
    assistant: false,
    input: z.object({}),
    run: ({ actor, db }) => coachNav(db, actor.providerId, actor.userId),
  }),

  'calendar.days': command({
    summary: 'Your calendar for a date range (YYYY-MM-DD, your time zone, up to 42 days): every day with its title and everything on it in time order (lessons, group lessons, hitting, camp and tournament days) with who is coming, who hasn’t paid, and alerts.',
    access: 'provider',
    mutates: false,
    input: z.object({ from: isoDate, to: isoDate }),
    run: ({ actor, db }, { from, to }) => calendarDays(db, actor.providerId, actor.userId, from, to),
  }),

  'calendar.weeks': command({
    summary: 'Week summaries starting at the week that contains `from` (weekStart: 0 = Sunday … 6 = Saturday): hours on court, how many lessons of each kind, and the camps and tournaments that week.',
    access: 'provider',
    mutates: false,
    input: z.object({ from: isoDate, count: z.number().int().min(1).max(26).default(8), weekStart: z.number().int().min(0).max(6).default(0) }),
    run: ({ actor, db }, { from, count, weekStart }) => calendarWeeks(db, actor.providerId, actor.userId, from, count, weekStart),
  }),

  'offerings.tab': command({
    summary: 'The Lessons or Hitting tab: what is coming up in the next 14 days, and your weekly or one-time lesson types, each with a one-line summary.',
    access: 'provider',
    mutates: false,
    input: z.object({ kind: z.enum(['lessons', 'hitting']), schedule: z.enum(['weekly', 'once']).default('weekly') }),
    run: ({ actor, db }, { kind, schedule }) => offeringsTab(db, actor.providerId, actor.userId, kind, schedule),
  }),
}
