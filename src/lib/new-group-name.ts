export function confirmedFlag(read: unknown): boolean | null {
  return typeof read === 'boolean' ? read : null
}

export type NewGroupNameScope = { viewer: string }

export function mayApply(started: NewGroupNameScope, current: NewGroupNameScope & { mounted: boolean }): boolean {
  return current.mounted && started.viewer === current.viewer
}
