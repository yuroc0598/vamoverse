import { logger } from '@/lib/logger'
import { DEFAULT_TIME_ZONE } from '@/lib/time'
import { appUrl } from '../../config'
import { tx, type Db } from '../../db'
import { devicesFor, forgetDevice } from '../devices/devices'
import { loadActor } from '../users/accounts'
import { iconCounts } from '../users/tabs'
import { sendEmail, sendPush, sendSms } from './channels'
import { deliverPhoneChangeNotices } from './phone-change-notices'
import { currentStart, isTimedKind, timely } from './occurrence'
import { DEFAULT_PREFERENCES, kindEnabled, quietUntil, readPreferencesFor } from './preferences'

const SMS_KINDS = new Set([
  'session.cancelled', 'session.moved', 'waitlist.offered', 'waitlist.confirmed', 'booking.invited',
  'reminder.2h', 'payment.failed', 'payment.card_needed', 'booking.requested', 'message.broadcast', 'payment.reminder',
  'event.waitlist_offered', 'event.waitlist_confirmed', 'event.withdrawn', 'event.day_moved', 'event.day_cancelled', 'event.cancelled', 'event.location_changed',
  'draw.published', 'match.scheduled', 'booking.confirm_reminder', 'booking.partly_confirmed', 'session.move_reminder', 'invite.event', 'invite.offering',
])

const MAX_ATTEMPTS = 5

