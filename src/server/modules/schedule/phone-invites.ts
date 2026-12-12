import { maybeOne, type Db } from '../../db'
import { fail, isUniqueViolation } from '../../errors'
import { businessNow } from '../../business-clock'
import { newId } from '../../ids'
import { consume } from '../../ratelimit'
import { BOOKING_COPY, formatMoney, PHONE_INVITE_COPY } from '@/lib/format'
import { lockSession, placeBooking } from '../bookings/engine'
import { isBlocked, eitherBlocked, providerUserId } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'
import { inviteUrl } from '../clients/clients'
import { enqueue } from '../notifications/outbox'
import { withinInviteTextBudget } from '../users/auth'
import { getPlayer, type Player } from '../users/players'
import { getOffering, type Offering } from './offerings'
import { clockText, daysText, lessonsNoun, notifySeries, seriesFrom } from './series-notice'

const TEXTS_PER_NUMBER_PER_DAY = 3
const TEXTS_PER_COACH_PER_DAY = 10
const TEXT_COOLDOWN_DAYS = 30
const DAY = 86_400

export async function inviteToLessons(t: Db, offering: Offering, player: Player, ids: string[], oneTime: boolean): Promise<{ id: string; status: string } | null> {
  let first: { id: string; status: string } | null = null
  for (const id of ids) {
    const placed = await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet: !oneTime })
    first ??= { id: placed.booking.id, status: placed.booking.status }
  }
  if (!oneTime && ids.length) {
    const session = await lockSession(t, ids[0])
    const from = await seriesFrom(t, ids, offering.timezone)
    const often = offering.repeatEveryWeeks > 1 ? `every-${offering.repeatEveryWeeks}-weeks` : 'weekly'
    const days = offering.repeatWeekdays?.length ? ` on ${daysText(offering.repeatWeekdays, true)}` : ''
    await notifySeries(t, ids, 'booking.invited', ({ you, name }) => `${session.providerName} added ${you ? 'you' : name} to ${often} ${lessonsNoun(offering.kind)}${days} at ${clockText(offering.startTime)}${from ? `, from ${from}` : ''}.`,
      `${offering.priceCents > 0 ? `${formatMoney(offering.priceCents)} each. ` : ''}${BOOKING_COPY.confirmAll.replace('{n}', String(ids.length))}.`, `${offering.id}:created`)
  }
  return first
}

export async function playerWithPhone(db: Db, phone: string): Promise<Player | null> {
  const row = await maybeOne<{ id: string }>(db,
    `SELECT p.id FROM users u JOIN players p ON p.user_id = u.id WHERE u.phone = $1 AND u.phone_verified_at IS NOT NULL`, [phone])
  return row ? getPlayer(db, row.id) : null
}

export async function holdForPhone(t: Db, providerId: string, offeringId: string, phone: string, name: string, delivered: boolean): Promise<{ inviteId: string; fresh: boolean }> {
  const existing = await maybeOne<{ id: string }>(t, `SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'`, [providerId, phone])
  const inviteId = existing?.id ?? newId('inv')
  const prior = await maybeOne<{ id: string }>(t, `SELECT invite_id AS id FROM offering_phone_invites WHERE offering_id = $1`, [offeringId])
  if (prior) {
    if (prior.id === inviteId) return { inviteId, fresh: false }
    throw fail.conflict('You already invited someone by phone to this session.', { reason: 'phone_already_invited' })
  }
  if (!existing) await t.query(`INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4)`, [inviteId, providerId, name, phone])
  try {
    await t.query(`INSERT INTO offering_phone_invites (offering_id, invite_id, delivered_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)`, [offeringId, inviteId, delivered])
  } catch (e) {
    if (isUniqueViolation(e, 'offering_phone_invites_pkey')) throw fail.conflict('You already invited someone by phone to this session.', { reason: 'phone_already_invited' })
    throw e
  }
  return { inviteId, fresh: true }
}

