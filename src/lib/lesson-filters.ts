export type LessonType = 'private' | 'group' | 'camps'
export type TypeFilter = 'all' | LessonType
export type YearFilter = 'all' | number

export const LESSON_TYPE_CHIPS: readonly { key: TypeFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'private', label: 'Private' },
  { key: 'group', label: 'Group' },
  { key: 'camps', label: 'Camps & events' },
]

export const LESSON_FILTER_COPY = {
  currentGroup: 'Current lesson type',
  pastGroup: 'Past lesson year',
  allYears: 'All',
  noCurrent: 'No current lessons in this filter.',
  noPast: 'No past lessons in this year.',
} as const

export function filterByType<T extends { lessonType: LessonType | null }>(items: readonly T[], type: TypeFilter): T[] {
  return type === 'all' ? [...items] : items.filter((i) => i.lessonType === type)
}

export function pastYears(items: readonly { startYear: number | null }[]): number[] {
  return [...new Set(items.flatMap((i) => (i.startYear === null ? [] : [i.startYear])))].sort((a, b) => b - a)
}

export function filterByYear<T extends { startYear: number | null }>(items: readonly T[], year: YearFilter): T[] {
  return year === 'all' ? [...items] : items.filter((i) => i.startYear === year)
}

const YEAR = /^\d{4}$/

export function parseTypeFilter(raw: unknown): TypeFilter {
  return typeof raw === 'string' && LESSON_TYPE_CHIPS.some((chip) => chip.key === raw) ? (raw as TypeFilter) : 'all'
}

export function parseYearFilter(raw: unknown, eligible: readonly number[]): YearFilter {
  if (typeof raw !== 'string' || !YEAR.test(raw)) return 'all'
  return eligible.includes(Number(raw)) ? Number(raw) : 'all'
}

export function lessonsHref({ type, year }: { type: TypeFilter; year: YearFilter }): string {
  const query = new URLSearchParams()
  if (type !== 'all') query.set('type', type)
  if (year !== 'all') query.set('year', String(year))
  const text = query.toString()
  return text ? `/lessons?${text}` : '/lessons'
}

export function validLessonsOrigin(from: string | undefined | null): string | null {
  if (typeof from !== 'string') return null
  const [path, query = ''] = from.split('#')[0].split('?')
  if (path !== '/lessons') return null
  if (from.length > 200) return '/lessons'
  const params = new URLSearchParams(query)
  const year = params.get('year')
  return lessonsHref({ type: parseTypeFilter(params.get('type')), year: year && YEAR.test(year) ? Number(year) : 'all' })
}

export function lessonsBack(from: string | undefined | null): { href: string; label: string } {
  return { href: validLessonsOrigin(from) ?? '/lessons', label: 'Lessons' }
}
