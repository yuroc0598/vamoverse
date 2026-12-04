export interface CloseFocusInput {
  triggerStillVisible: boolean
  focusInsideSurface: boolean
  focusOnBody: boolean
}

export type CloseFocusTarget = 'trigger' | 'leave'

export function focusAfterClose(input: CloseFocusInput): CloseFocusTarget {
  if (!input.focusInsideSurface && !input.focusOnBody) return 'leave'
  return input.triggerStillVisible ? 'trigger' : 'leave'
}

export function rovingNext(keys: string[], current: string | null, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): string | null {
  if (!keys.length) return null
  if (key === 'Home') return keys[0]
  if (key === 'End') return keys[keys.length - 1]
  const at = current === null ? -1 : keys.indexOf(current)
  if (at === -1) return key === 'ArrowDown' ? keys[0] : keys[keys.length - 1]
  const next = key === 'ArrowDown' ? at + 1 : at - 1
  return keys[Math.min(keys.length - 1, Math.max(0, next))]
}

export function keptKey(keys: string[], previous: string | null): string | null {
  if (!keys.length) return null
  return previous !== null && keys.includes(previous) ? previous : keys[0]
}

export type AfterRemoval = { kind: 'slot'; key: string } | { kind: 'day' }

export function targetAfterRemoval(slotKeys: string[], date: string, removedStartMin: number): AfterRemoval {
  const exact = `${date}T${removedStartMin}-${removedStartMin + 60}`
  if (slotKeys.includes(exact)) return { kind: 'slot', key: exact }
  const sameDay = slotKeys.find((key) => key.startsWith(`${date}T`))
  return sameDay ? { kind: 'slot', key: sameDay } : { kind: 'day' }
}

export function mayMoveFocus(input: { activeIsBody: boolean; activeInsideClosingSurface: boolean }): boolean {
  return input.activeIsBody || input.activeInsideClosingSurface
}
