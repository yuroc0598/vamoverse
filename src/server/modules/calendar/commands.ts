import { z } from 'zod'
import { command } from '../../commands/define'
import { calendarFeed, resetCalendarFeed } from './feed'
import { calendarProviderFeedCommands } from './provider-feed-commands'
import { allOfferings, calendarDays, calendarWeeks, coachNav, offeringsTab } from './coach'
import { calendarList } from './list'
import { todoList } from './todo-list'
import { todoItem, todoThread } from './todo-thread'
import { fixtureBusinessNow } from '../../business-clock'
import { everyoneCameToDay, everyoneCameToSession } from '../bookings/everyone-came'
import { requirePerms } from '../events/commands'
import { runEffects } from '../payments/settlement'
import { ATTENDANCE_COPY } from '@/lib/format'
import { fail } from '../../errors'
import { isoDate } from '../../schemas'

export const calendarCommands = {
  ...calendarProviderFeedCommands,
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

  'calendar.list': command({
    summary: 'Everything you’re part of for a date range (YYYY-MM-DD, at most 366 days, within 12 months back and ahead): lessons you teach, your own lessons, each kid’s, and camp days, including invites, requests, waitlist spots, held and unpaid ones. Each item has its time in your zone (pass timezone from the device), who it belongs to (for the person chips and colours), a pay tag, a status, a clash line, and the page to open. The pay tag is paid, not_paid, pay_at_court or sent. sent is the payer’s open “I paid” claim waiting for the other person; only this tag matches the payer’s Money row and detail orderStatus, and for a whole order its label names the whole order’s amount. paid, not_paid, pay_at_court and an item with no tag are unchanged from before.',
    access: 'user',
    mutates: false,
    input: z.object({ from: isoDate, to: isoDate, timezone: z.string().max(64).nullish() }),
    run: async ({ actor, db }, input) => {
      return calendarList(db, actor, input)
    },
  }),

  'todo.list': command({
    summary: 'To do: one list across everything you do. Each card says what’s waiting, carries its buttons (a command to run, or a page to open), and goes away once it’s dealt with. badge is the number of cards, each a thing waiting on you; money to send back lives in Money, not here. A card led by a person carries person with that person’s first name and a photo only where the viewer may see it, otherwise null.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      return todoList(db, actor, fixtureBusinessNow())
    },
  }),

  'todo.thread': command({
    summary: 'The To do thread pinned in Chat: count (open items), pinned (the Chat-list row: title, count, preview, time), open (oldest first) and done (history of what you completed through an item’s own button, newest first). Each item has a title, a short context line, the full sentence in detail, its time, and up to two buttons in todo.list’s shape (primary first). Items finish only through their own action; opening one completes nothing. done keeps 30 days and at most 50 items, and an item that just goes away (a cancelled lesson, an expired offer, someone else answering) leaves the list without a done entry.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => todoThread(db, actor, fixtureBusinessNow()),
  }),

  'todo.item': command({
    summary: 'One To do item, open or done, for its details screen (itemId from todo.thread). An item that is gone, or not yours, is not found.',
    access: 'user',
    mutates: false,
    input: z.object({ itemId: z.string().min(1).max(200) }),
    run: async ({ actor, db }, { itemId }) => todoItem(db, actor, itemId, fixtureBusinessNow()),
  }),

  'attendance.everyoneCame': command({
    summary: 'Mark everyone booked as there, in one step: a lesson (sessionId) or a camp day (eventId and dayId). Anyone already marked stays as marked.',
    access: 'user',
    mutates: true,
    input: z.object({ sessionId: z.string().optional(), eventId: z.string().optional(), dayId: z.string().optional() })
      .refine((v) => Boolean(v.sessionId) !== Boolean(v.eventId && v.dayId), 'Send sessionId, or eventId and dayId.'),
    run: async ({ actor, db }, { sessionId, eventId, dayId }) => {
      let marked: number
      if (sessionId) {
        if (!actor.providerId) throw fail.notFound('Session')
        const done = await everyoneCameToSession(db, actor.providerId, sessionId)
        await runEffects(db, done.effects)
        marked = done.marked
      } else {
        marked = await everyoneCameToDay(db, (await requirePerms(db, actor, eventId!, 'canAttendance')).event, dayId!, actor.userId)
      }
      const already = marked ? 0 : sessionId
        ? (await db.query(`SELECT 1 FROM bookings WHERE session_id = $1 AND status IN ('attended','no_show')`, [sessionId])).length
        : (await db.query(`SELECT 1 FROM event_attendance WHERE event_day_id = $1`, [dayId])).length
      return { marked, message: marked ? ATTENDANCE_COPY.done.replace('{n}', String(marked)) : already ? ATTENDANCE_COPY.already : ATTENDANCE_COPY.nobody }
    },
  }),

  'coach.nav': command({
    summary: 'The coach app layout: which tabs to show (Calendar, Lessons, Paid hitting, Camps & tournaments, Money) with badges, the add menu, the profile menu, unread notifications, and a note for Money when card payments are not set up.',
    access: 'provider',
    mutates: false,
    assistant: false,
    input: z.object({}),
    run: ({ actor, db }) => coachNav(db, actor.providerId, actor.userId),
  }),

  'calendar.days': command({
    summary: 'Your calendar for a date range (YYYY-MM-DD, your time zone, up to 42 days): every day with its title and everything on it in time order (lessons, group lessons, hitting, camp and tournament days) with who is coming, who hasn’t paid, and alerts. Each day also lists blocks: times you blocked off (once or weekly), labelled Busy; the note is only in timeOff.list. Each item also says whose side it is on (side: teach, play, family or other) and its booking state (state: confirmed, pending, unbooked or cancelled), and the result lists scopes for a display filter (All, I teach, I play) when there is more than one.',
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
    summary: 'The Lessons or Paid hitting tab: what is coming up in the next 14 days, and your weekly or one-time lesson types, each with a one-line summary.',
    access: 'provider',
    mutates: false,
    input: z.object({ kind: z.enum(['lessons', 'hitting']), schedule: z.enum(['weekly', 'once']).default('weekly') }),
    run: ({ actor, db }, { kind, schedule }) => offeringsTab(db, actor.providerId, actor.userId, kind, schedule),
  }),

  'offerings.all': command({
    summary: 'Me → Lessons or Paid hitting: every lesson type you’ve made of that kind, Private and invite-only included, and for lessons also the camps and tournaments you host. current is what hasn’t ended (drafts included), oldest start first, except that for lessons the everyday Private lesson (the generated Private title, open to adults, not assigned to anyone) comes first; past is what ended, stopped or was cancelled, newest first. type says which: offering (same card as the tab) or event (id, kind camp or match to open the camp page, summary with dates and price, priceText, cancelText, statusLabel). Every row also carries hasIncome: true when you have taken or are owed money here (your Me → Sessions $ badge); false means no badge. It is never an amount. Rows also carry the amount-free schedule text (whenText, no price) for the Sessions list; per-session ledger totals live on sessions.offered — existing price-carrying fields stay byte-identical for other clients.',
    access: 'provider',
    mutates: false,
    input: z.object({ kind: z.enum(['lessons', 'hitting']) }),
    run: ({ actor, db }, { kind }) => allOfferings(db, actor.providerId, actor.userId, kind),
  }),
}
