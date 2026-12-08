import { z } from 'zod'
import { logger } from '@/lib/logger'
import { command } from '../../commands/define'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { bump } from '../../ratelimit'

export const SUPPORT_MESSAGE_MAX = 2000
const HOUR = 3600
const PER_HOUR = 5

export const supportCommands = {
  'support.send': command({
    summary: 'Send a message to Vamoverse support from your own account. It is saved for support to read; nothing is emailed or texted from here.',
    access: 'user',
    verifiedPhone: 'exempt',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ message: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX) }).strict(),
    run: async ({ actor, db }, { message }) => {
      if ((await bump(db, `support-message:${actor.userId}`, HOUR)) > PER_HOUR) {
        throw fail.rateLimited({ reason: 'rate_limited', retryAt: new Date(Date.now() + HOUR * 1000) }, 'You have sent a few messages already. Please try again in a little while.')
      }
      const id = newId('spm')
      const [row] = await db.query<{ createdAt: Date }>(
        `INSERT INTO support_messages (id, user_id, body) VALUES ($1, $2, $3) RETURNING created_at AS "createdAt"`, [id, actor.userId, message])
      logger.info('support.message_received', { id, userId: actor.userId, length: message.length })
      return { id, createdAt: row.createdAt }
    },
  }),
}
