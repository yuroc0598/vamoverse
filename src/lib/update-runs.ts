import { civilDay } from '@/lib/message-time'

export interface UpdateMeta { kind: string; title: string }

export interface RunSource {
  id: string
  kind: 'text' | 'system' | 'location' | 'contact'
  createdAt: string
  update?: (UpdateMeta & { action?: unknown; change?: unknown; join?: unknown; lessonRequest?: unknown; cohostInvite?: unknown }) | null
}

export type Entry<T extends RunSource> =
  | { type: 'row'; item: T }
  | { type: 'run'; key: string; day: string; items: T[] }

export interface Cut { older: boolean; newer: boolean }

const typed = (m: RunSource): boolean =>
  m.kind === 'system' && m.update?.kind !== 'invite' && m.update?.change == null && m.update?.join == null && m.update?.lessonRequest == null && m.update?.cohostInvite == null && Boolean(m.update) && typeof m.update!.kind === 'string' && m.update!.kind.trim() !== '' && typeof m.update!.title === 'string' && m.update!.title.trim() !== ''

export function groupUpdates<T extends RunSource>(list: readonly T[], zone: string, cut: Cut): Entry<T>[] {
  const seen = new Set<string>()
  const items = list.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
  const out: Entry<T>[] = []
  let i = 0
  while (i < items.length) {
    const first = items[i]
    if (!typed(first)) {
      out.push({ type: 'row', item: first })
      i += 1
      continue
    }
    const day = civilDay(first.createdAt, zone)
    let j = i + 1
    while (j < items.length && typed(items[j]) && civilDay(items[j].createdAt, zone) === day) j += 1
    const run = items.slice(i, j)
    const touchesOlder = i === 0 && cut.older
    const touchesNewer = j === items.length && cut.newer
    if (run.length < 2 || touchesOlder || touchesNewer) for (const item of run) out.push({ type: 'row', item })
    else out.push({ type: 'run', key: `${run[0].id}:${day}`, day, items: run })
    i = j
  }
  return out
}


export function runSummary(titles: readonly string[]): string {
  const shown = titles.slice(0, 3).join(', ')
  return titles.length > 3 ? `${shown} +${titles.length - 3}` : shown
}
