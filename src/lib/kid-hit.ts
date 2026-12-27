export function isJuniorPlayer(players: { id: string; guardianUserId: string | null }[] | null | undefined, playerId: string | null | undefined): boolean {
  if (!playerId) return false
  return (players ?? []).some((p) => p.id === playerId && p.guardianUserId !== null)
}
