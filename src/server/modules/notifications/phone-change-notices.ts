import { logger } from '@/lib/logger'
import { devCodes, smsMode } from '../../config'
import type { Db } from '../../db'
import { tx } from '../../db'
import { withinTextBudget } from '../users/auth'
import { sendEmail, sendSms } from './channels'

const MAX_ATTEMPTS = 5
const REDACTED = 'redacted'

interface Due {
  id: string
  userId: string
  prevPhone: string
  prevEmail: string | null
  last4: string
  smsStatus: string
  emailStatus: string
  smsCharged: boolean
  attempts: number
}

const NOTICE_SUBJECT = 'Your Vamoverse mobile number changed'
const noticeText = (last4: string) => `The mobile number on your Vamoverse account changed to one ending in ${last4}. If you didn’t make this change, contact Vamoverse support.`

function noticeHtml(last4: string): string {
  return `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#FAF9F6;padding:24px"><div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:24px;border:1px solid #eee"><h1 style="font-size:18px;margin:0 0 8px">${NOTICE_SUBJECT}</h1><p style="font-size:15px;line-height:1.5;color:#333">${noticeText(last4)}</p></div></body></html>`
}

const terminal = (status: string) => status !== 'pending'

export function safeProviderError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const status = /^(Twilio|Resend)\s+(\d{3})/i.exec(message)
  if (status) return `${status[1].toLowerCase()}_${status[2]}`
  const name = error instanceof Error && /^[A-Za-z]+$/.test(error.name) ? error.name : 'Error'
  return `provider_error_${name}`.replace(/\d{6,}/g, '')
}

export async function deliverPhoneChangeNotices(db: Db, limit = 20): Promise<number> {
  const due = await tx((t) => t.query<Due>(
    `UPDATE phone_change_notices n SET attempts = n.attempts + 1, next_attempt_at = now() + interval '10 minutes'
     WHERE n.id IN (SELECT id FROM phone_change_notices WHERE (sms_status = 'pending' OR email_status = 'pending') AND next_attempt_at <= now()
                    ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING n.id, n.user_id AS "userId", n.prev_phone AS "prevPhone", n.prev_email AS "prevEmail", n.new_phone_last4 AS last4,
       n.sms_status AS "smsStatus", n.email_status AS "emailStatus", n.sms_charged AS "smsCharged", n.attempts`, [limit]))
  for (const n of due) {
    let sms = n.smsStatus
    let email = n.emailStatus
    const errors: string[] = []
    const giveUp = n.attempts >= MAX_ATTEMPTS
    if (sms === 'pending') {
      if (smsMode() === 'off') {
        sms = 'failed'
        await db.query(`UPDATE phone_change_notices SET sms_status = 'failed', sms_reason = 'delivery_off' WHERE id = $1`, [n.id])
        logger.error('phone_change.notice_sms_not_sent', { noticeId: n.id, userId: n.userId })
      } else {
        let allowed = true
        if (!n.smsCharged) {
          allowed = devCodes() ? true : await withinTextBudget(db)
          await db.query(`UPDATE phone_change_notices SET sms_charged = true${allowed ? '' : `, sms_status = 'skipped', sms_reason = 'budget'`} WHERE id = $1`, [n.id])
          if (!allowed) {
            sms = 'skipped'
            logger.warn('phone_change.notice_sms_suppressed', { noticeId: n.id, userId: n.userId, reason: 'budget' })
          }
        }
        if (allowed) {
          try {
            if (await sendSms(n.prevPhone, noticeText(n.last4))) sms = 'sent'
            else {
              sms = 'failed'
              logger.error('phone_change.notice_sms_not_sent', { noticeId: n.id, userId: n.userId })
            }
            await db.query(`UPDATE phone_change_notices SET sms_status = $2 WHERE id = $1`, [n.id, sms])
          } catch (error) {
            errors.push(safeProviderError(error))
          }
        }
      }
    }
    if (email === 'pending') {
      if (!n.prevEmail) {
        email = 'skipped'
        await db.query(`UPDATE phone_change_notices SET email_status = 'skipped' WHERE id = $1`, [n.id])
      } else {
        try {
          await sendEmail({ to: n.prevEmail, subject: NOTICE_SUBJECT, text: noticeText(n.last4), html: noticeHtml(n.last4) })
          email = 'sent'
          await db.query(`UPDATE phone_change_notices SET email_status = 'sent' WHERE id = $1`, [n.id])
        } catch (error) {
          errors.push(safeProviderError(error))
        }
      }
    }
    if (giveUp) {
      if (sms === 'pending') sms = 'failed'
      if (email === 'pending') email = 'failed'
      if (errors.length) logger.error('phone_change.notice_failed', { noticeId: n.id, userId: n.userId, attempts: n.attempts })
    } else if (errors.length) logger.warn('phone_change.notice_retry', { noticeId: n.id, userId: n.userId, attempts: n.attempts })
    await db.query(
      `UPDATE phone_change_notices SET sms_status = $2, email_status = $3, last_error = $4, next_attempt_at = now() + make_interval(mins => $5) WHERE id = $1`,
      [n.id, sms, email, errors.join(' | ').slice(0, 300) || null, 2 ** Math.min(n.attempts, 6)])
    if (terminal(sms) && terminal(email)) {
      await db.query(`UPDATE phone_change_notices SET prev_email = NULL, prev_phone = $2, last_error = NULL WHERE id = $1`, [n.id, REDACTED])
    }
  }
  await db.query(`DELETE FROM phone_change_notices WHERE created_at < now() - interval '30 days' AND sms_status <> 'pending' AND email_status <> 'pending'`)
  await db.query(`DELETE FROM phone_change_challenges WHERE expires_at < now() - interval '1 day'`)
  return due.length
}
