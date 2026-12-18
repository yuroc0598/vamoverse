// Build 83 (pin reorder): pure target math for pinned-chat moves.
// ids are the viewer's pinned threads, top first.
export function pinMoveTarget(ids: readonly string[], id: string, dir: 'up' | 'down'): { before: string | null } | null {
  const at = ids.indexOf(id)
  if (at < 0) return null
  if (dir === 'up') {
    if (at === 0) return null
    return { before: ids[at - 1] }
  }
  if (at === ids.length - 1) return null
  return { before: ids[at + 2] ?? null }
}
