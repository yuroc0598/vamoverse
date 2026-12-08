import { z } from 'zod'
import { command } from '../../commands/define'
import { maybeOne } from '../../db'
import { readPreferences, writePreferences } from './preferences'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export const notificationCommands = {
  'notifications.list': command({
    summary: 'Your recent notifications (newest first) and how many are unread.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    input: z.object({ limit: z.number().int().min(1).max(100).default(30) }),
    run: async ({ actor, db }, { limit }) => {
      const items = await db.query<{ id: string; kind: string; title: string; body: string; link: string | null; readAt: Date | null; createdAt: Date }>(
        `SELECT id, kind, title, body, link, read_at AS "readAt", created_at AS "createdAt" FROM notifications
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [actor.userId, limit])
      const unread = await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [actor.userId])
      return { items, unread: unread?.n ?? 0 }
    },
  }),

  'notifications.markRead': command({
    summary: 'Mark all your notifications as read.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      await db.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [actor.userId])
      return { ok: true }
    },
  }),

  'notifications.preferences': command({
    summary: 'Your notification categories, reminders and quiet hours. A new account has everything on and quiet hours off.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => readPreferences(db, actor.userId),
  }),

  'notifications.setPreferences': command({
    summary: 'Change any of your notification categories, the 24-hour and 2-hour reminders, or quiet hours (HH:MM in your time zone). Quiet hours hold push only; other channels are unchanged.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({
      messages: z.boolean().optional(),
      groupUpdates: z.boolean().optional(),
      bookings: z.boolean().optional(),
      payments: z.boolean().optional(),
      invites: z.boolean().optional(),
      reminder24h: z.boolean().optional(),
      reminder2h: z.boolean().optional(),
      quietHours: z.boolean().optional(),
      quietFrom: z.string().regex(TIME).optional(),
      quietTo: z.string().regex(TIME).optional(),
    }).strict(),
    run: async ({ actor, db }, input) => writePreferences(db, actor.userId, input),
  }),
}
