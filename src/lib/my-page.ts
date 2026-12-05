import { canAddFirstChild } from './settings-layout'

export const MY_PAGE_PATH = '/me/my-page'
export const MY_PAGE_ORIGIN = 'my-page'
export const START_COACHING_PATH = '/settings/business?welcome=1'
export const START_COACHING_FROM_MY_PAGE = `${START_COACHING_PATH}&from=${MY_PAGE_ORIGIN}`

export function setupBackValues(from: string | string[] | undefined): string[] {
  if (from === undefined) return []
  return Array.isArray(from) ? from : [from]
}

export function setupBackMarker(values: readonly string[]): boolean {
  return values.length === 1 && values[0] === MY_PAGE_ORIGIN
}

export function setupFromMyPage(params: { welcome?: string | string[]; next?: string | string[]; from?: string | string[] }): boolean {
  return setupBackMarker(setupBackValues(params.from)) && params.welcome === '1' && params.next === undefined
}

export function startCoachingEligible(viewer: { adultConfirmed: boolean; providerId: string | null }, noManagedChildren: boolean): boolean {
  return viewer.adultConfirmed && !viewer.providerId && noManagedChildren
}

export async function startCoachingEligibleNow(
  viewer: { adultConfirmed: boolean; providerId: string | null },
  readMe: () => Promise<{ groups: { key: string; rows: { key: string }[] }[] } | null>,
): Promise<boolean> {
  const me = await readMe().catch(() => null)
  if (!me) return false
  const noChildren = await canAddFirstChild(async () => me)
  return startCoachingEligible(viewer, myRole(noChildren, me.groups.some((g) => g.key === 'family')) === 'player')
}

export function myRole(noManagedChildren: boolean, hasFamily: boolean): 'player' | 'parent' | null {
  if (noManagedChildren === hasFamily) return null
  return noManagedChildren ? 'player' : 'parent'
}

export function ownRating(detail: string | null | undefined, addPrompt: string): string | null {
  const text = detail?.trim()
  return text && text !== addPrompt ? text : null
}
