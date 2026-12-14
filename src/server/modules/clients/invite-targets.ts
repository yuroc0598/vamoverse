import { z } from 'zod'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { checkEligibility } from '../bookings/eligibility'
import { SEAT_SQL } from '../bookings/status'
import { isConnected } from '../connections/connections'
import { eventCards } from '../events/lists'
import { eligibilityFor, limitsFor, listOptions } from '../events/views'
import { getEventRow, REG_OPEN_SQL } from '../events/events'
import { weeklyText } from '../messaging/subtitles'
import { getSession } from '../schedule/sessions'
import { getPlayer } from '../users/players'
import { eitherBlocked } from './blocks'
import { FIND_CARD_COPY, formatMoney } from '@/lib/format'
import { eventDateRange } from '@/lib/events-format'
import { formatSessionRange } from '@/lib/time'

export const inviteTargetsInput = z.object({ playerId: z.string() })

export type PrivateInviteReason = 'not_offered' | 'setup_incomplete' | 'unavailable'

export interface InviteTargets {
  player: { id: string; displayName: string; isChild: boolean; guardianName: string | null }
  private: { available: boolean; reason: PrivateInviteReason | null; lengthMinutes: number | null; priceText: string | null }
  groups: { offeringId: string; title: string; subtitle: string; kind: 'group' | 'semi_private'; nextSessionId: string; nextStartsAt: string; eligible: true }[]
  events: { eventId: string; title: string; dateText: string; eligible: true }[]
}

const MAX_GROUPS = 20

export async function inviteTargets(db: Db, provider: { providerId: string; userId: string }, input: z.output<typeof inviteTargetsInput>): Promise<InviteTargets> {
  const link = await maybeOne<{ displayName: string; guardianName: string | null; contactUserId: string; junior: boolean }>(db,
    `SELECT p.display_name AS "displayName", g.display_name AS "guardianName", COALESCE(p.guardian_user_id, p.user_id) AS "contactUserId", p.guardian_user_id IS NOT NULL AS junior
     FROM clients c JOIN players p ON p.id = c.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
     WHERE c.provider_id = $1 AND c.player_id = $2 AND c.status = 'active' AND p.removed_at IS NULL`, [provider.providerId, input.playerId])
  const player = link ? await getPlayer(db, input.playerId) : null
  if (!link || !player) throw fail.notFound('Student')
  const shown = { id: player.id, displayName: link.displayName, isChild: link.junior, guardianName: link.junior ? link.guardianName : null }
  const none: InviteTargets = { player: shown, private: { available: false, reason: 'unavailable', lengthMinutes: null, priceText: null }, groups: [], events: [] }
  if (await eitherBlocked(db, provider.userId, link.contactUserId)) return none
  return {
    player: shown,
    private: await privateTarget(db, provider, link.contactUserId),
    groups: await groupTargets(db, provider.providerId, player),
    events: await eventTargets(db, provider.providerId, player),
  }
}

async function privateTarget(db: Db, provider: { providerId: string; userId: string }, contactUserId: string): Promise<InviteTargets['private']> {
  const no = (reason: PrivateInviteReason): InviteTargets['private'] => ({ available: false, reason, lengthMinutes: null, priceText: null })
  if (!(await isConnected(db, provider.userId, contactUserId))) return no('unavailable')
  const row = await maybeOne<{ coaching: boolean; rateCents: number | null; minutes: number | null; hours: boolean }>(db,
    `SELECT pr.offers_coaching AS coaching, pr.rate_private_cents AS "rateCents", pr.private_minutes AS minutes,
       EXISTS (SELECT 1 FROM provider_hours ph WHERE ph.provider_id = pr.id) AS hours
     FROM providers pr WHERE pr.id = $1`, [provider.providerId])
  if (!row?.coaching) return no('not_offered')
  if (row.rateCents === null || row.minutes === null || !row.hours) return no('setup_incomplete')
  return { available: true, reason: null, lengthMinutes: row.minutes, priceText: row.rateCents > 0 ? formatMoney(row.rateCents) : FIND_CARD_COPY.free }
}

async function groupTargets(db: Db, providerId: string, player: NonNullable<Awaited<ReturnType<typeof getPlayer>>>): Promise<InviteTargets['groups']> {
  const rows = await db.query<{ offeringId: string; kind: 'group' | 'semi_private'; title: string; weekdays: number[] | null; startTime: string; sessionId: string }>(
    `SELECT o.id AS "offeringId", o.kind, o.title, o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", ns.id AS "sessionId"
     FROM offerings o
     JOIN LATERAL (SELECT s.id, s.starts_at FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at LIMIT 1) ns ON true
     WHERE o.provider_id = $1 AND o.status = 'active' AND o.kind IN ('group', 'semi_private')
       AND NOT EXISTS (SELECT 1 FROM bookings b JOIN sessions bs ON bs.id = b.session_id
         WHERE b.offering_id = o.id AND b.player_id = $2 AND b.status IN ('confirmed','invited','requested','held') AND bs.starts_at > $3::timestamptz)
     ORDER BY ns.starts_at, o.id LIMIT 50`, [providerId, player.id, businessNow()])
  const out: InviteTargets['groups'] = []
  for (const r of rows) {
    const session = await getSession(db, r.sessionId)
    if (!session || session.capacity - session.seatsTaken <= 0) continue
    const sameGender = session.discipline === 'mixed_doubles' && player.gender
      ? (await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status IN ${SEAT_SQL} AND p.gender = $2`, [session.id, player.gender]))!.n
      : 0
    if (!checkEligibility(session, player, sameGender).ok) continue
    out.push({
      offeringId: r.offeringId, title: r.title, kind: r.kind,
      subtitle: r.weekdays?.length ? weeklyText(r.weekdays, r.startTime) : formatSessionRange(session.startsAt, session.endsAt, session.timezone),
      nextSessionId: session.id, nextStartsAt: new Date(session.startsAt).toISOString(), eligible: true,
    })
    if (out.length >= MAX_GROUPS) break
  }
  return out
}

async function eventTargets(db: Db, providerId: string, player: NonNullable<Awaited<ReturnType<typeof getPlayer>>>): Promise<InviteTargets['events']> {
  const out: InviteTargets['events'] = []
  for (const card of await eventCards(db, providerId)) {
    if (!card.open || !card.startDate) continue
    if (await maybeOne(db, `SELECT 1 FROM event_registrations r WHERE r.event_id = $1 AND r.player_id = $2 AND r.status IN ${REG_OPEN_SQL}`, [card.id, player.id])) continue
    const row = await getEventRow(db, card.id)
    if (!row) continue
    const ageOnDate = row.kind === 'match' ? `${card.startDate.slice(0, 4)}-12-31` : card.startDate
    const what = row.kind === 'match' ? 'division' as const : 'camp' as const
    const fits = (await listOptions(db, row)).some((o) => eligibilityFor(limitsFor(row, o), player, { ageOnDate, seatsLeft: Math.max(1, o.seatsLeft), open: true, alreadyRegistered: false, what }).eligible)
    if (!fits) continue
    out.push({ eventId: card.id, title: card.title, dateText: eventDateRange(card.startDate, card.endDate ?? card.startDate), eligible: true })
  }
  return out
}
