import type { FamilyPlayer } from '@/api/types.gen'
import { TIER_LABELS, ratingValueText, type Tier } from '@/lib/format'

export interface JuniorCoach { providerId: string; name: string }
export interface JuniorOpenRequest { coachName: string; providerId: string }
export type Junior = FamilyPlayer & { coaches?: JuniorCoach[] | null; openRequest?: JuniorOpenRequest | null; openRequests?: JuniorOpenRequest[] | null }

export const youngestAge = 1
export const oldestAge = 17

export function birthYears(now = new Date()): number[] {
  const year = now.getUTCFullYear()
  return Array.from({ length: oldestAge }, (_, i) => year - youngestAge - i)
}

export function kidYearOf(player: Pick<FamilyPlayer, 'birthDate' | 'birthYear'>): number | null {
  if (player.birthDate) return Number(player.birthDate.slice(0, 4))
  return player.birthYear
}

export function kidAgeOf(year: number | null, now = new Date()): number | null {
  return year == null ? null : now.getUTCFullYear() - year
}

export function kidFirstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ''
}

export function kidLevelText(player: Pick<FamilyPlayer, 'tier' | 'utrSingles' | 'ntrp' | 'wtn'>): string {
  if (player.tier) return TIER_LABELS[player.tier as Tier]
  if (player.utrSingles != null) return `UTR ${player.utrSingles}`
  if (player.ntrp != null) return `NTRP ${ratingValueText('ntrp', player.ntrp)}`
  if (player.wtn != null) return `WTN ${player.wtn}`
  return TIER_LABELS.beginner
}

export function kidRowText(player: Pick<FamilyPlayer, 'birthDate' | 'birthYear' | 'tier' | 'utrSingles' | 'ntrp' | 'wtn'>, now = new Date()): string {
  const age = kidAgeOf(kidYearOf(player), now)
  return `${age ?? '–'} · ${kidLevelText(player)}`
}

export function duplicateKidName(name: string, kids: { id: string; displayName: string }[], exceptId: string | null = null): 'exact' | 'first' | null {
  const clean = name.trim().toLowerCase()
  if (!clean) return null
  const first = clean.split(/\s+/)[0]
  let sameFirst = false
  for (const kid of kids) {
    if (kid.id === exceptId) continue
    const other = kid.displayName.trim().toLowerCase()
    if (other === clean) return 'exact'
    if (other.split(/\s+/)[0] === first) sameFirst = true
  }
  return sameFirst ? 'first' : null
}

export function juniorOpenRequests(player: Junior): JuniorOpenRequest[] {
  if (player.openRequests?.length) return player.openRequests
  return player.openRequest ? [player.openRequest] : []
}
