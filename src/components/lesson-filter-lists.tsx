'use client'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { Chip } from '@/components/find/find-parts'
import { filterByType, filterByYear, lessonsHref, LESSON_FILTER_COPY as C, LESSON_TYPE_CHIPS, pastYears, type LessonType, type TypeFilter, type YearFilter } from '@/lib/lesson-filters'

const HEADING = 'mb-2 px-1 text-sm font-semibold text-muted-foreground'
const LIST = 'divide-y overflow-hidden rounded-2xl border bg-white'

export function CurrentLessons({ title, rows, type, year }: { title: string; rows: { key: string; lessonType: LessonType | null; node: ReactNode }[]; type: TypeFilter; year: YearFilter }) {
  const router = useRouter()
  const shown = filterByType(rows, type)
  return (
    <section aria-label={title}>
      <h2 className={HEADING}>{title}</h2>
      <div role="group" aria-label={C.currentGroup} className="mb-2 flex flex-wrap gap-1.5">
        {LESSON_TYPE_CHIPS.map((chip) => <Chip key={chip.key} label={chip.label} on={type === chip.key} onPick={() => router.replace(lessonsHref({ type: chip.key, year }), { scroll: false })} />)}
      </div>
      {shown.length
        ? <ul className={LIST}>{shown.map((row) => <FragmentRow key={row.key}>{row.node}</FragmentRow>)}</ul>
        : <p className="px-1 text-sm text-muted-foreground">{C.noCurrent}</p>}
    </section>
  )
}

export function PastLessons({ title, rows, type, year }: { title: string; rows: { key: string; startYear: number | null; node: ReactNode }[]; type: TypeFilter; year: YearFilter }) {
  const router = useRouter()
  const shown = filterByYear(rows, year)
  const years = pastYears(rows)
  return (
    <section aria-label={title}>
      <h2 className={HEADING}>{title}</h2>
      <div role="group" aria-label={C.pastGroup} className="mb-2 flex flex-wrap gap-1.5">
        <Chip label={C.allYears} on={year === 'all'} onPick={() => router.replace(lessonsHref({ type, year: 'all' }), { scroll: false })} />
        {years.map((y) => <Chip key={y} label={String(y)} on={year === y} onPick={() => router.replace(lessonsHref({ type, year: y }), { scroll: false })} />)}
      </div>
      {shown.length
        ? <ul className={LIST}>{shown.map((row) => <FragmentRow key={row.key}>{row.node}</FragmentRow>)}</ul>
        : <p className="px-1 text-sm text-muted-foreground">{C.noPast}</p>}
    </section>
  )
}

function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>
}
