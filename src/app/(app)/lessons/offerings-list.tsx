import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epButton } from '@/components/emerald/styles'
import { ME_COPY, ME_LISTS_COPY, ME_WHEN_WHERE_COPY } from '@/lib/format'
import { ask } from '@/web/ask'
import { getCoachSettings, listOfferings } from '@/api/sdk.gen'
import type { OfferingsAll } from '@/api/types.gen'
import { wrapLine } from '@/lib/detail-lines'
import { CurrentLessons, LessonTypeChips, PastLessons } from '@/components/lesson-filter-lists'
import { cn } from '@/lib/utils'
import { EpListRow, EpSection } from './ep-rows'
import { withFrom } from '@/lib/back'
import { lessonsHref, parseTypeFilter, parseYearFilter, pastYears } from '@/lib/lesson-filters'
import { hubToolHref, type HubOrigin } from '@/lib/hub-return'
import { PriceSheetRow } from './price-sheet-row'
import { SessionKindChip } from '@/components/session-kind-icon'
import type { CalendarKind } from '@/lib/calendar-format'

type Item = OfferingsAll['current'][number]

const SHEET_KINDS = new Set(['private', 'semi_private', 'hitting'])

const kindOf = (item: Item): CalendarKind => item.type === 'event' ? (item.kind === 'match' ? 'tournament' : 'camp') : item.kind === 'private' ? 'lesson' : item.kind === 'hitting' ? 'hitting' : 'group_lesson'

function Row({ item, cancelWindowHours, origin }: { item: Item; cancelWindowHours: number; origin?: string }) {
  const lines = item.type === 'offering' ? [...item.factLines.map(wrapLine), wrapLine(item.cancelLine), item.statusLabel] : [item.summary, wrapLine(item.cancelLine), item.statusLabel]
  const title = item.type === 'offering' ? item.displayTitle : item.title
  const icon = <SessionKindChip kind={kindOf(item)} className="h-7 w-7" />
  if (item.type === 'offering' && SHEET_KINDS.has(item.kind)) return <PriceSheetRow icon={icon} offeringId={item.id} title={title} lines={lines} cancelWindowHours={cancelWindowHours} origin={origin} />
  const href = item.type === 'event' ? `/events/${item.id}` : `/offerings/${item.id}`
  return <EpListRow href={origin ? withFrom(href, origin) : href} title={title} lines={lines} bold icon={icon} />
}

export async function OfferingsListPage({ kind, params }: { kind: 'lessons' | 'hitting'; params?: { type?: unknown; year?: unknown } }) {
  const [{ current, past }, settings] = await Promise.all([ask(listOfferings, { query: { kind } }), ask(getCoachSettings)])
  const hitting = kind === 'hitting'
  const type = parseTypeFilter(params?.type)
  const year = parseYearFilter(params?.year, pastYears(past))
  const origin = hitting ? undefined : lessonsHref({ type, year })
  const hub: HubOrigin = hitting ? '/hitting' : '/lessons'
  const heading = hitting ? ME_COPY.hitting : ME_COPY.lessons
  const back = (
    <Link href="/me" aria-label={ME_LISTS_COPY.back} data-log="me.subBack" className={EP.back}>
      <ChevronLeft className="h-6 w-6" aria-hidden />
    </Link>
  )
  return (
    <EmeraldPage title={heading} back={back} controls={!hitting && current.length ? <LessonTypeChips type={type} year={year} /> : null}>
      <EpSection title={ME_WHEN_WHERE_COPY.title}>
        <EpListRow href="/calendar" title={ME_WHEN_WHERE_COPY.calendar} lines={[wrapLine(ME_WHEN_WHERE_COPY.calendarHint)]} />
      </EpSection>
      {current.length
        ? hitting
          ? <EpSection title={ME_LISTS_COPY.current}>{current.map((i) => <Row key={`${i.type}:${i.id}`} item={i} cancelWindowHours={settings.cancelWindowHours} />)}</EpSection>
          : <CurrentLessons title={ME_LISTS_COPY.current} chips="none" rows={current.map((i) => ({ key: `${i.type}:${i.id}`, lessonType: i.lessonType, node: <Row item={i} cancelWindowHours={settings.cancelWindowHours} origin={origin} /> }))} type={type} year={year} />
        : <section className="mb-5"><h2 className={cn('mb-1 text-sm font-semibold', EP.text.secondary)}>{ME_LISTS_COPY.current}</h2><p className={cn('text-sm', EP.text.secondary)}>{ME_LISTS_COPY.nothingYet}</p></section>}
      <EpSection title={ME_WHEN_WHERE_COPY.tools} hideTitle>
        <EpListRow href={hubToolHref('/settings/payouts', hub)} title={ME_COPY.packages} lines={[]} />
        <EpListRow href={hubToolHref('/me/prices', hub)} title={ME_COPY.prices} lines={[]} />
        <EpListRow href={hubToolHref('/me/cancel-rules', hub)} title={ME_COPY.cancelRules} lines={[]} />
      </EpSection>
      {past.length > 0 && (hitting
        ? <EpSection title={ME_LISTS_COPY.past}>{past.map((i) => <Row key={`${i.type}:${i.id}`} item={i} cancelWindowHours={settings.cancelWindowHours} />)}</EpSection>
        : <PastLessons title={ME_LISTS_COPY.past} rows={past.map((i) => ({ key: `${i.type}:${i.id}`, startYear: i.startYear, node: <Row item={i} cancelWindowHours={settings.cancelWindowHours} origin={origin} /> }))} type={type} year={year} />)}
      <Link href={`${hitting ? '/offerings/new?kind=hitting&' : '/offerings/new?kind=private&'}from=${encodeURIComponent(origin ?? (hitting ? '/hitting' : '/lessons'))}`} className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'w-full')}>
        {hitting ? ME_LISTS_COPY.addHitting : ME_LISTS_COPY.addLesson}
      </Link>
    </EmeraldPage>
  )
}
