import { ME_COPY, ME_TABS_COPY } from '@/lib/format'

export const HUB_ORIGINS = { '/hitting': ME_COPY.hitting, '/lessons': ME_COPY.lessons } as const

export type HubOrigin = keyof typeof HUB_ORIGINS

export const isHubOrigin = (value: unknown): value is HubOrigin => typeof value === 'string' && Object.prototype.hasOwnProperty.call(HUB_ORIGINS, value)

export function hubBack(from: string | string[] | undefined | null): { href: string; label: string } {
  return isHubOrigin(from) ? { href: from, label: HUB_ORIGINS[from] } : { href: '/me', label: ME_TABS_COPY.me }
}

export const hubToolHref = (path: string, hub: HubOrigin) => `${path}?from=${encodeURIComponent(hub)}`
