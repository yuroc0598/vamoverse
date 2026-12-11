import { z } from 'zod'
import { command } from '../../commands/define'
import { availabilityDaysInput, readAvailabilitySnapshot } from './derive'
import { availabilityOpenInput, openAvailability } from './open'
import { slotQuote } from './slot-quote'
import { businessNow } from '../../business-clock'
import { addAvailability, availabilityAddInput, availabilityBlockInput, availabilityEditInput, availabilityGapInput, availabilityRemoveInput, blockAvailability, editAvailability, removeAvailability, setAvailabilityGap } from './write'

export const availabilityCommands = {
  'availability.open': command({
    summary: 'A coach or paid hitter’s open times for booking, day by day (hourly starts in their time zone, up to 42 days) with price, length and court, plus the next date with an open time. Each slot has a slotToken to pass to bookings.bookTime. Same neutral answer when nothing can be booked. forPlayerId is one of your juniors.',
    access: 'public',
    mutates: false,
    input: availabilityOpenInput,
    run: ({ actor, db }, input) => openAvailability(db, actor, input, businessNow()),
  }),

  'availability.slotQuote': command({
    summary: 'Payment options for one availability slot: accepted methods with quote, suggested method, prepaid credit balance, and whether the slot is still bookable.',
    access: 'public',
    mutates: false,
    input: z.object({ slotToken: z.string().min(20).max(1200) }),
    run: ({ actor, db }, { slotToken }) => slotQuote(db, actor, slotToken, businessNow()),
  }),

  'availability.days': command({
    summary: 'When you are available, day by day (YYYY-MM-DD, your time zone, up to 42 days): your weekly hours and one-time times minus everything already on your calendar, with the court each time uses and the revision to send back when you change it. Pass role when you offer both private lessons and paid hitting. Read-only.',
    access: 'provider',
    mutates: false,
    chatBoundary: 'web-session-if-sent',
    input: availabilityDaysInput,
    run: ({ actor }, input) => readAvailabilitySnapshot(actor.providerId, input, businessNow()),
  }),

  'availability.add': command({
    summary: 'Make one time available: once, or every week from that date. Times are UTC instants (Z); date is the provider-local day. Send the revision from availability.days. Returns the refreshed days.',
    access: 'provider',
    mutates: true,
    input: availabilityAddInput,
    run: ({ actor, db }, input) => addAvailability(db, actor.providerId, input, businessNow),
  }),

  'availability.block': command({
    summary: 'Block this time (Busy): once, or every week from that date, optionally until a date at least a week later, with a note only you see. Times are UTC instants (Z); date is the provider-local day. Send the revision from availability.days. Refuses a time that has passed and any overlap with a booking, other Busy or an Available block, and never clips or rewrites them. Returns the refreshed days (Busy shows no note).',
    access: 'provider',
    mutates: true,
    input: availabilityBlockInput,
    run: ({ actor, db }, input) => blockAvailability(db, actor.providerId, input, businessNow),
  }),

  'availability.edit': command({
    summary: 'Change one Available time: just this date (scope once) or every week. visible is the exact UTC span you selected; next is the new span. Send the revision from availability.days. Returns the refreshed days.',
    access: 'provider',
    mutates: true,
    input: availabilityEditInput,
    run: ({ actor, db }, input) => editAvailability(db, actor.providerId, input, businessNow),
  }),

  'availability.setGap': command({
    summary: 'Change only the time you keep between lessons (0, 15 or 30 minutes). Send the revision from availability.days; if your calendar changed since, nothing is saved and you get a conflict (stale_revision) carrying the current read. Choosing the value you already have changes nothing and keeps the revision. Weekly hours, availability, time off and everything else stay as they are. Returns the same read as availability.days (including gapMinutes and the new revision) for the days in range, or today when range is left out; role and range only shape that read.',
    access: 'provider',
    mutates: true,
    chatBoundary: 'web-session',
    input: availabilityGapInput,
    run: ({ actor, db }, input) => setAvailabilityGap(db, actor.providerId, input, businessNow),
  }),

  'availability.remove': command({
    summary: 'Remove the selected part of an Available time: just this date (scope once) or every week. visible is the exact UTC span you selected. Send the revision from availability.days. Returns the refreshed days.',
    access: 'provider',
    mutates: true,
    input: availabilityRemoveInput,
    run: ({ actor, db }, input) => removeAvailability(db, actor.providerId, input, businessNow),
  }),
}
