"use client"
import { ApiError } from '@/lib/api'
import { addLevelHref } from '@/lib/level-gate'

export const LEVEL_MISSING = 'rating_or_tier_missing'

export const goAddLevel = (): void => window.location.assign(addLevelHref(`${window.location.pathname}${window.location.search}`))

export function askForLevel(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.reason !== LEVEL_MISSING) return false
  goAddLevel()
  return true
}
