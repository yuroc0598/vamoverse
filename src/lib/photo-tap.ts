export type TapAction = { kind: 'inert' } | { kind: 'link'; href: string } | { kind: 'alias'; name: string }

interface TapInput { shownAs: unknown; profile: unknown; mine?: boolean; row?: unknown; name: unknown; from: string }

const INERT: TapAction = { kind: 'inert' }
const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/
const PLAYER_ID = /^ply_[0-9a-f]{32}$/
const USER_ID = /^usr_[0-9a-f]{32}$/
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

export function resolveTap(input: TapInput): TapAction {
  if (input.mine === true) return INERT
  if (input.row !== undefined && input.row !== 'text') return INERT
  if (input.shownAs === 'alias') return text(input.name) ? { kind: 'alias', name: input.name } : INERT
  if (input.shownAs !== 'real') return INERT
  const profile = input.profile
  if (!profile || typeof profile !== 'object') return INERT
  const target = profile as { type?: unknown; slug?: unknown; playerId?: unknown; userId?: unknown }
  if (target.type === 'provider' && typeof target.slug === 'string' && SLUG.test(target.slug)) return { kind: 'link', href: `/p/${target.slug}` }
  if (target.type === 'person' && typeof target.playerId === 'string' && PLAYER_ID.test(target.playerId)) return { kind: 'link', href: `/people/${target.playerId}?from=${encodeURIComponent(input.from)}` }
  if (target.type === 'account' && typeof target.userId === 'string' && USER_ID.test(target.userId)) return { kind: 'link', href: `/players/${target.userId}?from=${encodeURIComponent(input.from)}` }
  return INERT
}

export function tapPhoto(shownAs: unknown, photoUrl: string | null | undefined): string | null {
  return shownAs === 'real' && typeof photoUrl === 'string' && photoUrl ? photoUrl : null
}

export function isDenial(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { status, code } = error as { status?: unknown; code?: unknown }
  return status === 401 || status === 403 || status === 404 || code === 'unauthorized' || code === 'forbidden' || code === 'not_found'
}
