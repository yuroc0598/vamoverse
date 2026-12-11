import { formatMoney, HOLD_COPY, nameList } from '@/lib/format'
import { formatTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'

export interface HeldNotice { expiresAt: Date; text: string; payLabel: string; letGoLabel: string }

const clock = (at: Date, timeZone: string) => formatTime(at, timeZone).replace(/\u202f/g, ' ')

function heldNotice(expiresAt: Date | null, timeZone: string, now = Date.now()): HeldNotice | null {
  if (!expiresAt || new Date(expiresAt).getTime() <= now) return null
  return { expiresAt, text: HOLD_COPY.held.replace('{time}', clock(new Date(expiresAt), timeZone)), payLabel: HOLD_COPY.payNow, letGoLabel: HOLD_COPY.letGo }
}

export async function heldFor(db: Db, col: 'booking_id' | 'registration_id', id: string, expiresAt: Date | null, timeZone: string, kid: string | null, now = Date.now()): Promise<HeldNotice | null> {
  const base = heldNotice(expiresAt, timeZone, now)
  if (!base) return null
  const pending = await maybeOne<{ purpose: string; cents: number; names: string[] }>(db,
    `SELECT p.purpose, sum(g.amount_cents + g.processing_fee_cents)::int AS cents, array_agg(COALESCE(b.player_name, r.player_name) ORDER BY COALESCE(b.order_position, r.order_position), g.created_at, g.id) AS names
     FROM payments p JOIN payments g ON g.status = 'pending' AND (g.id = COALESCE(p.checkout_lead_id, p.id) OR g.checkout_lead_id = COALESCE(p.checkout_lead_id, p.id))
     LEFT JOIN bookings b ON b.id = g.booking_id LEFT JOIN event_registrations r ON r.id = g.registration_id
     WHERE p.${col} = $1 AND p.status = 'pending' GROUP BY p.id, p.purpose, p.created_at ORDER BY p.created_at DESC, p.id DESC LIMIT 1`, [id])
  const names = [...new Set((pending?.names ?? []).filter(Boolean).map((n) => n.trim().split(/\s+/)[0]))]
  const whose = names.length > 1 ? HOLD_COPY.several.replace('{names}', nameList(names)) : kid ? HOLD_COPY.kids.replace('{kid}', kid) : HOLD_COPY.your
  const fill = (text: string) => text.replace('{whose}', whose).replace('{time}', clock(new Date(expiresAt!), timeZone))
  if (pending?.purpose === 'card_setup') return { ...base, text: fill(HOLD_COPY.saveToKeep), payLabel: HOLD_COPY.saveCard }
  if (pending && pending.cents > 0) return { ...base, text: fill(HOLD_COPY.payToKeep).replace('{amount}', formatMoney(pending.cents)) }
  return base
}
