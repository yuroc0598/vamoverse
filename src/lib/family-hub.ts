export type FamilyView = { kind: 'index' } | { kind: 'add' } | { kind: 'child'; id: string }

export function resolveFamilyAnchor(hash: string, managedIds: readonly string[]): FamilyView {
  const anchor = hash.replace(/^#/, '')
  if (anchor === 'add') return { kind: 'add' }
  return anchor && managedIds.includes(anchor) ? { kind: 'child', id: anchor } : { kind: 'index' }
}

export function settleFamilyView(view: FamilyView, managedIds: readonly string[]): FamilyView {
  return view.kind === 'child' && !managedIds.includes(view.id) ? { kind: 'index' } : view
}