export async function textInvite(db: Db, inviteId: string, accountUserId: string | null, kind: 'lesson' | 'join' | 'event' = 'lesson', send = true): Promise<{ capped: boolean }> {
  const done = { capped: false }
  const invite = await maybeOne<{ providerId: string; phone: string; name: string; coach: string; slug: string; code: string; lastTexted: Date | null }>(db,
    `SELECT i.provider_id AS "providerId", i.phone, i.name, u.display_name AS coach, pr.slug, pr.invite_code AS code,
       (SELECT t.texted_at FROM invite_texts t WHERE t.provider_id = i.provider_id AND t.phone = i.phone) AS "lastTexted"
     FROM client_invites i JOIN providers pr ON pr.id = i.provider_id JOIN users u ON u.id = pr.user_id WHERE i.id = $1 AND i.status = 'pending'`, [inviteId])
  if (!invite) return done
  if (!(await consume(db, `invite-text:coach:${invite.providerId}`, TEXTS_PER_COACH_PER_DAY, DAY))) return { capped: true }
  if (!send || (invite.lastTexted && Date.now() - new Date(invite.lastTexted).getTime() < TEXT_COOLDOWN_DAYS * DAY * 1000)) return done
  if (!(await consume(db, `invite-text:number:${invite.phone}`, TEXTS_PER_NUMBER_PER_DAY, DAY))) return done
  if (!accountUserId && !(await withinInviteTextBudget(db))) return done
  const claimed = await db.query(
    `INSERT INTO invite_texts (provider_id, phone) VALUES ($1, $2)
     ON CONFLICT (provider_id, phone) DO UPDATE SET texted_at = now() WHERE invite_texts.texted_at <= now() - make_interval(days => $3) RETURNING phone`,
    [invite.providerId, invite.phone, TEXT_COOLDOWN_DAYS])
  if (!claimed.length) return done
  const link = inviteUrl(invite.slug, invite.code)
  if (accountUserId) {
    const join = kind === 'join'
    await enqueue(db, { userId: accountUserId, kind: 'invite.connect', title: (kind === 'event' ? PHONE_INVITE_COPY.eventNoticeTitle : join ? PHONE_INVITE_COPY.joinNoticeTitle : PHONE_INVITE_COPY.noticeTitle).replace('{coach}', invite.coach), body: kind === 'event' ? PHONE_INVITE_COPY.eventNoticeBody : join ? PHONE_INVITE_COPY.joinNoticeBody : PHONE_INVITE_COPY.noticeBody,
      link: new URL(link).pathname + new URL(link).search, dedupeKey: `phone-invite:${invite.providerId}:${accountUserId}:${Date.now()}` })
    return done
  }
  const first = plainWords(invite.name, 1, 20)
  const body = (kind === 'join' ? PHONE_INVITE_COPY.joinText : kind === 'event' ? PHONE_INVITE_COPY.eventText : PHONE_INVITE_COPY.text)
    .replace('{hi}', first ? PHONE_INVITE_COPY.hi.replace('{first}', first) : PHONE_INVITE_COPY.hiNoName)
    .replace('{coach}', plainWords(invite.coach, 4, 40) || PHONE_INVITE_COPY.yourCoach).replace('{link}', link)
  await db.query(
    `INSERT INTO invite_text_queue (provider_id, phone, body, prev_texted_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider_id, phone) DO UPDATE SET body = EXCLUDED.body, prev_texted_at = EXCLUDED.prev_texted_at, attempts = 0, next_attempt_at = now(), last_error = NULL`,
    [invite.providerId, invite.phone, body, invite.lastTexted])
  return done
}

function plainWords(text: string, words: number, max: number): string {
  const kept: string[] = []
  for (const word of text.trim().split(/\s+/)) {
    if (!/^[\p{L}'’-]+$/u.test(word)) break
    kept.push(word)
    if (kept.length === words) break
  }
  return kept.join(' ').slice(0, max).trim()
}

export async function deliverWaitingLessons(t: Db, providerId: string, userId: string, inviteIds: string[]): Promise<number> {
  if (!inviteIds.length) return 0
  const waiting = await t.query<{ offeringId: string }>(
    `UPDATE offering_phone_invites w SET delivered_at = now() FROM offerings o, client_invites i, users u
     WHERE w.invite_id = ANY($1::text[]) AND w.delivered_at IS NULL AND o.id = w.offering_id AND o.provider_id = $2
       AND i.id = w.invite_id AND u.id = $3 AND u.phone_verified_at IS NOT NULL AND u.phone = i.phone RETURNING w.offering_id AS "offeringId"`, [inviteIds, providerId, userId])
  const self = await maybeOne<{ id: string }>(t, `SELECT id FROM players WHERE user_id = $1`, [userId])
  const player = self ? await getPlayer(t, self.id) : null
  if (!waiting.length || !player || await isBlocked(t, providerId, userId)) return 0
  // Claim-time pair gate (unmatched-number invites can predate the block):
  // a pair-blocked joiner never gets waiting lessons. Flag-gated like every
  // other v3 gate so OFF stays exact 6.5.
  if (reportV3Enabled() && await eitherBlocked(t, await providerUserId(t, providerId), userId)) return 0
  let delivered = 0
  for (const { offeringId } of waiting) {
    const offering = await getOffering(t, offeringId)
    if (!offering || offering.status !== 'active') continue
    const ids = (await t.query<{ id: string }>(
      `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at`, [offeringId, businessNow()])).map((r) => r.id)
    if (!ids.length) continue
    await inviteToLessons(t, offering, player, ids, !offering.repeatWeekdays?.length && offering.slotsPerDay === 1)
    delivered += 1
  }
  return delivered
}
