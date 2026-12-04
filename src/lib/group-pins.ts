export interface PinAuthor { label: string; photoUrl: string | null; coach: boolean; shownAs: unknown }

export interface PinItem {
  id: string
  kind: 'announcement' | 'message'
  label: string
  text: string
  sentAt: string
  author: PinAuthor
  jump: { messageId: string } | null
  mentionSpans?: unknown
}

export interface PinPage { items: PinItem[]; next: string | null }

export function pinIdByMessage(items: readonly PinItem[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const pin of items) if (pin.jump && !map.has(pin.jump.messageId)) map.set(pin.jump.messageId, pin.id)
  return map
}

export const nextPinIndex = (index: number, count: number): number => (count <= 0 ? 0 : (index + 1) % count)

export const clampPinIndex = (index: number, count: number): number => (count <= 0 ? 0 : Math.max(0, Math.min(index, count - 1)))

export const pinnable = (can: boolean, kind: string, groupThread: boolean): boolean => can && groupThread && kind === 'text'

export function pinCounter(template: string, index: number, count: number): string {
  return template.replace(/\{(i|n)\}/g, (_, key: string) => String(key === 'i' ? index + 1 : count))
}
