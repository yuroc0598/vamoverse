'use client'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { EpChip } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { filterByType, filterByYear, lessonsHref, LESSON_FILTER_COPY as C, LESSON_TYPE_CHIPS, pastYears, type LessonType, type TypeFilter, type YearFilter } from '@/lib/lesson-filters'
import { cn } from '@/lib/utils'

const HEADING = cn('mb-1 text-sm font-semibold', EP.text.secondary)
const EMPTY = cn('py-3 text-sm', EP.text.secondary)
const SHEET_CHIP = 'min-h-11'

export function LessonTypeChips({ type, year, surface = 'green' }: { type: TypeFilter; year: YearFilter; surface?: 'green' | 'sheet' }) {
  const router = useRouter()
  return (
    <div role="group" aria-label={C.currentGroup} className="flex flex-wrap gap-1.5">
      {LESSON_TYPE_CHIPS.map((chip) => (
        <EpChip key={chip.key} surface={surface} selected={type === chip.key} className={surface === 'sheet' ? SHEET_CHIP : undefined} onClick={() => router.replace(lessonsHref({ type: chip.key, year }), { scroll: false })}>{chip.label}</EpChip>
      ))}
    </div>
  )
}

export function CurrentLessons({ title, rows, type, year, chips = 'sheet' }: { title: string; rows: { key: string; lessonType: LessonType | null; node: ReactNode }[]; type: TypeFilter; year: YearFilter; chips?: 'sheet' | 'none' }) {
  const shown = filterByType(rows, type)
  return (
    <section aria-label={title} className="mb-5">
      <h2 className={HEADING}>{title}</h2>
      {chips === 'sheet' && <div className="mb-2"><LessonTypeChips type={type} year={year} surface="sheet" /></div>}
      {shown.length
        ? <ul>{shown.map((row) => <FragmentRow key={row.key}>{row.node}</FragmentRow>)}</ul>
        : <p className={EMPTY}>{C.noCurrent}</p>}
    </section>
  )
}

export function PastLessons({ title, rows, type, year }: { title: string; rows: { key: string; startYear: number | null; node: ReactNode }[]; type: TypeFilter; year: YearFilter }) {
  const router = useRouter()
  const shown = filterByYear(rows, year)
  const years = pastYears(rows)
  return (
    <section aria-label={title} className="mb-5">
      <h2 className={HEADING}>{title}</h2>
      <div role="group" aria-label={C.pastGroup} className="mb-2 flex flex-wrap gap-1.5">
        <EpChip surface="sheet" selected={year === 'all'} className={SHEET_CHIP} onClick={() => router.replace(lessonsHref({ type, year: 'all' }), { scroll: false })}>{C.allYears}</EpChip>
        {years.map((y) => <EpChip key={y} surface="sheet" selected={year === y} className={SHEET_CHIP} onClick={() => router.replace(lessonsHref({ type, year: y }), { scroll: false })}>{String(y)}</EpChip>)}
      </div>
      {shown.length
        ? <ul>{shown.map((row) => <FragmentRow key={row.key}>{row.node}</FragmentRow>)}</ul>
        : <p className={EMPTY}>{C.noPast}</p>}
    </section>
  )
}

function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>
}
