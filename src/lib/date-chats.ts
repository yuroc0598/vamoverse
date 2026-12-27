export interface DateRowLike {
  archived?: boolean | null
  past?: boolean | null
  threadId: string | null
}

export function visibleDateRows<T extends DateRowLike>(dates: T[]): T[] {
  return dates.filter((d) => !d.archived)
}

export function comingDateCount<T extends DateRowLike>(dates: T[]): number {
  return visibleDateRows(dates).filter((d) => !d.past).length
}

export function dateChatMode<T extends DateRowLike>(chat: 'one' | 'dates' | undefined, dates: T[]): 'one' | 'dates' {
  if (chat) return chat
  if (dates.length > 0 && dates.every((d) => d.threadId === null && d.archived)) return 'one'
  return 'dates'
}

export function parentOfLine(names: string[], own?: string | null): string | null {
  const kids = (own == null ? names : names.filter((n) => n !== own)).map((n) => n.split(' ')[0]).filter(Boolean)
  if (kids.length === 0) return null
  if (kids.length === 1) return `${kids[0]}’s parent`
  const all = kids.map((k) => `${k}’s`)
  return `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]} parent`
}

export type ArchiveAfterWeeks = 0 | 1 | 2 | 4 | 8 | null

export const ARCHIVE_CHOICES: ArchiveAfterWeeks[] = [0, 1, 2, 4, 8, null]

export function archiveChoiceLabel(weeks: ArchiveAfterWeeks): string {
  if (weeks === null) return 'Never'
  if (weeks === 0) return 'Right after the date'
  return weeks === 1 ? 'After 1 week' : `After ${weeks} weeks`
}

export function datesToggleLabel(coming: number): string {
  return coming === 1 ? '1 date' : `${coming} dates`
}
