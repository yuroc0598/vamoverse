export const MY_PAGE_PATH = '/me/my-page'
export const MY_PAGE_ORIGIN = 'my-page'
export const START_COACHING_PATH = '/settings/business?welcome=1'

export function startCoachingEligible(viewer: { adultConfirmed: boolean; providerId: string | null }, noManagedChildren: boolean): boolean {
  return viewer.adultConfirmed && !viewer.providerId && noManagedChildren
}

export function myRole(noManagedChildren: boolean, hasFamily: boolean): 'player' | 'parent' | null {
  if (noManagedChildren === hasFamily) return null
  return noManagedChildren ? 'player' : 'parent'
}

export function ownRating(detail: string | null | undefined, addPrompt: string): string | null {
  const text = detail?.trim()
  return text && text !== addPrompt ? text : null
}
