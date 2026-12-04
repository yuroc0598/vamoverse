const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

export const mentionsName = (text: string, name: string): boolean => {
  if (!name.trim()) return false
  if (new RegExp(`(?<![A-Za-z0-9])${escape(name)}(?![A-Za-z0-9])`, 'i').test(text)) return true
  return /\s/.test(name.trim()) && squash(text).includes(squash(name))
}

export const mentionsAny = (text: string, names: string[]): string[] => names.filter((name) => mentionsName(text, name))

export const ALIAS_DISPLAY_FIELDS = ['label', 'senderName'] as const

export interface Hidden { names: string[]; ids: string[] }

export function identityLeaks(value: unknown, hidden: Hidden, allowedAliases: string[] = [], key = ''): string[] {
  if (typeof value === 'string') {
    const idLeaks = hidden.ids.filter((id) => value.toLowerCase().includes(id.toLowerCase()))
    if ((ALIAS_DISPLAY_FIELDS as readonly string[]).includes(key) && allowedAliases.includes(value)) return idLeaks
    return [...mentionsAny(value, hidden.names), ...idLeaks]
  }
  if (Array.isArray(value)) return value.flatMap((item) => identityLeaks(item, hidden, allowedAliases, key))
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => identityLeaks(v, hidden, allowedAliases, k))
  }
  return []
}
