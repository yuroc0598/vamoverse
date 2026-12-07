import Link from 'next/link'
import { CompactHeader } from '@/components/hub-rows'
import { ListRow, ListSection } from '@/components/me-list'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, ME_LISTS_COPY, ME_WHEN_WHERE_COPY } from '@/lib/format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { wrapLine } from '@/lib/detail-lines'
import { CurrentLessons, PastLessons } from '@/components/lesson-filter-lists'
import { withFrom } from '@/lib/back'
import { lessonsHref, parseTypeFilter, parseYearFilter, pastYears } from '@/lib/lesson-filters'
import { hubToolHref, type HubOrigin } from '@/lib/hub-return'
import { PriceSheetRow } from './price-sheet-row'
import type { CommandOutput } from '@/server/commands/registry'

type Item = CommandOutput<'offerings.all'>['current'][number]

const SHEET_KINDS = new Set(['private', 'semi_private', 'hitting'])

function Row({ item, cancelWindowHours, origin }: { item: Item; cancelWindowHours: number; origin?: string }) {
  const lines = item.type === 'offering' ? [...item.factLines.map(wrapLine), wrapLine(item.cancelLine), item.statusLabel] : [item.summary, wrapLine(item.cancelLine), item.statusLabel]
  const title = item.type === 'offering' ? item.displayTitle : item.title
  if (item.type === 'offering' && SHEET_KINDS.has(item.kind)) return <PriceSheetRow offeringId={item.id} title={title} lines={lines} cancelWindowHours={cancelWindowHours} origin={origin} />
  const href = item.type === 'event' ? `/events/${item.id}` : `/offerings/${item.id}`
  return <ListRow href={origin ? withFrom(href, origin) : href} title={title} lines={lines} bold />
}

export async function OfferingsListPage({ actor, kind, params }: { actor: ProviderActor; kind: 'lessons' | 'hitting'; params?: { type?: unknown; year?: unknown } }) {
  const run = runAs(actor)
  const [{ current, past }, settings] = await Promise.all([run('offerings.all', { kind }), run('provider.settings', {})])
  const hitting = kind === 'hitting'
  const type = parseTypeFilter(params?.type)
  const year = parseYearFilter(params?.year, pastYears(past))
  const origin = hitting ? undefined : lessonsHref({ type, year })
  const hub: HubOrigin = hitting ? '/hitting' : '/lessons'
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <CompactHeader href="/me" back={ME_LISTS_COPY.back} title={hitting ? ME_COPY.hitting : ME_COPY.lessons} />
      <ListSection title={ME_WHEN_WHERE_COPY.title}>
        <ListRow href="/calendar" title={ME_WHEN_WHERE_COPY.calendar} lines={[wrapLine(ME_WHEN_WHERE_COPY.calendarHint)]} />
      </ListSection>
      {current.length
        ? hitting
          ? <ListSection title={ME_LISTS_COPY.current}>{current.map((i) => <Row key={`${i.type}:${i.id}`} item={i} cancelWindowHours={settings.cancelWindowHours} />)}</ListSection>
          : <CurrentLessons title={ME_LISTS_COPY.current} rows={current.map((i) => ({ key: `${i.type}:${i.id}`, lessonType: i.lessonType, node: <Row item={i} cancelWindowHours={settings.cancelWindowHours} origin={origin} /> }))} type={type} year={year} />
        : <><h2 className="px-1 text-sm font-semibold text-muted-foreground">{ME_LISTS_COPY.current}</h2><p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nothingYet}</p></>}
      <ListSection title={ME_WHEN_WHERE_COPY.tools} hideTitle>
        <ListRow href={hubToolHref('/settings/payouts', hub)} title={ME_COPY.packages} lines={[]} />
        <ListRow href={hubToolHref('/me/prices', hub)} title={ME_COPY.prices} lines={[]} />
        <ListRow href={hubToolHref('/me/cancel-rules', hub)} title={ME_COPY.cancelRules} lines={[]} />
      </ListSection>
      {past.length > 0 && (hitting
        ? <ListSection title={ME_LISTS_COPY.past}>{past.map((i) => <Row key={`${i.type}:${i.id}`} item={i} cancelWindowHours={settings.cancelWindowHours} />)}</ListSection>
        : <PastLessons title={ME_LISTS_COPY.past} rows={past.map((i) => ({ key: `${i.type}:${i.id}`, startYear: i.startYear, node: <Row item={i} cancelWindowHours={settings.cancelWindowHours} origin={origin} /> }))} type={type} year={year} />)}
      <Link href={hitting ? '/offerings/new?kind=hitting' : '/offerings/new'} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>
        {hitting ? ME_LISTS_COPY.addHitting : ME_LISTS_COPY.addLesson}
      </Link>
    </div>
  )
}
