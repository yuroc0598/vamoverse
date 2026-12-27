export type FamilyView = { kind: 'index' } | { kind: 'add' } | { kind: 'child'; id: string } | { kind: 'level'; id: string }

export function resolveFamilyAnchor(hash: string, managedIds: readonly string[]): FamilyView {
  const anchor = hash.replace(/^#/, '')
  if (anchor === 'add') return { kind: 'add' }
  return anchor && managedIds.includes(anchor) ? { kind: 'child', id: anchor } : { kind: 'index' }
}

export function settleFamilyView(view: FamilyView, managedIds: readonly string[]): FamilyView {
  return (view.kind === 'child' || view.kind === 'level') && !managedIds.includes(view.id) ? { kind: 'index' } : view
}

export const FAMILY_RETURN_PROFILE = '/settings/profile'

export function familyReturnTarget(from: unknown): string | null {
  return from === 'profile' ? FAMILY_RETURN_PROFILE : null
}

export type FamilyBack = { kind: 'history' } | { kind: 'index' } | { kind: 'route'; href: string }

export function familyBackTarget(input: { view: FamilyView; pushed: boolean; directAdd: boolean; returnTo: string | null }): FamilyBack {
  if (input.view.kind === 'add' && input.directAdd && input.returnTo) return { kind: 'route', href: input.returnTo }
  return input.pushed ? { kind: 'history' } : { kind: 'index' }
}

export function familyBackLabel(input: { view: FamilyView; pushed: boolean; directAdd: boolean; returnTo: string | null }, labels: { profile: string; family: string }): string {
  const target = familyBackTarget(input)
  return target.kind === 'route' && target.href === FAMILY_RETURN_PROFILE ? labels.profile : labels.family
}
