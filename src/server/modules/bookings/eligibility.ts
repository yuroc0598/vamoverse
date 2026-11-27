import { TIER_LABELS } from '@/lib/format'
import type { Player } from '../users/players'
import type { SessionView } from '../schedule/sessions'

export type Eligibility = { ok: true; needsApproval: boolean; reason?: string } | { ok: false; reason: string }

const LEVEL_FIELD = { ntrp: 'ntrp', wtn: 'wtn' } as const

function playerRating(player: Player, session: Pick<SessionView, 'levelSystem' | 'discipline'>): number | null {
  if (!session.levelSystem) return null
  if (session.levelSystem === 'utr') {
    const doubles = session.discipline?.includes('doubles')
    return (doubles ? player.utrDoubles ?? player.utrSingles : player.utrSingles ?? player.utrDoubles) ?? null
  }
  return player[LEVEL_FIELD[session.levelSystem]] ?? null
}

export function checkEligibility(session: SessionView, player: Player, sameGenderSeats = 0): Eligibility {
  const junior = player.guardianUserId !== null
  if (junior && session.audience === 'adults') return { ok: false, reason: 'This session is for adults.' }
  if (!junior && session.audience === 'juniors') return { ok: false, reason: 'This session is for juniors.' }

  const format = session.discipline
  if (format === 'mens_doubles' || format === 'womens_doubles' || format === 'mixed_doubles') {
    if (!player.gender || player.gender === 'nonbinary') {
      return { ok: false, reason: player.gender ? 'This format is for men’s and women’s spots; choose an open session.' : 'Add your gender in your profile to join men’s, women’s, or mixed sessions.' }
    }
    if (format === 'mens_doubles' && player.gender !== 'male') return { ok: false, reason: 'This is a men’s session.' }
    if (format === 'womens_doubles' && player.gender !== 'female') return { ok: false, reason: 'This is a women’s session.' }
    if (format === 'mixed_doubles' && sameGenderSeats >= Math.ceil(session.capacity / 2)) {
      return { ok: false, reason: `The ${player.gender === 'male' ? 'men’s' : 'women’s'} spots in this mixed session are full.` }
    }
  }

  const tiers = session.levelTiers?.length ? session.levelTiers : null
  if (session.levelSystem || tiers) {
    const rating = playerRating(player, session)
    const inRange = session.levelSystem !== null && rating !== null
      && (session.levelMin === null || rating >= session.levelMin) && (session.levelMax === null || rating <= session.levelMax)
    const tierFits = tiers !== null && player.tier !== null && tiers.includes(player.tier)
    if (!inRange && !tierFits) {
      const name = session.levelSystem?.toUpperCase()
      const reason = name && rating !== null
        ? `Your ${name} ${rating} is outside this session’s range, so the coach will confirm your spot.`
        : tiers && player.tier
          ? `This session is for ${tiers.map((t) => TIER_LABELS[t]).join(', ')}, so the coach will confirm your spot.`
          : name
            ? `No ${name} on your profile, so the coach will confirm your spot.`
            : 'This session is for players at the listed levels, so the coach will confirm your spot.'
      return { ok: true, needsApproval: true, reason }
    }
  }
  return { ok: true, needsApproval: false }
}
