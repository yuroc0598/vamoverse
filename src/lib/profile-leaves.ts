export const PROFILE_LEAVES = ['name', 'username', 'about', 'city', 'email'] as const

export type ProfileLeaf = (typeof PROFILE_LEAVES)[number]

export function profileLeafOf(value: unknown): ProfileLeaf | null {
  return typeof value === 'string' && (PROFILE_LEAVES as readonly string[]).includes(value) ? (value as ProfileLeaf) : null
}

export const PROFILE_PATH = '/settings/profile'

export function profileLeafHref(leaf: ProfileLeaf, from: string | null): string {
  return `${PROFILE_PATH}/${leaf}${from ? `?from=${encodeURIComponent(from)}` : ''}`
}

export const MOBILE_PATH = `${PROFILE_PATH}/mobile`

export function mobileHref(from: string | null): string {
  return `${MOBILE_PATH}${from ? `?from=${encodeURIComponent(from)}` : ''}`
}
