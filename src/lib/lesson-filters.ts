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
