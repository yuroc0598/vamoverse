import { formatMoney, TODO_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { openClaims } from '../payments/claims-list'
import { openClaimChecks } from '../payments/claim-checks'
import { listToRefund } from '../payments/refunds-due'
import { moneySummary } from '../payments/account'
import { providerTimeZone } from './profile'

export interface TodoRow {
  kind: 'claim_check' | 'claim' | 'waiting' | 'not_paid' | 'send_back'
  text: string
  actionLabel: string | null
  href: string
  bookingId: string | null
  registrationId: string | null
  sessionId: string | null
  eventId: string | null
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name

export async function coachTodo(db: Db, providerId: string): Promise<{ title: string; rows: TodoRow[] } | null> {
  const [checks, claims, refunds, money, timeZone] = await Promise.all([openClaimChecks(db, providerId), openClaims(db, providerId), listToRefund(db, providerId), moneySummary(db, providerId), providerTimeZone(db, providerId)])
  const waiting = await db.query<{ bookingId: string | null; registrationId: string | null; sessionId: string | null; eventId: string | null; playerName: string; title: string; startsAt: Date; timezone: string }>(
    `SELECT * FROM (
       SELECT DISTINCT ON (b.session_id) b.id AS "bookingId", NULL::text AS "registrationId", b.session_id AS "sessionId", NULL::text AS "eventId", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       WHERE b.provider_id = $1 AND b.status = 'waitlisted' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       ORDER BY b.session_id, b.waitlisted_at, b.created_at, b.id) l
     UNION ALL
     SELECT * FROM (
       SELECT DISTINCT ON (r.option_id) NULL::text, r.id, NULL::text, e.id, r.player_name, e.title,
         (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled'), e.timezone
       FROM event_registrations r JOIN events e ON e.id = r.event_id
       WHERE e.creator_provider_id = $1 AND r.status = 'waitlisted' AND e.status = 'published'
         AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz)
       ORDER BY r.option_id, r.created_at, r.id) c
     ORDER BY 7, 1, 2`, [providerId, businessNow()])
  const ids = (r: Partial<TodoRow>) => ({ bookingId: r.bookingId ?? null, registrationId: r.registrationId ?? null, sessionId: r.sessionId ?? null, eventId: r.eventId ?? null })
  const rows: TodoRow[] = [
    ...checks.map((c) => ({ kind: 'claim_check' as const, text: c.text, actionLabel: TODO_COPY.answer, href: '/money', ...ids(c) })),
    ...(claims?.rows ?? []).map((c) => ({
      kind: 'claim' as const, text: TODO_COPY.claimFor.replace('{said}', `${c.payerName} ${c.text.charAt(0).toLowerCase()}${c.text.slice(1)}`)
        .replace('{whose}', c.payerName === c.playerName ? '' : `${first(c.playerName)}’s `).replace('{title}', c.title.split(' · ')[0]),
      actionLabel: TODO_COPY.check, href: '/money', ...ids(c),
    })),
    ...waiting.map((w) => ({
      kind: 'waiting' as const, text: TODO_COPY.waiting.replace('{name}', w.playerName).replace('{title}', w.title),
      actionLabel: TODO_COPY.admit, href: w.sessionId ? `/sessions/${w.sessionId}` : `/events/${w.eventId}`, ...ids(w),
    })),
    ...money.owed.filter((o) => !o.sentClaim).map((o) => ({
      kind: 'not_paid' as const,
      text: TODO_COPY.notPaid.replace('{name}', o.playerName).replace('{date}', formatDateTime(o.startsAt, timeZone, { hour: undefined, minute: undefined })).replace('{amount}', formatMoney(o.amountCents)),
      actionLabel: null, href: '/money', ...ids({ bookingId: o.bookingId, sessionId: o.sessionId }),
    })),
    ...refunds.map((r) => ({
      kind: 'send_back' as const, text: TODO_COPY.sendBack.replace('{name}', first(r.payerName)).replace('{amount}', formatMoney(r.amountCents)).replace('{method}', SENT_BY[r.method]),
      actionLabel: null, href: '/money', ...ids(r),
    })),
  ]
  return rows.length ? { title: TODO_COPY.title.replace('{n}', String(rows.length)), rows } : null
}

const SENT_BY: Record<string, string> = { venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' }
