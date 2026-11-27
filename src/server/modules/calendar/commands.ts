import { z } from 'zod'
import { command } from '../../commands/define'
import { calendarFeed, resetCalendarFeed } from './feed'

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
}
