export function dropIds(order: string[], dragId: string | null, targetId: string, below: boolean): string[] | null {
  if (!dragId || dragId === targetId) return null
  const ids = order.filter((id) => id !== dragId)
  const at = ids.indexOf(targetId)
  if (at < 0) return null
  ids.splice(at + (below ? 1 : 0), 0, dragId)
  return ids
}