interface Due {
  id: string
  userId: string
  kind: string
  title: string
  body: string
  link: string | null
  emailStatus: string
  smsStatus: string
  pushStatus: string
  attempts: number
  email: string | null
  phone: string | null
  notifyEmail: boolean
  notifySms: boolean
  notifyPush: boolean
  timezone: string | null
  dedupeKey: string | null
  createdAt: Date
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function renderEmail(n: Pick<Due, 'title' | 'body' | 'link'>) {
  const url = n.link ? `${appUrl()}${n.link}` : appUrl()
  const text = `${n.body}\n\n${url}\n\nVamoverse · Manage notifications in Settings.`
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#FAF9F6;padding:24px">
  <div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:24px;border:1px solid #eee">
    <h1 style="font-size:18px;margin:0 0 8px">${escapeHtml(n.title)}</h1>
    <p style="font-size:15px;line-height:1.5;color:#333">${escapeHtml(n.body)}</p>
    <p><a href="${url}" style="display:inline-block;background:#D95D39;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600">Open</a></p>
    <p style="font-size:12px;color:#888">Vamoverse · Manage notifications in Settings.</p>
  </div></body></html>`
  return { subject: n.title, text, html }
}

export function renderSms(n: Pick<Due, 'title' | 'body' | 'link'>): string {
  const url = n.link ? ` ${appUrl()}${n.link}` : ''
  const message = `${n.title}. ${n.body}`
  return (message.length > 280 ? `${message.slice(0, 277)}…` : message) + url
}

export async function deliverPending(db: Db, limit = 50): Promise<number> {
  const due = await tx((t) => t.query<Due>(
    `UPDATE notifications n SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes'
     FROM users u
     WHERE n.id IN (SELECT id FROM notifications WHERE (email_status = 'pending' OR sms_status = 'pending' OR push_status = 'pending')
                      AND next_attempt_at <= now()
                    ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       AND u.id = n.user_id
     RETURNING n.id, n.user_id AS "userId", n.kind, n.title, n.body, n.link, n.email_status AS "emailStatus", n.sms_status AS "smsStatus",
       n.push_status AS "pushStatus", n.attempts,
       u.email, CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone END AS phone, u.notify_email AS "notifyEmail", u.notify_sms AS "notifySms",
       u.notify_push AS "notifyPush", u.timezone, n.dedupe_key AS "dedupeKey", n.created_at AS "createdAt"`, [limit]))

  const preferences = await readPreferencesFor(db, [...new Set(due.map((n) => n.userId))])
  for (const n of due) {
    let email = n.emailStatus
    let sms = n.smsStatus
    let push = n.pushStatus
    const errors: string[] = []
    const chosen = preferences.get(n.userId) ?? DEFAULT_PREFERENCES
    const wanted = kindEnabled(chosen, n.kind)
    const now = new Date()
    let timelinessUnknown = false
    let holdUntil = wanted && push === 'pending' ? quietUntil(now, n.timezone ?? DEFAULT_TIME_ZONE, chosen) : null
    if (wanted && push === 'pending' && isTimedKind(n.kind)) {
      try {
        if (!timely(await currentStart(db, n), holdUntil ?? now)) { push = 'skipped'; holdUntil = null }
      } catch (e) { errors.push(String(e)); timelinessUnknown = true }
    }
    if (!wanted) {
      if (email === 'pending') email = 'skipped'
      if (sms === 'pending') sms = 'skipped'
      if (push === 'pending') push = 'skipped'
    }
    if (email === 'pending') {
      if (!n.email || !n.notifyEmail) email = 'skipped'
      else {
        try { await sendEmail({ to: n.email, ...renderEmail(n) }); email = 'sent' } catch (e) { errors.push(String(e)) }
      }
    }
    if (sms === 'pending') {
      if (!n.phone || !n.notifySms || !SMS_KINDS.has(n.kind)) sms = 'skipped'
      else {
        try { sms = (await sendSms(n.phone, renderSms(n))) ? 'sent' : 'skipped' } catch (e) { errors.push(String(e)) }
      }
    }
    if (push === 'pending' && !holdUntil && !timelinessUnknown) {
      try { push = await deliverPush(db, n) } catch (e) { errors.push(String(e)) }
    }
    const giveUp = n.attempts >= MAX_ATTEMPTS
    if (giveUp) {
      if (email === 'pending') email = 'failed'
      if (sms === 'pending') sms = 'failed'
      if (push === 'pending' && !holdUntil) push = 'failed'
    }
    const held = holdUntil && push === 'pending' && !errors.length ? holdUntil : null
    if (errors.length) logger.warn('notify.delivery_error', { notificationId: n.id, attempts: n.attempts, errors })
    await db.query(
      `UPDATE notifications SET email_status = $2, sms_status = $3, push_status = $4, last_error = $5,
         next_attempt_at = CASE WHEN $7::timestamptz IS NULL THEN now() + make_interval(mins => $6) ELSE $7::timestamptz END,
         attempts = attempts - $8 WHERE id = $1`,
      [n.id, email, sms, push, errors.join(' | ').slice(0, 500) || null, 2 ** Math.min(n.attempts, 6), held, held ? 1 : 0])
  }
  await deliverInviteTexts(db, limit)
  try {
    await deliverPhoneChangeNotices(db)
  } catch (error) {
    logger.warn('notify.phone_change_notices_failed', { error })
  }
  return due.length
}

export async function deliverInviteTexts(db: Db, limit = 50): Promise<number> {
  const due = await tx((t) => t.query<{ providerId: string; phone: string; body: string; prevTextedAt: Date | null; attempts: number }>(
    `UPDATE invite_text_queue q SET attempts = q.attempts + 1, next_attempt_at = now() + interval '10 minutes'
     WHERE (q.provider_id, q.phone) IN (SELECT provider_id, phone FROM invite_text_queue WHERE next_attempt_at <= now() ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING q.provider_id AS "providerId", q.phone, q.body, q.prev_texted_at AS "prevTextedAt", q.attempts`, [limit]))
  for (const q of due) {
    let sent = false
    let error: string | null = null
    try { sent = await sendSms(q.phone, q.body) } catch (e) { error = String(e).slice(0, 500) }
    if (!sent && error && q.attempts < MAX_ATTEMPTS) {
      await db.query(`UPDATE invite_text_queue SET last_error = $3, next_attempt_at = now() + make_interval(mins => $4) WHERE provider_id = $1 AND phone = $2`,
        [q.providerId, q.phone, error, 2 ** Math.min(q.attempts, 6)])
      continue
    }
    await tx(async (t) => {
      await t.query(`DELETE FROM invite_text_queue WHERE provider_id = $1 AND phone = $2`, [q.providerId, q.phone])
      if (sent) return
      if (q.prevTextedAt) await t.query(`UPDATE invite_texts SET texted_at = $3 WHERE provider_id = $1 AND phone = $2`, [q.providerId, q.phone, q.prevTextedAt])
      else await t.query(`DELETE FROM invite_texts WHERE provider_id = $1 AND phone = $2`, [q.providerId, q.phone])
    })
  }
  return due.length
}

async function deliverPush(db: Db, n: Due): Promise<'sent' | 'skipped'> {
  if (!n.notifyPush) return 'skipped'
  const devices = await devicesFor(db, n.userId)
  if (!devices.length) return 'skipped'
  const actor = await loadActor(db, n.userId)
  if (!actor) return 'skipped'
  const unread = (await iconCounts(db, actor)).total
  let sent = false
  let failure: unknown = null
  for (const device of devices) {
    try {
      const result = await sendPush({ token: device.token, environment: device.environment, title: n.title, body: n.body, link: n.link, badge: unread })
      if (result === 'skipped') return 'skipped'
      if (result === 'gone') await forgetDevice(db, device.token)
      else sent = true
    } catch (error) {
      failure = error
    }
  }
  if (sent || !failure) return sent ? 'sent' : 'skipped'
  throw failure
}
