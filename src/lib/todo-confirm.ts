import type { TodoCard } from '@/server/modules/calendar/todo-list'

export const CONFIRMING_COMMANDS: ReadonlySet<string> = new Set(['bookings.approve'])

export function confirmedLineOf(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null
  const { outcome, confirmedLine } = result as { outcome?: unknown; confirmedLine?: unknown }
  if (outcome !== 'confirmed') return null
  return typeof confirmedLine === 'string' && confirmedLine.trim() ? confirmedLine : null
}

export interface Confirmed {
  line: string
  href: string
  index: number
  refocus: boolean
}

export type Row = { kind: 'card'; card: TodoCard } | { kind: 'confirmed'; id: string; confirmed: Confirmed }

export function mergeRows(cards: TodoCard[], confirmed: Readonly<Record<string, Confirmed>>): Row[] {
  const rows: Row[] = cards.map((card) => (confirmed[card.id] ? { kind: 'confirmed', id: card.id, confirmed: confirmed[card.id] } : { kind: 'card', card }))
  const shown = new Set(cards.map((card) => card.id))
  Object.entries(confirmed)
    .filter(([id]) => !shown.has(id))
    .sort(([, a], [, b]) => a.index - b.index)
    .forEach(([id, value]) => { rows.splice(Math.min(value.index, rows.length), 0, { kind: 'confirmed', id, confirmed: value }) })
  return rows
}
