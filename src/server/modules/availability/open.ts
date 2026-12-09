import { z } from 'zod'
import { addDays, todayIn, zonedParts } from '@/lib/time'
import { formatMoney } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { isoDate, profileSlug } from '../../schemas'
import { eitherBlocked } from '../clients/blocks'
import { requirePublicProvider } from '../providers/profile'
import { requireManagedPlayer } from '../users/players'
import type { Actor } from '../users/accounts'
import { readAvailability, ROLES, type Role } from './derive'
import { courtTag, signSlot } from './slot-token'
import { dayBounds, wallToInstant } from './wall'

export const availabilityOpenInput = z.object({
  slug: profileSlug,
  role: z.enum(ROLES).optional(),
  from: isoDate.optional(),
  days: z.number().int().min(1).max(42).default(42),
  forPlayerId: z.string().nullish(),
})

export interface OpenSlot { slotToken: string; startsAt: string; endsAt: string; courtId: string | null; courtName: string | null; priceCents: number; priceText: string }

interface ProviderTerms { userId: string; offersCoaching: boolean; offersHitting: boolean; privateMinutes: number | null; hittingMinutes: number | null; ratePrivate: number | null; rateHitting: number | null; safety: string }

export async function providerTerms(db: Db, providerId: string): Promise<ProviderTerms> {
  return (await maybeOne<ProviderTerms>(db,
    `SELECT user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes", hitting_minutes AS "hittingMinutes",
       rate_private_cents AS "ratePrivate", rate_hitting_cents AS "rateHitting", safety_status AS safety FROM providers WHERE id = $1`, [providerId]))!
}

export function termsFor(terms: ProviderTerms, role: Role): { minutes: number | null; priceCents: number | null; offered: boolean } {
  return role === 'private'
    ? { minutes: terms.privateMinutes, priceCents: terms.ratePrivate, offered: terms.offersCoaching }
    : { minutes: terms.hittingMinutes, priceCents: terms.rateHitting, offered: terms.offersHitting }
}

export function resolveBookRole(terms: ProviderTerms, asked: Role | undefined): Role | null {
  if (asked) return asked
  return terms.offersCoaching && terms.offersHitting ? null : terms.offersCoaching ? 'private' : terms.offersHitting ? 'hitting' : null
}

export async function openAvailability(db: Db, actor: Actor | null, input: z.output<typeof availabilityOpenInput>, now = new Date()) {
  const provider = await requirePublicProvider(db, input.slug)
  const zone = provider.timezone
  const today = todayIn(zone, now)
  const from = input.from && input.from > today ? input.from : today
  const to = addDays(from, input.days - 1)
  const terms = await providerTerms(db, provider.id)
  const role = resolveBookRole(terms, input.role)
  if (!role && terms.offersCoaching && terms.offersHitting) throw fail.badRequest('Choose private lessons or paid hitting.', { reason: 'role_required', field: 'role' })
  const player = input.forPlayerId ? (actor ? await requireManagedPlayer(db, actor, input.forPlayerId) : (() => { throw fail.unauthorized() })()) : null
  const dates = Array.from({ length: input.days }, (_, i) => addDays(from, i))
  const head = { provider: { slug: provider.slug, name: provider.displayName, photoUrl: provider.avatarUrl }, role, timezone: zone, today }
  const neutral = (reason: 'unavailable' | 'own_profile') => ({
    ...head, lengthMinutes: null as number | null, priceCents: null as number | null, priceText: null as string | null,
    canBook: { ok: false, reason }, days: dates.map((date) => ({ date, slots: [] as OpenSlot[] })), nextAvailableDate: null as string | null,
  })
  if (!role) return neutral('unavailable')
  const own = Boolean(actor?.providerId && actor.providerId === provider.id)
  if (!own && actor && (await eitherBlocked(db, actor.userId, terms.userId))) return neutral('unavailable')
  const t = termsFor(terms, role)
  if (!t.offered || t.minutes === null || t.priceCents === null) return neutral('unavailable')
  const child = Boolean(player?.guardianUserId)
  if (!own && child && terms.safety !== 'verified') return neutral('unavailable')
  const minutes = t.minutes
  const price = t.priceCents
  const read = await readAvailability(db, provider.id, { from, to, role }, now, { projectEmptyVirtual: true })
  const length = minutes * 60_000
  const days = read.days.map((day) => {
    const slots: OpenSlot[] = []
    if (day.state === 'known') {
      const bounds = dayBounds(day.date, zone)
      for (const occurrence of day.occurrences) {
        if (occurrence.court.state !== 'resolved') continue
        for (const fragment of occurrence.fragments) {
          if (!fragment.bookable) continue
          const a = new Date(fragment.startsAt).getTime()
          const b = new Date(fragment.endsAt).getTime()
          for (let hour = 0; hour < 24; hour++) {
            const wall = `${String(hour).padStart(2, '0')}:00`
            const start = wallToInstant(day.date, wall, zone).getTime()
            const local = zonedParts(new Date(start), zone)
            if (local.date !== day.date || local.time.slice(0, 5) !== wall) continue
            if (start < bounds.startsAt.getTime() || start >= bounds.endsAt.getTime() || start < a || start + length > b || start <= now.getTime()) continue
            const startsAt = new Date(start).toISOString()
            if (slots.some((x) => x.startsAt === startsAt)) continue
            const endsAt = new Date(start + length).toISOString()
            slots.push({
              slotToken: signSlot({ p: provider.id, r: role, s: startsAt, e: endsAt, c: occurrence.court.id ? courtTag(occurrence.court.id) : null, $: price, m: minutes }, Date.now()),
              startsAt, endsAt, courtId: own ? occurrence.court.id : null, courtName: occurrence.court.name, priceCents: price, priceText: formatMoney(price),
            })
          }
        }
      }
      slots.sort((x, y) => x.startsAt.localeCompare(y.startsAt))
    }
    return { date: day.date, slots }
  })
  const next = days.find((d) => d.slots.length)?.date ?? null
  return { ...head, lengthMinutes: minutes, priceCents: price, priceText: formatMoney(price), canBook: { ok: !own, reason: own ? 'own_profile' as const : null }, days, nextAvailableDate: next }
}
